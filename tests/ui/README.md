# 화면 시험 (Playwright)

`server.py` = 가짜 백엔드(화면 코드 `renderer/`를 일반 크롬에서 열고 Tauri 명령을 HTTP로 흉내), `shim.js` = 화면 쪽 연결 바꾸기. `test_*.py`는 기능별 시험, `bench_*.py`는 속도 측정.

- 원래 자리: `/home/claude/mock` (경로가 `ROOT=/home/claude/sweet_picview/renderer`, `OUT=/home/claude/out2` 로 박혀 있음) — 다른 곳에서 돌리면 맞춘다.
- 시험 그림은 저장소에 없음: 스크립트가 가리키는 `/home/claude/testimgs`·`seqtest`·`exrtest` 등은 그때그때 만든 것(EXR·시퀀스·CLIP 샘플). 필요하면 다시 만든다.
- `test_app_electron_old.py`는 Tauri 전환 전(Electron) 시험 — 참고용.
- Rust 쪽은 실제 디코드·Windows 기능(WIC·탐색기 썸네일·DWM)이 있어 Windows 빌드에서 확인한다.
