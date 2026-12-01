// 이미지 비트 수 (색 깊이) — 파일 앞부분(헤더)만 읽어서 알려 준다. 픽셀은 풀지 않는다.
// 예: "24비트 (RGB, 채널당 8비트)", "32비트 (RGBA, 채널당 8비트)", "8비트 (팔레트 256색)"

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

/// 채널 구성과 채널당 비트로 설명 만들기
fn describe(kind: &str, channels: u32, bits: u32, float: bool) -> String {
    let total = channels * bits;
    let unit = if float { "비트 실수" } else { "비트" };
    format!("{total}비트 ({kind}, 채널당 {bits}{unit})")
}

fn palette(bits: u32) -> String {
    format!("{bits}비트 (팔레트 {}색)", 1u32 << bits.min(16))
}

fn kind_of(channels: u32) -> &'static str {
    match channels {
        1 => "흑백",
        2 => "흑백+알파",
        3 => "RGB",
        _ => "RGBA",
    }
}

pub fn bit_depth(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let mut head = [0u8; 32];
    let n = f.read(&mut head).ok()?;
    let head = &head[..n];
    if head.starts_with(b"\x89PNG\r\n\x1a\n") && n >= 26 {
        return png(head[24] as u32, head[25]);
    }
    if head.starts_with(&[0xff, 0xd8]) {
        f.seek(SeekFrom::Start(2)).ok()?;
        return jpeg(&mut BufReader::new(f));
    }
    if head.starts_with(b"8BPS") && n >= 26 {
        let ch = u16::from_be_bytes([head[12], head[13]]) as u32;
        let bits = u16::from_be_bytes([head[22], head[23]]) as u32;
        let mode = u16::from_be_bytes([head[24], head[25]]);
        return psd(ch, bits, mode);
    }
    if head.starts_with(b"GIF8") {
        let bits = if n > 10 && head[10] & 0x80 != 0 { (head[10] & 7) as u32 + 1 } else { 8 };
        return Some(palette(bits));
    }
    if head.starts_with(&[0x76, 0x2f, 0x31, 0x01]) {
        f.seek(SeekFrom::Start(8)).ok()?;
        return exr(&mut BufReader::new(f));
    }
    if head.starts_with(b"FOR4") || head.starts_with(b"FORM") {
        let mut buf = vec![0u8; 256];
        f.seek(SeekFrom::Start(0)).ok()?;
        let n = f.read(&mut buf).ok()?;
        return iff(&buf[..n]);
    }
    // 그 밖(TIFF·TGA·BMP·WebP·ICO 등): 이미지 라이브러리에 헤더만 읽게 한다
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    if crate::convert::is_special_only(&ext) {
        return None; // RAW·HEIC·CLIP·IFF: 보이는 그림이 원본 데이터가 아니라서 표시하지 않음
    }
    generic(path)
}

fn png(bits: u32, color: u8) -> Option<String> {
    Some(match color {
        0 => describe("흑백", 1, bits, false),
        2 => describe("RGB", 3, bits, false),
        3 => palette(bits),
        4 => describe("흑백+알파", 2, bits, false),
        6 => describe("RGBA", 4, bits, false),
        _ => return None,
    })
}

fn jpeg<R: Read>(r: &mut R) -> Option<String> {
    // 마커를 따라가다 SOF(프레임 시작)에서 정밀도·성분 수를 읽는다
    let mut b = [0u8; 2];
    for _ in 0..512 {
        r.read_exact(&mut b).ok()?;
        if b[0] != 0xff {
            return None;
        }
        let mut m = b[1];
        while m == 0xff {
            let mut one = [0u8; 1];
            r.read_exact(&mut one).ok()?;
            m = one[0];
        }
        if m == 0xd8 || (0xd0..=0xd7).contains(&m) || m == 0x01 {
            continue;
        }
        r.read_exact(&mut b).ok()?;
        let len = u16::from_be_bytes(b) as usize;
        if len < 2 {
            return None;
        }
        let is_sof = (0xc0..=0xcf).contains(&m) && m != 0xc4 && m != 0xc8 && m != 0xcc;
        let mut seg = vec![0u8; len - 2];
        r.read_exact(&mut seg).ok()?;
        if is_sof && seg.len() >= 6 {
            let bits = seg[0] as u32;
            let comps = seg[5] as u32;
            return Some(match comps {
                1 => describe("흑백", 1, bits, false),
                3 => describe("RGB", 3, bits, false),
                4 => describe("CMYK", 4, bits, false),
                c => describe("채널", c, bits, false),
            });
        }
        if m == 0xda {
            return None;
        }
    }
    None
}

fn psd(ch: u32, bits: u32, mode: u16) -> Option<String> {
    let (kind, base) = match mode {
        0 => return Some("1비트 (흑백 비트맵)".into()),
        1 => ("흑백", 1),
        2 => return Some(palette(bits)),
        3 => ("RGB", 3),
        4 => ("CMYK", 4),
        7 => ("다중 채널", ch),
        8 => ("듀오톤", 1),
        9 => ("Lab", 3),
        _ => return None,
    };
    let kind = if ch > base { if kind == "RGB" { "RGBA".to_string() } else { format!("{kind}+알파") } } else { kind.to_string() };
    Some(describe(&kind, ch.max(1), bits, bits == 32))
}

fn exr<R: Read>(r: &mut R) -> Option<String> {
    // 머리 속성 중 "channels"(chlist)만 읽는다: 이름\0, 형식(0 정수·1 half·2 float), 기타 12바이트
    let mut buf = Vec::new();
    r.take(64 * 1024).read_to_end(&mut buf).ok()?;
    let cstr = |b: &[u8], i: usize| -> Option<(String, usize)> {
        let end = i + b.get(i..)?.iter().position(|&c| c == 0)?;
        Some((String::from_utf8_lossy(&b[i..end]).into_owned(), end + 1))
    };
    let mut i = 0;
    loop {
        let (name, j) = cstr(&buf, i)?;
        if name.is_empty() {
            return None;
        }
        let (_ty, j) = cstr(&buf, j)?;
        let size = i32::from_le_bytes(buf.get(j..j + 4)?.try_into().ok()?) as usize;
        let val = buf.get(j + 4..j + 4 + size)?;
        if name == "channels" {
            // 채널 목록: (전체 이름, 비트, 실수 여부)
            let mut list: Vec<(String, u32, bool)> = Vec::new();
            let mut k = 0;
            while k < val.len() && val[k] != 0 {
                let (cn, nk) = cstr(val, k)?;
                let t = i32::from_le_bytes(val.get(nk..nk + 4)?.try_into().ok()?);
                list.push((cn, if t == 1 { 16 } else { 32 }, t != 0));
                k = nk + 16;
            }
            if list.is_empty() {
                return None;
            }
            // 대표 레이어(기본 RGBA → Blender Image/Combined)의 채널로 계산, 레이어가 여럿이면 전체 채널 수도
            let is_rgba = |c: &str| matches!(c, "R" | "G" | "B" | "A");
            let split = |n: &str| match n.rfind('.') { Some(i) => (n[..i].to_string(), n[i + 1..].to_string()), None => (String::new(), n.to_string()) };
            let mut main: Vec<&(String, u32, bool)> = list.iter().filter(|c| { let (l, ch) = split(&c.0); l.is_empty() && is_rgba(&ch) }).collect();
            if main.is_empty() {
                for want in ["image", "combined", "beauty", "rgba"] {
                    main = list.iter().filter(|c| { let (l, ch) = split(&c.0); l.rsplit('.').next().unwrap_or("").eq_ignore_ascii_case(want) && is_rgba(&ch) }).collect();
                    if !main.is_empty() { break; }
                }
            }
            if main.is_empty() {
                main = list.iter().take(4).collect();
            }
            let count = main.len() as u32;
            let bits = main.iter().map(|c| c.1).max().unwrap_or(32);
            let float = main.iter().any(|c| c.2);
            let base = describe(kind_of(count.min(4)), count, bits, float);
            return Some(if list.len() > main.len() { format!("{base} · 전체 {}채널", list.len()) } else { base });
        }
        i = j + 4 + size;
    }
}

fn iff(b: &[u8]) -> Option<String> {
    let find = |tag: &[u8]| b.windows(4).position(|w| w == tag).map(|i| i + 8);
    if let Some(body) = find(b"TBHD") {
        // Maya IFF: flags(+12) 2=알파, bytes(+16) 0=8비트 1=16비트
        let flags = u32::from_be_bytes(b.get(body + 12..body + 16)?.try_into().ok()?);
        let bits = if u16::from_be_bytes(b.get(body + 16..body + 18)?.try_into().ok()?) == 0 { 8 } else { 16 };
        let ch = if flags & 2 != 0 { 4 } else { 3 };
        return Some(describe(kind_of(ch), ch, bits, false));
    }
    if let Some(body) = find(b"BMHD") {
        // Amiga ILBM/PBM: 비트 평면 수(+8)
        let planes = *b.get(body + 8)? as u32;
        return Some(match planes {
            24 => describe("RGB", 3, 8, false),
            32 => describe("RGBA", 4, 8, false),
            p if p <= 8 => palette(p),
            p => format!("{p}비트"),
        });
    }
    None
}

fn generic(path: &Path) -> Option<String> {
    use image::{ExtendedColorType as E, ImageDecoder};
    let dec = image::ImageReader::open(path).ok()?.with_guessed_format().ok()?.into_decoder().ok()?;
    let t = dec.original_color_type();
    Some(match t {
        E::Unknown(b) => palette(b as u32),
        E::Rgb5x1 => "16비트 (RGB, 채널당 5비트)".into(),
        E::Cmyk8 => describe("CMYK", 4, 8, false),
        E::Cmyk16 => describe("CMYK", 4, 16, false),
        E::A8 => describe("알파", 1, 8, false),
        _ => {
            let ch = t.channel_count() as u32;
            let float = matches!(t, E::Rgb32F | E::Rgba32F);
            describe(kind_of(ch), ch, t.bits_per_pixel() as u32 / ch.max(1), float)
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn save(name: &str, img: image::DynamicImage) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("spv-depth-{name}"));
        img.save(&p).unwrap();
        p
    }

    #[test]
    fn depths() {
        use image::{DynamicImage as D, ImageBuffer};
        let rgb = D::ImageRgb8(ImageBuffer::new(4, 4));
        assert_eq!(bit_depth(&save("a.png", rgb.clone())).unwrap(), "24비트 (RGB, 채널당 8비트)");
        assert_eq!(bit_depth(&save("a.jpg", rgb.clone())).unwrap(), "24비트 (RGB, 채널당 8비트)");
        assert_eq!(bit_depth(&save("b.png", D::ImageRgba8(ImageBuffer::new(4, 4)))).unwrap(), "32비트 (RGBA, 채널당 8비트)");
        assert_eq!(bit_depth(&save("c.png", D::ImageRgb16(ImageBuffer::new(4, 4)))).unwrap(), "48비트 (RGB, 채널당 16비트)");
        assert_eq!(bit_depth(&save("d.png", D::ImageLuma8(ImageBuffer::new(4, 4)))).unwrap(), "8비트 (흑백, 채널당 8비트)");
        assert_eq!(bit_depth(&save("e.jpg", D::ImageLuma8(ImageBuffer::new(4, 4)))).unwrap(), "8비트 (흑백, 채널당 8비트)");
        assert_eq!(bit_depth(&save("f.tif", D::ImageRgba16(ImageBuffer::new(4, 4)))).unwrap(), "64비트 (RGBA, 채널당 16비트)");
        assert_eq!(bit_depth(&save("g.tga", rgb.clone())).unwrap(), "24비트 (RGB, 채널당 8비트)");
        assert_eq!(bit_depth(&save("h.bmp", rgb.clone())).unwrap(), "24비트 (RGB, 채널당 8비트)");
        assert_eq!(bit_depth(&save("i.exr", D::ImageRgba32F(ImageBuffer::new(4, 4)))).unwrap(), "128비트 (RGBA, 채널당 32비트 실수)");
        assert!(bit_depth(&save("j.gif", D::ImageRgba8(ImageBuffer::new(4, 4)))).unwrap().contains("팔레트"));
    }
}

#[cfg(test)]
mod samples {
    // DEPTH_SAMPLES=파일1;파일2 cargo test depth_samples -- --nocapture
    #[test]
    fn depth_samples() {
        let Ok(list) = std::env::var("DEPTH_SAMPLES") else { return };
        for p in list.split(';') {
            println!("{p}: {:?}", super::bit_depth(std::path::Path::new(p)));
        }
    }
}
