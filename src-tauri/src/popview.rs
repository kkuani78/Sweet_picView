// 1.12 뷰어 창 여러 개 (pop2, pop3 … — "뷰어 2", "뷰어 3")
//
// - 두 번째 창부터는 뷰어만: 같은 index.html을 열고, 화면은 창 이름(label이 pop으로 시작)을 보고 폴더 칸 없이 뷰어만 띄운다.
// - 여는 길: 앱 안 오른쪽 클릭 [새 창에서 보기]·Ctrl+Shift+Enter / 탐색기 Shift+더블클릭 / 탐색기 오른쪽 클릭 "picView 새 창에서 열기"(--new-window)
//   / 설정 "탐색기에서 열 때 새 창"(기본은 메인 창).
// - 0.5초 안에 한꺼번에 들어온 파일(탐색기에서 여러 장 고르고 Enter)은 창 하나에 묶음으로.
// - 창은 최대 8개. 넘으면 마지막 뷰어 창에서 연다.
// - 창 맨 위 제목 줄 색(Windows 11, DWM)을 창 번호마다 다르게. Windows 10은 화면 안 색 띠로 대신.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const MAX_POPS: usize = 8;
const BATCH_MS: u64 = 500;
/// 창 번호(2~9)마다 색 (RGB) — 화면의 POP_COLORS와 같게
pub const COLORS: [u32; 8] = [0xE67E22, 0x8E44AD, 0x16A085, 0xD63384, 0x2E86DE, 0x9A9A2E, 0xC0392B, 0x8D6E63];

#[derive(Default)]
pub struct Pops {
    pending: Mutex<HashMap<String, Vec<String>>>,
    batch: Mutex<Vec<String>>,
    pub open_new: AtomicBool,
}

pub fn color_of(n: usize) -> u32 {
    COLORS[(n.max(2) - 2) % COLORS.len()]
}

fn pop_numbers(app: &AppHandle) -> Vec<usize> {
    let mut v: Vec<usize> = app
        .webview_windows()
        .keys()
        .filter_map(|l| l.strip_prefix("pop").and_then(|n| n.parse().ok()))
        .collect();
    v.sort();
    v
}

pub fn has_pops(app: &AppHandle) -> bool {
    !pop_numbers(app).is_empty()
}

/// 새 뷰어 창 (메인 스레드가 아닌 곳에서 부를 것 — Windows에서 창 만들기가 멈추지 않게)
pub fn open(app: &AppHandle, files: Vec<String>) -> Result<(), String> {
    if files.is_empty() {
        return Ok(());
    }
    let nums = pop_numbers(app);
    if nums.len() >= MAX_POPS {
        let label = format!("pop{}", nums.last().unwrap());
        if let Some(w) = app.get_webview_window(&label) {
            let _ = app.emit_to(label.as_str(), "pop-files", files);
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        return Ok(());
    }
    let n = (2..).find(|k| !nums.contains(k)).unwrap();
    let label = format!("pop{n}");
    if let Ok(mut g) = app.state::<Pops>().pending.lock() {
        g.insert(label.clone(), files);
    }
    let mut cfg = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .ok_or("창 설정이 없습니다")?;
    cfg.label = label.clone();
    cfg.title = format!("Sweet picView — 뷰어 {n}");
    cfg.width = 1100.0;
    cfg.height = 800.0;
    cfg.min_width = Some(400.0);
    cfg.min_height = Some(300.0);
    let w = tauri::WebviewWindowBuilder::from_config(app, &cfg)
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    paint_frame(&w, color_of(n));
    let _ = w.set_focus();
    Ok(())
}

/// 창 제목 줄·테두리 색 (Windows 11만 — 10은 아무 일 없음)
#[cfg(windows)]
fn paint_frame(w: &tauri::WebviewWindow, rgb: u32) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWINDOWATTRIBUTE};
    let Ok(handle) = w.window_handle() else { return };
    let RawWindowHandle::Win32(h) = handle.as_raw() else { return };
    let hwnd = HWND(h.hwnd.get() as *mut core::ffi::c_void);
    let bgr = ((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF); // COLORREF = 0x00BBGGRR
    let white: u32 = 0x00FF_FFFF;
    unsafe {
        let p = &bgr as *const u32 as *const core::ffi::c_void;
        let _ = DwmSetWindowAttribute(hwnd, DWMWINDOWATTRIBUTE(35), p, 4); // 제목 줄
        let _ = DwmSetWindowAttribute(hwnd, DWMWINDOWATTRIBUTE(34), p, 4); // 테두리
        let _ = DwmSetWindowAttribute(hwnd, DWMWINDOWATTRIBUTE(36), &white as *const u32 as *const core::ffi::c_void, 4); // 제목 글자
    }
}
#[cfg(not(windows))]
fn paint_frame(_w: &tauri::WebviewWindow, _rgb: u32) {}

/// 탐색기에서 들어온 파일을 0.5초 모아 창 하나로
pub fn queue(app: &AppHandle, file: String) {
    let first = {
        let st = app.state::<Pops>();
        let Ok(mut g) = st.batch.lock() else { return };
        g.push(file);
        g.len() == 1
    };
    if !first {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(BATCH_MS));
        let files = app.state::<Pops>().batch.lock().map(|mut g| std::mem::take(&mut *g)).unwrap_or_default();
        let _ = open(&app, files);
    });
}

/// 지금 Shift가 눌려 있는지 (탐색기 Shift+더블클릭)
#[cfg(windows)]
pub fn shift_down() -> bool {
    unsafe { (windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(0x10) as u16 & 0x8000) != 0 }
}
#[cfg(not(windows))]
pub fn shift_down() -> bool {
    false
}

#[derive(serde::Serialize)]
pub struct PopInfo {
    n: usize,
    color: u32,
    files: Vec<String>,
}

/// 뷰어 창이 켜질 때 자기 번호·색·열 파일을 가져감
#[tauri::command]
pub fn pop_take(window: tauri::WebviewWindow, state: tauri::State<Pops>) -> Option<PopInfo> {
    let label = window.label().to_string();
    let n: usize = label.strip_prefix("pop")?.parse().ok()?;
    let files = state.pending.lock().ok().and_then(|mut g| g.remove(&label)).unwrap_or_default();
    Some(PopInfo { n, color: color_of(n), files })
}

/// 앱 안에서 [새 창에서 보기]
#[tauri::command]
pub async fn open_pop(app: AppHandle, files: Vec<String>) -> Result<(), String> {
    open(&app, files)
}

/// 설정: 탐색기에서 더블클릭하면 새 창으로 (메인 창이 켜질 때·바꿀 때 알려 줌)
#[tauri::command]
pub fn set_open_mode(new_window: bool, state: tauri::State<Pops>) {
    state.open_new.store(new_window, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn colors() {
        assert_eq!(color_of(2), 0xE67E22);
        assert_eq!(color_of(9), 0x8D6E63);
        assert_eq!(color_of(10), 0xE67E22);
    }
}
