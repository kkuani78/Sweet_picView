// 워터마크 넣기 (사본으로 저장)
//
// 화면 쪽에서 글자(Pretendard)·로고를 한 장의 "도장" 그림(PNG)으로 만들어 넘겨주면,
// 여기서는 이미지마다 크기에 맞게 줄이고·돌리고·자리를 잡아 합치기만 한다.
// (글꼴·글자 그리는 부품을 넣지 않아 설치파일이 커지지 않음)
// 자리 잡는 계산은 화면의 미리보기(watermark.js의 layout)와 똑같아야 한다.

use crate::tools::{load_for_edit, out_ext_for, out_target, save};
use base64::Engine;
use image::{imageops::FilterType, DynamicImage, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{AppHandle, Emitter};

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WmOpts {
    /// 도장 그림 (PNG, base64)
    stamp: String,
    /// tl | center | diag | tile | bottom
    position: String,
    /// 도장 가로 = 이미지 가로의 몇 % (대각선은 이미지 대각선 길이 기준)
    size: f64,
    /// 0~1
    opacity: f64,
    /// 여백 = 이미지 짧은 변의 몇 %
    margin: f64,
    format: String,
    quality: u8,
    output: String,
    subfolder: String,
    folder: Option<String>,
    suffix: String,
}

#[derive(Serialize)]
pub struct WmResult {
    path: String,
    out: Option<String>,
    error: Option<String>,
}

pub struct Layout {
    pub angle: f64,
    pub sw: f64,
    pub sh: f64,
    pub centers: Vec<(f64, f64)>,
}

/// 도장 자리 계산 (watermark.js의 layout과 같은 식)
pub fn layout(w: f64, h: f64, pos: &str, size: f64, margin: f64, stamp_w: f64, stamp_h: f64) -> Layout {
    let base = if pos == "diag" { (w * w + h * h).sqrt() } else { w };
    let sw = (size / 100.0 * base).max(1.0);
    let sh = (sw * stamp_h / stamp_w).max(1.0);
    let m = margin / 100.0 * w.min(h);
    match pos {
        "tl" => Layout { angle: 0.0, sw, sh, centers: vec![(m + sw / 2.0, m + sh / 2.0)] },
        "bottom" => Layout { angle: 0.0, sw, sh, centers: vec![(w / 2.0, h - m - sh / 2.0)] },
        "diag" => Layout { angle: -(h.atan2(w)), sw, sh, centers: vec![(w / 2.0, h / 2.0)] },
        "tile" => {
            // 기울인 바둑판: 돌린 좌표계에서 줄을 맞춰 깔고, 이미지 가운데를 기준으로 돌린다
            let a = -std::f64::consts::PI / 6.0;
            let (sx, sy) = (sw * 1.35, sh * 2.6);
            let r = (w * w + h * h).sqrt() / 2.0 + sw;
            let (c, s) = (a.cos(), a.sin());
            let (cx, cy) = (w / 2.0, h / 2.0);
            let pad = sw.max(sh);
            let mut centers = Vec::new();
            let rows = (r / sy).ceil() as i64;
            let cols = (r / sx).ceil() as i64 + 1;
            for j in -rows..=rows {
                let off = if j.rem_euclid(2) == 1 { sx / 2.0 } else { 0.0 };
                for i in -cols..=cols {
                    let (u, v) = (i as f64 * sx + off, j as f64 * sy);
                    let (x, y) = (cx + c * u - s * v, cy + s * u + c * v);
                    if x > -pad && x < w + pad && y > -pad && y < h + pad {
                        centers.push((x, y));
                    }
                }
            }
            Layout { angle: a, sw, sh, centers }
        }
        _ => Layout { angle: 0.0, sw, sh, centers: vec![(w / 2.0, h / 2.0)] },
    }
}

/// 돌리기 (양선형 보간, 투명 가장자리 번짐 없게 미리 곱한 알파로 계산)
fn rotate(src: &RgbaImage, a: f64) -> RgbaImage {
    if a.abs() < 1e-9 {
        return src.clone();
    }
    let (w, h) = (src.width() as f64, src.height() as f64);
    let (c, s) = (a.cos(), a.sin());
    let nw = (w * c.abs() + h * s.abs()).ceil() as u32;
    let nh = (w * s.abs() + h * c.abs()).ceil() as u32;
    let mut out = RgbaImage::new(nw.max(1), nh.max(1));
    let get = |x: i64, y: i64| -> [f64; 4] {
        if x < 0 || y < 0 || x >= w as i64 || y >= h as i64 {
            return [0.0; 4];
        }
        let p = src.get_pixel(x as u32, y as u32).0;
        let al = p[3] as f64 / 255.0;
        [p[0] as f64 * al, p[1] as f64 * al, p[2] as f64 * al, p[3] as f64]
    };
    for y in 0..nh {
        for x in 0..nw {
            let dx = x as f64 + 0.5 - nw as f64 / 2.0;
            let dy = y as f64 + 0.5 - nh as f64 / 2.0;
            let sx = c * dx + s * dy + w / 2.0 - 0.5;
            let sy = -s * dx + c * dy + h / 2.0 - 0.5;
            let (x0, y0) = (sx.floor(), sy.floor());
            let (fx, fy) = (sx - x0, sy - y0);
            let (x0, y0) = (x0 as i64, y0 as i64);
            let (p00, p10, p01, p11) = (get(x0, y0), get(x0 + 1, y0), get(x0, y0 + 1), get(x0 + 1, y0 + 1));
            let mut v = [0.0; 4];
            for k in 0..4 {
                v[k] = p00[k] * (1.0 - fx) * (1.0 - fy) + p10[k] * fx * (1.0 - fy) + p01[k] * (1.0 - fx) * fy + p11[k] * fx * fy;
            }
            if v[3] > 0.0 {
                let al = v[3] / 255.0;
                out.put_pixel(x, y, Rgba([(v[0] / al).round().min(255.0) as u8, (v[1] / al).round().min(255.0) as u8, (v[2] / al).round().min(255.0) as u8, v[3].round().min(255.0) as u8]));
            }
        }
    }
    out
}

/// 도장을 (cx, cy)가 가운데가 되게 얹기
fn blend(dst: &mut RgbaImage, st: &RgbaImage, cx: f64, cy: f64, opacity: f64) {
    let x0 = (cx - st.width() as f64 / 2.0).round() as i64;
    let y0 = (cy - st.height() as f64 / 2.0).round() as i64;
    let (dw, dh) = (dst.width() as i64, dst.height() as i64);
    for y in 0..st.height() as i64 {
        let ty = y0 + y;
        if ty < 0 || ty >= dh { continue; }
        for x in 0..st.width() as i64 {
            let tx = x0 + x;
            if tx < 0 || tx >= dw { continue; }
            let s = st.get_pixel(x as u32, y as u32).0;
            let a = s[3] as f64 / 255.0 * opacity;
            if a <= 0.0 { continue; }
            let d = dst.get_pixel_mut(tx as u32, ty as u32);
            let da = d.0[3] as f64 / 255.0;
            let oa = a + da * (1.0 - a);
            for k in 0..3 {
                let v = (s[k] as f64 * a + d.0[k] as f64 * da * (1.0 - a)) / oa.max(1e-9);
                d.0[k] = v.round().clamp(0.0, 255.0) as u8;
            }
            d.0[3] = (oa * 255.0).round() as u8;
        }
    }
}

/// 이미지 한 장에 워터마크
pub fn apply(img: &mut RgbaImage, stamp: &RgbaImage, o: &WmOpts) {
    let (w, h) = (img.width() as f64, img.height() as f64);
    let l = layout(w, h, &o.position, o.size, o.margin, stamp.width() as f64, stamp.height() as f64);
    let scaled = image::imageops::resize(stamp, l.sw.round().max(1.0) as u32, l.sh.round().max(1.0) as u32, FilterType::Lanczos3);
    let rotated = rotate(&scaled, l.angle);
    let op = o.opacity.clamp(0.0, 1.0);
    for (cx, cy) in l.centers {
        blend(img, &rotated, cx, cy, op);
    }
}

fn one(src: &Path, stamp: &RgbaImage, o: &WmOpts) -> Result<String, String> {
    let img = load_for_edit(src)?;
    let src_alpha = img.color().has_alpha();
    let mut rgba = img.to_rgba8();
    apply(&mut rgba, stamp, o);
    let has_alpha = src_alpha && rgba.pixels().any(|p| p.0[3] < 255);
    let ext = out_ext_for(&src.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase(), &o.format, has_alpha);
    let target = out_target(src, &o.output, &o.subfolder, o.folder.as_deref(), &o.suffix, ext, "watermark")?;
    save(&DynamicImage::ImageRgba8(rgba), &target, ext, o.quality)?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn watermark_images(app: AppHandle, paths: Vec<String>, opts: WmOpts) -> Result<Vec<WmResult>, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(opts.stamp.trim_start_matches("data:image/png;base64,")).map_err(|e| e.to_string())?;
    let stamp = image::load_from_memory(&bytes).map_err(|e| e.to_string())?.to_rgba8();
    if stamp.dimensions().0 == 0 {
        return Err("워터마크가 비어 있습니다".into());
    }
    let total = paths.len();
    let mut out = Vec::with_capacity(total);
    for (i, p) in paths.iter().enumerate() {
        let src = Path::new(p);
        let st = stamp.clone();
        let o = opts.clone();
        let sp = src.to_path_buf();
        let r = tauri::async_runtime::spawn_blocking(move || std::panic::catch_unwind(|| one(&sp, &st, &o)).unwrap_or_else(|_| Err("처리 중 오류".into())))
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
        out.push(match r {
            Ok(o) => WmResult { path: p.clone(), out: Some(o), error: None },
            Err(e) => WmResult { path: p.clone(), out: None, error: Some(e) },
        });
        let _ = app.emit("watermark-progress", (i + 1, total));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layouts() {
        let l = layout(1000.0, 500.0, "tl", 20.0, 3.0, 400.0, 100.0);
        assert_eq!(l.centers, vec![(15.0 + 100.0, 15.0 + 25.0)]);
        let l = layout(1000.0, 500.0, "bottom", 20.0, 3.0, 400.0, 100.0);
        assert_eq!(l.centers, vec![(500.0, 500.0 - 15.0 - 25.0)]);
        let l = layout(1000.0, 500.0, "diag", 50.0, 3.0, 400.0, 100.0);
        assert!((l.angle + (0.5f64).atan()).abs() < 1e-9);
        let l = layout(1000.0, 500.0, "tile", 15.0, 3.0, 400.0, 100.0);
        assert!(l.centers.len() > 10);
    }

    #[test]
    fn apply_and_save() {
        let mut img = RgbaImage::from_pixel(800, 600, Rgba([40, 40, 40, 255]));
        let stamp = RgbaImage::from_pixel(200, 50, Rgba([255, 255, 255, 255]));
        let o = WmOpts { stamp: String::new(), position: "center".into(), size: 50.0, opacity: 0.5, margin: 3.0, format: "png".into(), quality: 90, output: "subfolder".into(), subfolder: String::new(), folder: None, suffix: String::new() };
        apply(&mut img, &stamp, &o);
        let c = img.get_pixel(400, 300).0;
        assert!(c[0] > 140 && c[0] < 150, "가운데가 반투명 흰색으로 섞여야 함: {:?}", c);
        assert_eq!(img.get_pixel(5, 5).0[0], 40, "바깥은 그대로");
        for pos in ["tl", "diag", "tile", "bottom"] {
            let mut im = RgbaImage::from_pixel(640, 360, Rgba([0, 0, 0, 255]));
            apply(&mut im, &stamp, &WmOpts { position: pos.into(), ..o.clone() });
            assert!(im.pixels().any(|p| p.0[0] > 50), "{pos}: 워터마크가 보여야 함");
        }
    }
}
