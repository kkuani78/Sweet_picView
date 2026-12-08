// Sweet picView - 백엔드 (파일 읽기, 폴더 목록, 저장, 파일 연결)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod popview;
mod clip;
mod convert;
mod depth;
mod exrview;
mod watermark;
mod tools;
mod thumbs;
#[cfg(windows)]
mod wic;

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const NATIVE_EXT: &[&str] = &["jpg", "jpeg", "jfif", "png", "gif", "webp", "bmp", "svg", "avif", "ico"];

fn ext_of(p: &Path) -> String {
    p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}
fn is_image(p: &Path) -> bool {
    let e = ext_of(p);
    NATIVE_EXT.contains(&e.as_str()) || convert::needs_decode(&e)
}
fn skip_name(name: &str) -> bool {
    name.starts_with('.') || name.starts_with('$')
}
fn mtime_ms(md: &fs::Metadata) -> f64 {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

#[derive(Serialize)]
struct ImageEntry {
    name: String,
    path: String,
    size: u64,
    mtime: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    rel: Option<String>,
}

#[derive(Serialize)]
struct DirEntry {
    name: String,
    path: String,
}

#[derive(Serialize)]
struct ListResult {
    path: String,
    dirs: Vec<DirEntry>,
    images: Vec<ImageEntry>,
    error: Option<String>,
}

#[derive(Serialize)]
struct Root {
    label: String,
    path: String,
    kind: String,
}

/// 왼쪽 트리의 시작 폴더/드라이브 목록.
/// 빠르게 열리도록: async(화면을 멈추지 않음) + 드라이브는 실제로 열어 보지 않고 Windows 목록만 읽는다.
/// (연결 끊긴 네트워크 드라이브를 확인하다가 몇 초씩 멈추는 문제 방지)
#[tauri::command]
async fn get_roots(app: AppHandle) -> Vec<Root> {
    let mut roots = Vec::new();
    let pr = app.path();
    let special: Vec<(&str, Option<PathBuf>)> = vec![
        ("사진", pr.picture_dir().ok()),
        ("바탕화면", pr.desktop_dir().ok()),
        ("다운로드", pr.download_dir().ok()),
        ("문서", pr.document_dir().ok()),
        ("홈", pr.home_dir().ok()),
    ];
    for (label, p) in special.into_iter() {
        if let Some(p) = p {
            roots.push(Root { label: label.into(), path: p.to_string_lossy().into(), kind: "special".into() });
        }
    }
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};
        const DRIVE_REMOTE: u32 = 4;
        let mask = unsafe { GetLogicalDrives() };
        for i in 0..26u32 {
            if mask & (1 << i) == 0 {
                continue;
            }
            let d = format!("{}:\\", (b'A' + i as u8) as char);
            let kind = if unsafe { GetDriveTypeW(&HSTRING::from(d.as_str())) } == DRIVE_REMOTE { "network" } else { "drive" };
            roots.push(Root { label: d[..2].to_string(), path: d, kind: kind.into() });
        }
    }
    #[cfg(not(windows))]
    roots.push(Root { label: "/".into(), path: "/".into(), kind: "drive".into() });
    roots
}

#[tauri::command]
async fn list_dir(dir: String, images_only: Option<bool>, dirs_only: Option<bool>) -> ListResult {
    let mut res = ListResult { path: dir.clone(), dirs: vec![], images: vec![], error: None };
    let rd = match fs::read_dir(&dir) {
        Ok(r) => r,
        Err(e) => {
            res.error = Some(e.to_string());
            return res;
        }
    };
    let images_only = images_only.unwrap_or(false);
    let dirs_only = dirs_only.unwrap_or(false);
    for ent in rd.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        if skip_name(&name) {
            continue;
        }
        let path = ent.path();
        // 폴더 트리용: 이미지 파일 정보는 읽지 않는다
        if dirs_only {
            if entry_is_dir(&ent) {
                res.dirs.push(DirEntry { name, path: path.to_string_lossy().into() });
            }
            continue;
        }
        let md = match entry_meta(&ent) {
            Some(m) => m,
            None => continue,
        };
        if md.is_dir() {
            if !images_only {
                res.dirs.push(DirEntry { name, path: path.to_string_lossy().into() });
            }
        } else if is_image(&path) {
            res.images.push(ImageEntry { name, path: path.to_string_lossy().into(), size: md.len(), mtime: mtime_ms(&md), rel: None });
        }
    }
    res.dirs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    res
}

/// 폴더 목록을 읽을 때 이미 받아 둔 정보를 쓴다 (Windows에선 파일을 다시 열지 않아 네트워크 드라이브에서 빠름).
/// 바로가기 링크(심볼릭 링크·정션)만 실제 대상을 다시 확인한다.
fn entry_meta(ent: &fs::DirEntry) -> Option<fs::Metadata> {
    let ft = ent.file_type().ok()?;
    if ft.is_symlink() { fs::metadata(ent.path()).ok() } else { ent.metadata().ok() }
}

fn entry_is_dir(ent: &fs::DirEntry) -> bool {
    match ent.file_type() {
        Ok(ft) if ft.is_symlink() => fs::metadata(ent.path()).map(|m| m.is_dir()).unwrap_or(false),
        Ok(ft) => ft.is_dir(),
        Err(_) => false,
    }
}

#[tauri::command]
async fn list_recursive(dir: String) -> Vec<ImageEntry> {
    const MAX: usize = 20000;
    let root = PathBuf::from(&dir);
    let mut out = Vec::new();
    let mut stack = vec![(root.clone(), 0usize)];
    while let Some((d, depth)) = stack.pop() {
        if out.len() >= MAX || depth > 12 {
            continue;
        }
        let rd = match fs::read_dir(&d) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let rel = d.strip_prefix(&root).map(|r| r.to_string_lossy().to_string()).unwrap_or_default();
        for ent in rd.flatten() {
            let name = ent.file_name().to_string_lossy().to_string();
            if skip_name(&name) {
                continue;
            }
            let path = ent.path();
            let md = match entry_meta(&ent) {
                Some(m) => m,
                None => continue,
            };
            if md.is_dir() {
                stack.push((path, depth + 1));
            } else if is_image(&path) {
                out.push(ImageEntry { name, path: path.to_string_lossy().into(), size: md.len(), mtime: mtime_ms(&md), rel: Some(rel.clone()) });
                if out.len() >= MAX {
                    break;
                }
            }
        }
    }
    out
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
async fn pick_folder_for(app: AppHandle, start: Option<String>) -> Option<String> {
    let mut d = app.dialog().file();
    if let Some(s) = start { d = d.set_directory(s); }
    d.blocking_pick_folder().and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn parent_dir(p: String) -> Option<String> {
    Path::new(&p).parent().map(|x| x.to_string_lossy().to_string()).filter(|s| !s.is_empty() && *s != p)
}

fn header(req: &Request<'_>, key: &str) -> String {
    let raw = req.headers().get(key).and_then(|v| v.to_str().ok()).unwrap_or("");
    percent_encoding::percent_decode_str(raw).decode_utf8_lossy().to_string()
}

#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let data = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        _ => return Err("잘못된 데이터".into()),
    };
    let name = header(&request, "x-name");
    let filter = header(&request, "x-filter");
    let ext = header(&request, "x-ext");
    let target: Option<PathBuf> = if let Ok(dir) = std::env::var("PICVIEW_TEST_OUT") {
        Some(PathBuf::from(dir).join(&name))
    } else {
        let mut dlg = app.dialog().file().set_file_name(&name).add_filter(&filter, &[ext.as_str()]);
        if let Ok(d) = app.path().desktop_dir() {
            dlg = dlg.set_directory(d);
        }
        dlg.blocking_save_file().and_then(|f| f.into_path().ok())
    };
    match target {
        None => Ok(None),
        Some(t) => {
            fs::write(&t, data).map_err(|e| e.to_string())?;
            Ok(Some(t.to_string_lossy().to_string()))
        }
    }
}

/// 정해진 경로에 바로 저장 (보드 다시 저장). 임시 파일에 쓴 뒤 바꿔치기
#[tauri::command]
async fn save_to_path(request: Request<'_>) -> Result<Option<String>, String> {
    let data = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        _ => return Err("잘못된 데이터".into()),
    };
    let path = header(&request, "x-path");
    if path.is_empty() {
        return Err("경로가 없습니다".into());
    }
    let tmp = PathBuf::from(format!("{path}.spvtmp"));
    fs::write(&tmp, &data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(Some(path))
}

#[tauri::command]
async fn read_file(path: String) -> Result<Response, String> {
    fs::read(&path).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_path(p: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(p, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn show_in_folder(p: String) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(p).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_default_apps() -> Result<(), String> {
    tauri_plugin_opener::open_url("ms-settings:defaultapps", None::<&str>).map_err(|e| e.to_string())
}

// ---------- 업데이트 (GitHub 릴리스) ----------
#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let u = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(u.map(|u| UpdateInfo { version: u.version.clone(), current: u.current_version.clone(), notes: u.body.clone() }))
}

#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let u = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("이미 최신 버전입니다")?;
    let mut got: u64 = 0;
    let app2 = app.clone();
    u.download_and_install(
        move |chunk, total| {
            got += chunk as u64;
            let _ = app2.emit("update-progress", (got, total.unwrap_or(0)));
        },
        || {},
    )
    .await
    .map_err(|e| e.to_string())?;
    // Windows는 설치 프로그램이 실행되면서 앱이 닫히고, 설치 후 다시 켜진다
    app.restart();
}

struct LaunchPath(Mutex<Option<String>>);

// ---------- 레퍼런스 보드 (Sweet Ref) ----------
#[derive(Default)]
struct BoardPending(Mutex<(Vec<String>, Option<String>)>);

fn is_board_file(p: &str) -> bool {
    p.to_ascii_lowercase().ends_with(".sref")
}

fn create_board(app: &AppHandle, paths: Vec<String>, file: Option<String>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("board") {
        let _ = app.emit_to("board", "board-add", serde_json::json!({ "paths": paths, "file": file }));
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    if let Ok(mut g) = app.state::<BoardPending>().0.lock() {
        *g = (paths, file);
    }
    tauri::WebviewWindowBuilder::new(app, "board", tauri::WebviewUrl::App("board.html".into()))
        .title("Sweet Ref")
        .inner_size(960.0, 720.0)
        .min_inner_size(240.0, 160.0)
        .decorations(false)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// PicView에서 보드 열기 (paths: 보낼 이미지, file: 열 .sref)
#[tauri::command]
async fn open_board(app: AppHandle, paths: Vec<String>, file: Option<String>) -> Result<(), String> {
    create_board(&app, paths, file)
}

#[tauri::command]
fn board_take_pending(state: tauri::State<BoardPending>) -> (Vec<String>, Option<String>) {
    state.0.lock().map(|mut g| std::mem::take(&mut *g)).unwrap_or_default()
}

/// 뷰어(메인) 창을 보이게. 닫혀서 없으면 새로 만든다. 새로 만들었으면 true
fn ensure_main(app: &AppHandle) -> Option<(tauri::WebviewWindow, bool)> {
    if let Some(w) = app.get_webview_window("main") {
        return Some((w, false));
    }
    let cfg = app.config().app.windows.iter().find(|w| w.label == "main").cloned()?;
    let w = tauri::WebviewWindowBuilder::from_config(app, &cfg).ok()?.build().ok()?;
    Some((w, true))
}

fn show_main_window(app: &AppHandle, file: Option<String>) {
    if let Some((w, created)) = ensure_main(app) {
        if let Some(p) = file {
            if created {
                // 새 창은 아직 화면이 준비 전이라, 켜질 때 가져가도록 맡겨 둔다
                if let Ok(mut g) = app.state::<LaunchPath>().0.lock() {
                    *g = Some(p);
                }
            } else {
                let _ = app.emit_to("main", "open-file", p);
            }
        }
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[tauri::command]
async fn show_main(app: AppHandle) {
    show_main_window(&app, None);
}

/// 끌기용 작은 그림: 썸네일 캐시를 128px로 줄여 미리 곱한 BGRA로
#[cfg(windows)]
fn drag_icon(path: &Path) -> Option<spv_dragout::DragImage> {
    let t = thumbs::get(path).ok()?;
    let img = image::load_from_memory(&t.jpeg).ok()?.thumbnail(128, 128).to_rgba8();
    let (w, h) = img.dimensions();
    let mut px = img.into_raw();
    for p in px.chunks_exact_mut(4) {
        let a = p[3] as u32;
        let (r, g, b) = (p[0] as u32 * a / 255, p[1] as u32 * a / 255, p[2] as u32 * a / 255);
        p[0] = b as u8;
        p[1] = g as u8;
        p[2] = r as u8;
    }
    Some((w, h, px))
}

#[derive(Serialize)]
struct DragOut {
    dropped: bool,
    sent: usize,
    skipped: usize,
}

/// 선택한 파일을 다른 프로그램(보드·크롬·탐색기 등)으로 끌어다 놓기.
/// Windows 기본 끌기를 직접 사용: 경로를 그대로 넘겨서 네트워크 드라이브·여러 폴더·수천 개도 된다.
#[tauri::command]
async fn start_drag_files(window: tauri::WebviewWindow, paths: Vec<String>) -> Result<DragOut, String> {
    let files: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    if files.is_empty() {
        return Err("끌 파일이 없습니다".into());
    }
    let sent = files.len();
    #[cfg(windows)]
    let icon = drag_icon(&files[0]);
    #[cfg(not(windows))]
    let icon: Option<spv_dragout::DragImage> = None;
    let (tx, rx) = std::sync::mpsc::channel::<Result<bool, String>>();
    window
        .run_on_main_thread(move || {
            // 끌기 중 오류가 나도 프로그램이 꺼지지 않게
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| spv_dragout::start(&files, icon)))
                .unwrap_or_else(|_| Err("끌기 중 오류가 났습니다".into()));
            let _ = tx.send(r);
        })
        .map_err(|e| e.to_string())?;
    let dropped = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(Ok(false)))
        .await
        .map_err(|e| e.to_string())??;
    Ok(DragOut { dropped, sent, skipped: 0 })
}

/// 창 전체 투명도 (Windows 창 기능 사용, 0.15~1.0)
#[tauri::command]
fn set_window_opacity(window: tauri::WebviewWindow, opacity: f64) -> Result<(), String> {
    #[cfg(windows)]
    {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        use windows::Win32::Foundation::{COLORREF, HWND};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, GWL_EXSTYLE, LWA_ALPHA, WS_EX_LAYERED,
        };
        let handle = window.window_handle().map_err(|e| e.to_string())?;
        let RawWindowHandle::Win32(h) = handle.as_raw() else { return Err("창을 찾을 수 없습니다".into()) };
        let hwnd = HWND(h.hwnd.get() as *mut core::ffi::c_void);
        let alpha = (opacity.clamp(0.15, 1.0) * 255.0).round() as u8;
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            if ex & (WS_EX_LAYERED.0 as isize) == 0 {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | WS_EX_LAYERED.0 as isize);
            }
            SetLayeredWindowAttributes(hwnd, COLORREF(0), alpha, LWA_ALPHA).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, opacity);
        Err("이 운영체제에서는 창 투명도를 지원하지 않습니다".into())
    }
}

#[tauri::command]
async fn pick_open_file(app: AppHandle, filter: String, exts: Vec<String>) -> Option<String> {
    let e: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
    app.dialog()
        .file()
        .add_filter(&filter, &e)
        .blocking_pick_file()
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

fn file_arg<I: IntoIterator<Item = String>>(args: I) -> Option<String> {
    args.into_iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .find(|a| Path::new(a).exists())
}

/// 1.12: 보고 있는 파일이 바뀌었는지 — 크기·수정 시각(ms)만 (내용은 안 읽음). 없으면 None
#[tauri::command]
async fn file_stamp(path: String) -> Option<(u64, u64)> {
    tauri::async_runtime::spawn_blocking(move || {
        let m = fs::metadata(&path).ok()?;
        let t = m.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
        Some((m.len(), t))
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
fn get_launch_path(state: tauri::State<LaunchPath>) -> Option<String> {
    state.0.lock().ok().and_then(|mut g| g.take())
}

// 사진 정보(EXIF): [이름, 값] 목록
#[derive(Serialize)]
struct ExrLayers {
    layers: Vec<exrview::Layer>,
    default: Option<String>,
}

/// EXR 레이어 목록 (헤더만 읽음)
#[tauri::command]
async fn exr_layers(path: String) -> Result<ExrLayers, String> {
    let layers = exrview::layers(Path::new(&path))?;
    let default = exrview::default_layer(&layers);
    Ok(ExrLayers { layers, default })
}

/// EXR 레이어(·채널·노출)를 그림으로. PNG(빠른 압축) 바이트를 돌려준다
#[tauri::command]
async fn exr_layer_image(path: String, layer: String, channel: Option<String>, exposure: f32) -> Result<tauri::ipc::Response, String> {
    let img = exrview::render(Path::new(&path), &layer, channel.as_deref(), exposure)?;
    let mut out = Vec::new();
    use image::ImageEncoder;
    image::codecs::png::PngEncoder::new_with_quality(&mut out, image::codecs::png::CompressionType::Fast, image::codecs::png::FilterType::Sub)
        .write_image(img.as_raw(), img.width(), img.height(), image::ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(out))
}

/// 시퀀스 재생용 한 프레임: 앞 8바이트(가로·세로, little-endian) + RGBA 픽셀.
/// max_w보다 크면 줄인다(프록시). EXR은 레이어·채널·노출 적용, 그 밖의 형식은 일반 디코드
#[tauri::command]
async fn seq_frame(path: String, layer: Option<String>, channel: Option<String>, exposure: f32, max_w: u32) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(&path);
        let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        let img = if ext == "exr" {
            exrview::render_frame(p, layer.as_deref(), channel.as_deref(), exposure)?
        } else if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "jpe" | "bmp" | "gif" | "webp") {
            image::ImageReader::open(p).map_err(|e| e.to_string())?
                .with_guessed_format().map_err(|e| e.to_string())?
                .decode().map_err(|e| e.to_string())?.to_rgba8()
        } else {
            convert::decode_full(p, &ext)?
        };
        let img = if max_w > 0 && img.width() > max_w {
            let h = ((img.height() as u64 * max_w as u64) / img.width() as u64).max(1) as u32;
            image::imageops::thumbnail(&img, max_w, h)
        } else {
            img
        };
        let mut out = Vec::with_capacity(8 + img.as_raw().len());
        out.extend_from_slice(&img.width().to_le_bytes());
        out.extend_from_slice(&img.height().to_le_bytes());
        out.extend_from_slice(img.as_raw());
        Ok(tauri::ipc::Response::new(out))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 뷰어를 닫으면 EXR 레이어 메모리 비우기
#[tauri::command]
async fn exr_forget() {
    exrview::forget();
}

/// 이미지 비트 수 (헤더만 읽음)
#[tauri::command]
async fn image_depth(path: String) -> Option<String> {
    depth::bit_depth(Path::new(&path))
}

#[tauri::command]
async fn exif_info(path: String) -> Vec<(String, String)> {
    use exif::{In, Tag};
    let mut out = Vec::new();
    // 클립스튜디오: 원본 캔버스 크기와 미리보기 비율
    if path.to_lowercase().ends_with(".clip") {
        if let Ok(p) = clip::preview(Path::new(&path)) {
            if p.canvas_w > 0 {
                out.push(("원본 캔버스".into(), format!("{} × {}", p.canvas_w, p.canvas_h)));
                let pct = (p.preview_w as f64 * 100.0 / p.canvas_w as f64).round();
                out.push(("표시".into(), format!("내장 미리보기 {} × {} ({pct}%)", p.preview_w, p.preview_h)));
            }
        }
        return out;
    }
    let file = match fs::File::open(&path) {
        Ok(f) => f,
        Err(_) => return out,
    };
    let mut reader = std::io::BufReader::new(file);
    let ex = match exif::Reader::new().read_from_container(&mut reader) {
        Ok(e) => e,
        Err(_) => return out,
    };
    let tags: &[(Tag, &str)] = &[
        (Tag::DateTimeOriginal, "촬영 일시"),
        (Tag::Make, "제조사"),
        (Tag::Model, "카메라"),
        (Tag::LensModel, "렌즈"),
        (Tag::FocalLength, "초점 거리"),
        (Tag::FNumber, "조리개"),
        (Tag::ExposureTime, "셔터 속도"),
        (Tag::PhotographicSensitivity, "ISO"),
        (Tag::ExposureBiasValue, "노출 보정"),
        (Tag::Flash, "플래시"),
        (Tag::WhiteBalance, "화이트 밸런스"),
        (Tag::Software, "소프트웨어"),
        (Tag::Artist, "작성자"),
    ];
    for (tag, label) in tags {
        if let Some(f) = ex.get_field(*tag, In::PRIMARY) {
            let v = f.display_value().with_unit(&ex).to_string();
            let v = v.trim_matches('"').trim().to_string();
            if !v.is_empty() {
                out.push((label.to_string(), v));
            }
        }
    }
    out
}

fn mime_for(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn main() {
    // 1.12: 탐색기에서 Shift+더블클릭 — 탐색기는 Shift를 알려 주지 않으므로 켜지자마자 키를 보고,
    // 눌려 있으면 --new-window를 붙여 한 번 더 실행(이미 켜진 picView가 받아 새 창으로 연다)
    {
        let args: Vec<String> = std::env::args().collect();
        if !args.iter().any(|a| a == "--new-window") && popview::shift_down() {
            if let (Some(f), Ok(exe)) = (file_arg(args.clone()), std::env::current_exe()) {
                if !is_board_file(&f) && std::process::Command::new(exe).arg("--new-window").arg(&f).spawn().is_ok() {
                    return;
                }
            }
        }
    }
    let launch_arg = file_arg(std::env::args());
    let board_file = launch_arg.clone().filter(|p| is_board_file(p));
    let launch = launch_arg.filter(|p| !is_board_file(p));
    std::thread::spawn(convert::clean_cache);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // 이미 실행 중일 때 다른 이미지를 더블클릭하면 같은 창에서 연다
            let new_flag = args.iter().any(|a| a == "--new-window");
            let file = file_arg(args);
            if let Some(p) = &file {
                if is_board_file(p) {
                    let _ = create_board(app, vec![], Some(p.clone()));
                    return;
                }
                // 1.12: 새 뷰어 창 — 탐색기 오른쪽 클릭 "새 창에서 열기"·Shift+더블클릭(--new-window)·설정 "새 창으로"
                let pops = app.state::<popview::Pops>();
                if new_flag || popview::shift_down() || pops.open_new.load(std::sync::atomic::Ordering::Relaxed) {
                    popview::queue(app, p.clone());
                    return;
                }
            }
            // 이미지 더블클릭 또는 시작 메뉴 아이콘: 뷰어를 보이게 (닫혀 있으면 다시 만듦)
            let app = app.clone();
            tauri::async_runtime::spawn(async move { show_main_window(&app, file) });
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(LaunchPath(Mutex::new(launch)))
        .manage(BoardPending::default())
        .manage(popview::Pops::default())
        .setup(move |app| {
            if let Some(f) = board_file.clone() {
                // .sref를 더블클릭해서 켠 경우: 보드만 띄운다
                if let Some(m) = app.get_webview_window("main") {
                    let _ = m.hide();
                }
                let _ = create_board(app.handle(), vec![], Some(f));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // 보드가 열려 있을 때 뷰어를 닫으면 숨기기만 (나중에 다시 불러올 수 있게)
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && window.app_handle().get_webview_window("board").is_some() {
                    api.prevent_close();
                    let _ = window.hide();
                    return;
                }
            }
            // 메인 창이 숨겨진 상태에서 보드를 닫으면 프로그램 종료
            if let tauri::WindowEvent::Destroyed = event {
                if window.label() == "board" {
                    let app = window.app_handle();
                    match app.get_webview_window("main") {
                        Some(m) => {
                            if !m.is_visible().unwrap_or(true) && !popview::has_pops(app) {
                                app.exit(0);
                            }
                        }
                        None => {
                            if !popview::has_pops(app) {
                                app.exit(0);
                            }
                        }
                    }
                }
            }
        })
        // localimg://localhost/<경로>  →  실제 이미지 파일
        .register_asynchronous_uri_scheme_protocol("localimg", |_ctx, request, responder| {
            let raw = request.uri().path().trim_start_matches('/').to_string();
            std::thread::spawn(move || {
                let p = percent_encoding::percent_decode_str(&raw).decode_utf8_lossy().to_string();
                let path = PathBuf::from(&p);
                let ext = ext_of(&path);
                let result = if convert::needs_decode(&ext) {
                    convert::get(&path, &ext)
                } else {
                    fs::read(&path).map(|b| (b, mime_for(&ext))).map_err(|e| e.to_string())
                };
                let resp = match result {
                    Ok((bytes, mime)) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", mime)
                        .header("Access-Control-Allow-Origin", "*")
                        .header("Cache-Control", "max-age=3600")
                        .body(bytes)
                        .unwrap(),
                    Err(err) => tauri::http::Response::builder()
                        .status(415)
                        .header("Access-Control-Allow-Origin", "*")
                        .header("Access-Control-Expose-Headers", "X-Error")
                        .header("X-Error", percent_encoding::utf8_percent_encode(&err, percent_encoding::NON_ALPHANUMERIC).to_string())
                        .body(Vec::new())
                        .unwrap(),
                };
                responder.respond(resp);
            });
        })
        // thumb://localhost/<경로>  →  작은 썸네일 JPEG (X-W, X-H: 원본 크기)
        .register_asynchronous_uri_scheme_protocol("thumb", |_ctx, request, responder| {
            let raw = request.uri().path().trim_start_matches('/').to_string();
            std::thread::spawn(move || {
                let p = percent_encoding::percent_decode_str(&raw).decode_utf8_lossy().to_string();
                let resp = match thumbs::get(Path::new(&p)) {
                    Ok(t) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", "image/jpeg")
                        .header("Access-Control-Allow-Origin", "*")
                        .header("Access-Control-Expose-Headers", "X-W, X-H")
                        .header("X-W", t.w.to_string())
                        .header("X-H", t.h.to_string())
                        .header("Cache-Control", "max-age=3600")
                        .body(t.jpeg)
                        .unwrap(),
                    Err(_) => tauri::http::Response::builder()
                        .status(415)
                        .header("Access-Control-Allow-Origin", "*")
                        .body(Vec::new())
                        .unwrap(),
                };
                responder.respond(resp);
            });
        })
        .invoke_handler(tauri::generate_handler![
            get_roots,
            list_dir,
            list_recursive,
            pick_folder,
            parent_dir,
            save_file,
            save_to_path,
            read_file,
            open_path,
            show_in_folder,
            open_default_apps,
            get_launch_path,
            exif_info,
            image_depth,
            exr_layers,
            exr_layer_image,
            exr_forget,
            seq_frame,
            watermark::watermark_images,
            pick_folder_for,
            app_version,
            open_board,
            board_take_pending,
            show_main,
            pick_open_file,
            set_window_opacity,
            start_drag_files,
            check_update,
            install_update,
            tools::resize_images,
            tools::rename_files,
            tools::transfer_files,
            file_stamp,
            popview::pop_take,
            popview::open_pop,
            popview::set_open_mode
        ])
        .run(tauri::generate_context!())
        .expect("Sweet picView 실행 오류");
}
