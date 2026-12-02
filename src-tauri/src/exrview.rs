// EXR 레이어·채널 보기
// - layers(): 파일 머리(헤더)만 읽어 레이어 목록을 만든다 (빠름)
// - render(): 고른 레이어(와 채널)만 꺼내 8비트 그림으로 만든다
//   EXR은 줄 단위로 모든 채널이 함께 압축돼 있어 파일 전체를 풀어야 하지만,
//   필요한 채널 값만 모아 두고(메모리 절약), 마지막으로 본 레이어는 기억해 노출만 바꿀 땐 다시 풀지 않는다.

use exr::block::reader::ChunksReader;
use exr::prelude::{f16, SampleType};
use image::RgbaImage;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::sync::Mutex;

#[derive(Serialize, Clone, Debug)]
pub struct Layer {
    /// 레이어 이름 ("" = 기본 RGBA)
    pub name: String,
    /// 채널 끝 이름 (R, G, B, A, X, Y, Z ...)
    pub channels: Vec<String>,
}

fn split(full: &str) -> (&str, &str) {
    match full.rfind('.') {
        Some(i) => (&full[..i], &full[i + 1..]),
        None => ("", full),
    }
}

/// 크립토매트 ID 데이터(cryptomatte_asset00 같은)는 숨긴다. 미리보기 색(cryptomatte_asset)은 보여 줌
fn hidden(layer: &str) -> bool {
    let l = layer.to_lowercase();
    l.contains("crypto") && l.ends_with(|c: char| c.is_ascii_digit())
}

pub fn layers(path: &Path) -> Result<Vec<Layer>, String> {
    let meta = exr::meta::MetaData::read_from_file(path, false).map_err(|e| e.to_string())?;
    let header = meta.headers.first().ok_or("EXR 머리 정보가 없습니다")?;
    let mut map: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut base: Vec<String> = Vec::new();
    for ch in header.channels.list.iter() {
        let full = ch.name.to_string();
        let (layer, c) = split(&full);
        if layer.is_empty() {
            if matches!(c, "R" | "G" | "B" | "A") {
                base.push(c.to_string());
            } else {
                // Z, noiseLevel 처럼 점 없는 단일 채널은 그 자체가 레이어
                map.entry(c.to_string()).or_default().push(c.to_string());
            }
        } else if !hidden(layer) {
            map.entry(layer.to_string()).or_default().push(c.to_string());
        }
    }
    let mut out = Vec::new();
    if !base.is_empty() {
        out.push(Layer { name: String::new(), channels: order(base) });
    }
    for (name, chs) in map {
        out.push(Layer { name, channels: order(chs) });
    }
    Ok(out)
}

/// 처음 보여 줄 레이어: 기본 RGBA → Blender "Image"/"Combined" → beauty/rgba → 첫 색 레이어
pub fn default_layer(ls: &[Layer]) -> Option<String> {
    if ls.iter().any(|l| l.name.is_empty()) {
        return Some(String::new());
    }
    let last = |n: &str| n.rsplit('.').next().unwrap_or(n).to_lowercase();
    for want in ["image", "combined", "beauty", "rgba", "rgb"] {
        if let Some(l) = ls.iter().find(|l| last(&l.name) == want) {
            return Some(l.name.clone());
        }
    }
    ls.iter().find(|l| l.channels.iter().any(|c| c == "R")).or(ls.first()).map(|l| l.name.clone())
}

/// 기본 RGBA 채널이 없는 EXR(예: Blender 멀티레이어)인지
pub fn needs_layer_decode(path: &Path) -> bool {
    layers(path).map(|ls| !ls.iter().any(|l| l.name.is_empty())).unwrap_or(false)
}

fn order(mut v: Vec<String>) -> Vec<String> {
    let rank = |s: &str| match s { "R" | "r" | "X" | "x" | "U" | "u" => 0, "G" | "g" | "Y" | "y" | "V" | "v" => 1, "B" | "b" | "Z" | "z" | "W" | "w" => 2, "A" | "a" => 3, _ => 4 };
    v.sort_by(|a, b| rank(a).cmp(&rank(b)).then(a.cmp(b)));
    v
}

/// 한 레이어의 채널 값 (선형 실수)
struct Planes {
    key: (String, String, u64),
    w: usize,
    h: usize,
    names: Vec<String>,
    data: Vec<Vec<f32>>,
}

/// 최근 레이어 2개 기억 (지금 프레임 + 미리 읽은 다음 프레임)
static LAST: Mutex<Vec<std::sync::Arc<Planes>>> = Mutex::new(Vec::new());
const KEEP: usize = 2;

fn load(path: &Path, layer: &str, chans: &[String]) -> Result<Planes, String> {
    let mtime = std::fs::metadata(path).and_then(|m| m.modified()).ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
    let key = (path.to_string_lossy().into_owned(), layer.to_string(), mtime);
    let file = BufReader::new(File::open(path).map_err(|e| e.to_string())?);
    let reader = exr::block::read(file, false).map_err(|e| e.to_string())?;
    let header = reader.headers().first().ok_or("EXR 머리 정보가 없습니다")?.clone();
    let dw = header.data_window();
    let (w, h) = (dw.size.width(), dw.size.height());
    if w * h > 16384 * 16384 {
        return Err("그림이 너무 큽니다".into());
    }
    // 파일 채널 번호 → 우리가 모을 칸 번호
    let full = |c: &str| if layer.is_empty() || layer == c { c.to_string() } else { format!("{layer}.{c}") };
    let wanted: Vec<Option<usize>> = header.channels.list.iter()
        .map(|ch| chans.iter().position(|c| full(c) == ch.name.to_string()))
        .collect();
    let mut data = vec![vec![0f32; w * h]; chans.len()];
    let reader = reader
        .filter_chunks(false, |meta, tile, block| block.layer == 0 && !meta.headers[0].deep && tile.is_largest_resolution_level())
        .map_err(|e| e.to_string())?;
    reader
        .decompress_sequential(false, |_meta, block| {
            for line in block.lines(&header.channels) {
                let Some(slot) = wanted[line.location.channel] else { continue };
                let y = line.location.position.y();
                let x0 = line.location.position.x();
                if y >= h { continue; }
                let row = &mut data[slot][y * w..(y + 1) * w];
                let st = header.channels.list[line.location.channel].sample_type;
                // 다운샘플된 채널(subsampling)은 드물어 무시
                match st {
                    SampleType::F16 => for (i, v) in line.read_samples::<f16>().enumerate() { if let (Ok(v), Some(d)) = (v, row.get_mut(x0 + i)) { *d = v.to_f32(); } },
                    SampleType::F32 => for (i, v) in line.read_samples::<f32>().enumerate() { if let (Ok(v), Some(d)) = (v, row.get_mut(x0 + i)) { *d = v; } },
                    SampleType::U32 => for (i, v) in line.read_samples::<u32>().enumerate() { if let (Ok(v), Some(d)) = (v, row.get_mut(x0 + i)) { *d = v as f32; } },
                }
            }
            Ok(())
        })
        .map_err(|e| e.to_string())?;
    Ok(Planes { key, w, h, names: chans.to_vec(), data })
}

fn srgb(v: f32) -> u8 {
    let v = if v.is_finite() { v.max(0.0) } else { 0.0 };
    let s = if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
    (s.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

fn lin(v: f32) -> u8 {
    ((if v.is_finite() { v } else { 0.0 }).clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

/// 데이터 값의 범위 (무한대·배경용 아주 큰 값 제외)
fn range(v: &[f32]) -> (f32, f32) {
    let (mut lo, mut hi) = (f32::MAX, f32::MIN);
    for &x in v {
        if x.is_finite() && x.abs() < 1e9 {
            lo = lo.min(x);
            hi = hi.max(x);
        }
    }
    if lo > hi { (0.0, 1.0) } else if hi - lo < 1e-12 { (lo, lo + 1.0) } else { (lo, hi) }
}

/// 레이어 종류: 색(노출·sRGB 적용) / 노말(-1~1) / 데이터(최소~최대로 펼침)
#[derive(PartialEq)]
enum Kind { Color, Normal, Data }

fn kind_of(layer: &str, chans: &[String]) -> Kind {
    let l = layer.to_lowercase();
    if l.contains("normal") {
        Kind::Normal
    } else if chans.iter().any(|c| c == "R" || c == "G" || c == "B") {
        Kind::Color
    } else {
        Kind::Data
    }
}

/// channel: None = 레이어 전체, Some("R") = 그 채널만 흑백으로. 마지막 레이어를 기억해 둠(뷰어용)
pub fn render(path: &Path, layer: &str, channel: Option<&str>, exposure: f32) -> Result<RgbaImage, String> {
    let all = layers(path)?;
    let chans = all.iter().find(|l| l.name == layer).ok_or("레이어를 찾지 못했습니다")?.channels.clone();
    let mtime = std::fs::metadata(path).and_then(|m| m.modified()).ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
    let key = (path.to_string_lossy().into_owned(), layer.to_string(), mtime);
    // 잠금은 잠깐만: 푸는 동안(0.2~1초) 다른 요청을 막지 않게
    let hit = LAST.lock().map_err(|_| "잠금 오류")?.iter().find(|p| p.key == key).cloned();
    let planes = match hit {
        Some(p) => p,
        None => {
            let p = std::sync::Arc::new(load(path, layer, &chans)?);
            let mut g = LAST.lock().map_err(|_| "잠금 오류")?;
            g.retain(|x| x.key != key);
            g.insert(0, p.clone());
            g.truncate(KEEP);
            p
        }
    };
    // 가장 최근에 쓴 것을 앞으로
    if let Ok(mut g) = LAST.lock() {
        if let Some(i) = g.iter().position(|x| x.key == key) { let x = g.remove(i); g.insert(0, x); }
    }
    draw(&planes, &all, layer, channel, exposure)
}

/// 기억하지 않고 한 번만 (썸네일·기본 보기용)
pub fn render_once(path: &Path, layer: &str) -> Result<RgbaImage, String> {
    render_frame(path, Some(layer), None, 0.0)
}

/// 시퀀스 재생용: 기억하지 않고 한 장 (여러 장을 동시에 풀어도 서로 방해하지 않게).
/// layer가 None이거나 이 파일에 없으면 대표 레이어로
pub fn render_frame(path: &Path, layer: Option<&str>, channel: Option<&str>, exposure: f32) -> Result<RgbaImage, String> {
    let all = layers(path)?;
    let layer = match layer {
        Some(l) if all.iter().any(|x| x.name == l) => l.to_string(),
        _ => default_layer(&all).ok_or("EXR 레이어가 없습니다")?,
    };
    let chans = all.iter().find(|l| l.name == layer).ok_or("레이어를 찾지 못했습니다")?.channels.clone();
    let channel = channel.filter(|c| chans.iter().any(|x| x == c));
    let p = load(path, &layer, &chans)?;
    draw(&p, &all, &layer, channel, exposure)
}

fn draw(p: &Planes, all: &[Layer], layer: &str, channel: Option<&str>, exposure: f32) -> Result<RgbaImage, String> {
    let chans = &p.names;
    let gain = 2f32.powf(exposure);
    let kind = kind_of(layer, chans);
    let idx = |c: &str| p.names.iter().position(|n| n == c);
    let n = p.w * p.h;
    let mut out = vec![0u8; n * 4];

    // 채널 하나만 흑백으로
    if let Some(c) = channel {
        let i = idx(c).ok_or("채널을 찾지 못했습니다")?;
        let src = &p.data[i];
        let is_alpha = c == "A";
        let (lo, hi) = if kind == Kind::Data { range(src) } else { (0.0, 1.0) };
        for k in 0..n {
            let v = src[k];
            let g = if is_alpha { lin(v) } else {
                match kind {
                    Kind::Color => srgb(v * gain),
                    Kind::Normal => lin(v * 0.5 + 0.5),
                    Kind::Data => lin((v - lo) / (hi - lo)),
                }
            };
            out[k * 4..k * 4 + 4].copy_from_slice(&[g, g, g, 255]);
        }
        return RgbaImage::from_raw(p.w as u32, p.h as u32, out).ok_or_else(|| "그림 만들기 실패".into());
    }

    // 레이어 전체
    let pick3: Vec<usize> = {
        let names: Vec<&str> = match kind {
            Kind::Color => vec!["R", "G", "B"],
            _ => vec!["X", "Y", "Z"],
        };
        let mut v: Vec<usize> = names.iter().filter_map(|c| idx(c)).collect();
        if v.is_empty() {
            v = (0..p.names.len()).filter(|&i| p.names[i] != "A").take(3).collect();
        }
        if v.is_empty() { v.push(0); }
        v
    };
    let is_main = layer.is_empty() || default_layer(all).as_deref() == Some(layer);
    let alpha = if is_main { idx("A") } else { None };
    let ranges: Vec<(f32, f32)> = pick3.iter().map(|&i| if kind == Kind::Data { range(&p.data[i]) } else { (0.0, 1.0) }).collect();
    // 데이터 레이어가 채널 1개면 흑백, 2개면 RG
    for k in 0..n {
        let mut px = [0u8; 4];
        for (j, &ci) in pick3.iter().enumerate() {
            let v = p.data[ci][k];
            px[j] = match kind {
                Kind::Color => srgb(v * gain),
                Kind::Normal => lin(v * 0.5 + 0.5),
                Kind::Data => { let (lo, hi) = ranges[j]; lin((v - lo) / (hi - lo)) }
            };
        }
        if pick3.len() == 1 { px[1] = px[0]; px[2] = px[0]; }
        px[3] = alpha.map(|a| lin(p.data[a][k])).unwrap_or(255);
        out[k * 4..k * 4 + 4].copy_from_slice(&px);
    }
    RgbaImage::from_raw(p.w as u32, p.h as u32, out).ok_or_else(|| "그림 만들기 실패".into())
}

/// 메모리 비우기 (뷰어를 닫거나 다른 파일로 갈 때)
pub fn forget() {
    if let Ok(mut g) = LAST.lock() {
        g.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // EXR_SAMPLES=파일1;파일2 cargo test exr_samples -- --nocapture
    #[test]
    fn exr_samples() {
        let Ok(list) = std::env::var("EXR_SAMPLES") else { return };
        let out = std::env::var("EXR_OUT").unwrap_or_else(|_| std::env::temp_dir().to_string_lossy().into());
        for (n, p) in list.split(';').enumerate() {
            let path = Path::new(p);
            let t = std::time::Instant::now();
            let ls = layers(path).unwrap();
            println!("{p}: 레이어 {}개 ({:?})", ls.len(), t.elapsed());
            println!("  {:?}", ls.iter().map(|l| format!("{}[{}]", if l.name.is_empty() { "RGBA" } else { &l.name }, l.channels.join(""))).collect::<Vec<_>>());
            let def = default_layer(&ls).unwrap();
            println!("  처음 레이어: {:?}", def);
            for (ln, ch, ex) in [(def.as_str(), None, 0.0), ("Normal", None, 0.0), ("Mist", None, 0.0), ("AO", None, 0.0), ("", None, 0.0), ("", Some("A"), 0.0), ("diffuseFilter", None, 0.0), ("Z", None, 0.0), ("normals", None, 0.0), ("", None, 2.0), ("lighting", None, 0.0), ("cryptomatte_asset", None, 0.0)] {
                if !ls.iter().any(|l| l.name == ln) { continue; }
                let t = std::time::Instant::now();
                let img = render(path, ln, ch, ex).unwrap();
                println!("  {} {:?} 노출{}: {:?}", if ln.is_empty() { "RGBA" } else { ln }, ch, ex, t.elapsed());
                if n == 0 {
                    img.save(format!("{out}/exr_{}_{}_{}.png", if ln.is_empty() { "RGBA" } else { ln }, ch.unwrap_or("all"), ex)).unwrap();
                }
            }
        }
    }
}
