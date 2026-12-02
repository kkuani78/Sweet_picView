// Sweet picView — 시퀀스 재생 (플립북)
// 처음 "시퀀스 재생"을 누를 때만 불러온다 (시작 속도에 영향 없음).
//
// 방식: 프레임을 미리 읽어 메모리에 두고(캐시), 읽은 구간은 정해진 속도로 재생한다.
// - 메모리 한도 안에서 재생 위치 앞쪽부터 채우고, 넘치면 지나간 프레임부터 버린다.
// - 여러 장을 동시에 읽는다(네트워크 드라이브에서 처음 읽는 속도를 높이려고).
// - 재생 방식: "모든 프레임"(못 따라가면 느려짐) / "실시간"(목표 속도 유지, 못 읽은 프레임은 건너뜀)
(() => {
  const $ = (q, r = document) => r.querySelector(q);
  const store = {
    get(k, d) { try { const v = localStorage.getItem('seq.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('seq.' + k, JSON.stringify(v)); } catch { /* 저장 못 해도 동작엔 지장 없음 */ } },
  };

  const S = {
    open: false,
    frames: [],          // [{ path, name, num, w?, h? }]
    cache: new Map(),    // index → ImageBitmap
    inflight: new Set(),
    gen: 0,              // 설정이 바뀌면 올려서 이전 읽기 결과를 버린다
    cur: 0,
    playing: false,
    loop: store.get('loop', true),
    fps: store.get('fps', 24),
    mode: store.get('mode', 'all'),          // all | realtime
    proxy: store.get('proxy', 'screen'),     // screen | full | half | quarter
    memGB: store.get('memGB', 2),
    exr: null,           // { layer, ch, exp } 또는 null(기본)
    frameBytes: 0,
    fullW: 0,
    drawn: [],           // 실제 fps 계산용 (화면에 새 프레임을 그린 시각)
    t0: 0, f0: 0, lastShown: 0,
    shownIdx: -1,
    raf: 0,
    workers: 0,
    api: null,
  };

  // ---------- 화면 ----------
  function build() {
    if ($('#seq')) return;
    const el = document.createElement('div');
    el.id = 'seq';
    el.className = 'hidden';
    el.innerHTML = `
      <canvas id="seqCanvas"></canvas>
      <div id="seqTop"><span id="seqName"></span><span id="seqFps"></span></div>
      <div id="seqWait" class="hidden">읽는 중…</div>
      <div id="seqBottom">
        <canvas id="seqTimeline" title="클릭하거나 끌어서 이동 · 초록 = 읽어 둔 프레임"></canvas>
        <div id="seqBar">
          <button data-a="first" title="처음 (Home)">⏮</button>
          <button data-a="prev" title="이전 프레임 (←)">◀</button>
          <button data-a="play" id="seqPlay" title="재생/정지 (Space)">▶</button>
          <button data-a="next" title="다음 프레임 (→)">▶|</button>
          <button data-a="last" title="끝 (End)">⏭</button>
          <button data-a="loop" id="seqLoop" title="반복 (L)">⟳ 반복</button>
          <span class="sep"></span>
          <label title="목표 속도">속도 <select id="seqFpsSel">
            ${[12, 15, 23.976, 24, 25, 29.97, 30, 48, 50, 60].map((f) => `<option value="${f}">${f}</option>`).join('')}
          </select> fps</label>
          <label title="모든 프레임: 하나도 빼지 않고 보여 줌(못 따라가면 느려짐)&#10;실시간: 목표 속도를 지키고 못 읽은 프레임은 건너뜀">방식 <select id="seqMode">
            <option value="all">모든 프레임</option><option value="realtime">실시간</option>
          </select></label>
          <label title="읽을 크기. 작을수록 빨리 읽고 메모리를 적게 씀">크기 <select id="seqProxy">
            <option value="screen">화면 크기</option><option value="full">원본</option><option value="half">1/2</option><option value="quarter">1/4</option>
          </select></label>
          <label title="프레임을 담아 둘 메모리 한도">메모리 <select id="seqMem">
            ${[1, 2, 4, 8].map((g) => `<option value="${g}">${g}GB</option>`).join('')}
          </select></label>
          <span class="sep"></span>
          <span id="seqLoad"></span>
          <button data-a="close" title="닫기 (Esc)">✕</button>
        </div>
      </div>`;
    document.body.appendChild(el);

    $('#seqBar').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      act(b.dataset.a);
    });
    const onSel = (id, key, conv, after) => $(id).addEventListener('change', (e) => {
      S[key] = conv(e.target.value); store.set(key, S[key]); e.target.blur(); after && after();
    });
    onSel('#seqFpsSel', 'fps', Number, restartClock);
    onSel('#seqMode', 'mode', String, restartClock);
    onSel('#seqProxy', 'proxy', String, resetCache);
    onSel('#seqMem', 'memGB', Number, () => { trim(); pump(); });
    for (const sel of el.querySelectorAll('select')) sel.addEventListener('keydown', (e) => e.stopPropagation());

    // 타임라인: 클릭·끌기로 이동
    const tl = $('#seqTimeline');
    let dragging = false;
    const seekAt = (x) => {
      const r = tl.getBoundingClientRect();
      const i = Math.round(((x - r.left) / r.width) * (S.frames.length - 1));
      seek(Math.max(0, Math.min(S.frames.length - 1, i)));
    };
    tl.addEventListener('pointerdown', (e) => { dragging = true; tl.setPointerCapture(e.pointerId); pause(); seekAt(e.clientX); });
    tl.addEventListener('pointermove', (e) => { if (dragging) seekAt(e.clientX); });
    tl.addEventListener('pointerup', () => { dragging = false; });

    // 휠: 한 프레임씩
    el.addEventListener('wheel', (e) => {
      e.preventDefault(); e.stopPropagation();
      pause(); step(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    // 화면 클릭: 재생/정지
    $('#seqCanvas').addEventListener('click', () => act('play'));
    window.addEventListener('resize', () => { if (S.open) { sizeCanvas(); drawFrame(true); drawTimeline(); } });
  }

  function syncControls() {
    $('#seqFpsSel').value = String(S.fps);
    if ($('#seqFpsSel').value !== String(S.fps)) {
      $('#seqFpsSel').insertAdjacentHTML('beforeend', `<option value="${S.fps}">${S.fps}</option>`);
      $('#seqFpsSel').value = String(S.fps);
    }
    $('#seqMode').value = S.mode;
    $('#seqProxy').value = S.proxy;
    $('#seqMem').value = String(S.memGB);
    $('#seqLoop').classList.toggle('on', S.loop);
    $('#seqPlay').textContent = S.playing ? '⏸' : '▶';
  }

  function sizeCanvas() {
    const c = $('#seqCanvas');
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(c.clientWidth * dpr);
    c.height = Math.round(c.clientHeight * dpr);
    const t = $('#seqTimeline');
    t.width = Math.round(t.clientWidth * dpr);
    t.height = Math.round(t.clientHeight * dpr);
  }

  // ---------- 그리기 ----------
  function drawFrame(force) {
    const bmp = S.cache.get(S.cur);
    $('#seqWait').classList.toggle('hidden', !!bmp);
    if (!bmp) return;
    if (!force && S.shownIdx === S.cur) return;
    const c = $('#seqCanvas');
    const g = c.getContext('2d', { alpha: false });
    const s = Math.min(c.width / bmp.width, c.height / bmp.height);
    const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
    const x = Math.round((c.width - w) / 2), y = Math.round((c.height - h) / 2);
    // 그림 크기가 바뀔 때만 바깥 여백을 지움 (매 프레임 전체를 지우지 않게)
    const box = `${x},${y},${w},${h}`;
    if (force || S.box !== box) { g.fillStyle = '#0e0f12'; g.fillRect(0, 0, c.width, c.height); S.box = box; }
    // 투명 부분이 있는 그림은 배경을 깔고 그림
    if (S.hasAlpha) { g.fillStyle = '#0e0f12'; g.fillRect(x, y, w, h); }
    g.imageSmoothingEnabled = Math.abs(s - 1) > 0.01;
    g.imageSmoothingQuality = 'low';
    g.drawImage(bmp, x, y, w, h);
    if (S.shownIdx !== S.cur) {
      S.shownIdx = S.cur;
      const now = performance.now();
      S.drawn.push(now);
      while (S.drawn.length && now - S.drawn[0] > 1000) S.drawn.shift();
    }
    updateTexts();
  }

  function drawTimeline() {
    const t = $('#seqTimeline');
    const g = t.getContext('2d');
    const n = S.frames.length;
    g.clearRect(0, 0, t.width, t.height);
    g.fillStyle = '#2a2d34';
    g.fillRect(0, t.height * 0.35, t.width, t.height * 0.3);
    const x = (i) => (n <= 1 ? 0 : (i / (n - 1)) * (t.width - 2)) + 1;
    // 읽어 둔 프레임: 초록
    g.fillStyle = '#3fb950';
    const bw = Math.max(1, t.width / n);
    for (const i of S.cache.keys()) g.fillRect(x(i) - bw / 2, t.height * 0.35, bw, t.height * 0.3);
    // 재생 위치
    g.fillStyle = '#ffffff';
    g.fillRect(x(S.cur) - 1.5, 0, 3, t.height);
  }

  function fmtNum(f) { return f.numText || String(f.num); }

  function updateTexts() {
    const f = S.frames[S.cur];
    if (!f) return;
    $('#seqName').textContent = `${f.name}   ${S.cur + 1} / ${S.frames.length}`;
    const now = performance.now();
    while (S.drawn.length && now - S.drawn[0] > 1000) S.drawn.shift();
    let real = '';
    if (S.playing && S.drawn.length <= 1) real = ' · 실제 <b class="slow">1 미만</b>fps (읽는 중)';
    if (S.playing && S.drawn.length > 1) {
      const span = (S.drawn[S.drawn.length - 1] - S.drawn[0]) / 1000;
      const fps = span > 0 ? (S.drawn.length - 1) / span : 0;
      const slow = fps < S.fps * 0.9;
      real = ` · 실제 <b class="${slow ? 'slow' : 'ok'}">${fps.toFixed(1)}</b>fps`;
    }
    $('#seqFps').innerHTML = `프레임 ${fmtNum(f)} · 목표 ${S.fps}fps${real}`;
    const done = S.cache.size;
    $('#seqLoad').textContent = `읽음 ${done}/${S.frames.length}` + (capacity() < S.frames.length ? ` (메모리 한도 ${capacity()}장)` : '');
  }

  // ---------- 읽기(캐시) ----------
  function capacity() {
    if (!S.frameBytes) return 8;
    return Math.max(4, Math.floor((S.memGB * 1024 ** 3) / S.frameBytes));
  }

  function maxW() {
    const c = $('#seqCanvas');
    const dpr = window.devicePixelRatio || 1;
    let screenW = Math.round((c.clientWidth || window.innerWidth) * dpr);
    // 세로가 더 꽉 차는 그림이면 화면 세로에 맞춘 가로로 (그릴 때 줄이는 일이 없게)
    const f = S.frames[S.cur];
    if (f && f.w && f.h && c.clientHeight) screenW = Math.min(screenW, Math.round((c.clientHeight * dpr * f.w) / f.h));
    switch (S.proxy) {
      case 'full': return 0;
      case 'half': return S.fullW ? Math.ceil(S.fullW / 2) : 0;
      case 'quarter': return S.fullW ? Math.ceil(S.fullW / 4) : 0;
      default: return screenW;
    }
  }

  // 지금 위치부터 앞쪽으로 담아 둘 프레임 순서
  function wanted() {
    const n = S.frames.length, cap = Math.min(capacity(), n);
    const out = [];
    for (let k = 0; k < cap; k++) {
      const i = S.cur + k;
      if (i < n) out.push(i);
      else if (S.loop) out.push(i % n);
      else break;
    }
    return out;
  }

  function trim() {
    const keep = new Set(wanted());
    for (const [i, bmp] of S.cache) {
      if (!keep.has(i)) { bmp.close(); S.cache.delete(i); }
    }
  }

  async function loadOne(i, gen) {
    const f = S.frames[i];
    const ex = f.path.toLowerCase().endsWith('.exr') ? S.exr : null;
    const buf = await S.api.seqFrame(f.path, ex && ex.layer, ex && ex.ch, ex ? Number(ex.exp) : 0, maxW());
    if (gen !== S.gen || !S.open) return;
    const dv = new DataView(buf);
    const w = dv.getUint32(0, true), h = dv.getUint32(4, true);
    const bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h));
    if (gen !== S.gen || !S.open) { bmp.close(); return; }
    S.frameBytes = w * h * 4;
    if (S.hasAlpha === undefined) { // 첫 장에서 투명 픽셀이 있는지 대충 확인
      const a = new Uint8Array(buf, 8);
      let t = false;
      for (let k = 3; k < a.length; k += 4 * 97) if (a[k] < 255) { t = true; break; }
      S.hasAlpha = t;
    }
    if (!S.fullW && maxW() === 0) S.fullW = w; // 원본으로 읽은 경우 원본 가로 크기를 알게 됨
    S.cache.set(i, bmp);
    trim();
  }

  // 동시에 여러 장 읽기
  function pump() {
    if (!S.open) return;
    const conc = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    const gen = S.gen;
    const next = () => wanted().find((i) => !S.cache.has(i) && !S.inflight.has(i));
    while (S.workers < conc) {
      const i = next();
      if (i === undefined) break;
      S.workers++;
      S.inflight.add(i);
      loadOne(i, gen)
        .catch((e) => { if (gen === S.gen) console.warn('프레임 읽기 실패', S.frames[i]?.name, e); })
        .finally(() => {
          S.inflight.delete(i);
          S.workers--;
          if (gen !== S.gen) return;
          if (i === S.cur) drawFrame(true);
          drawTimeline(); updateTexts();
          pump();
        });
    }
  }

  async function resetCache() {
    S.gen++;
    for (const b of S.cache.values()) b.close();
    S.cache.clear();
    S.inflight.clear();
    S.workers = 0;
    S.frameBytes = 0;
    S.shownIdx = -1;
    S.hasAlpha = undefined;
    S.box = '';
    // 1/2·1/4는 원본 가로 크기가 필요
    if ((S.proxy === 'half' || S.proxy === 'quarter') && !S.fullW) {
      const f = S.frames[S.cur];
      if (f.w) S.fullW = f.w;
    }
    drawTimeline(); updateTexts();
    pump();
  }

  // ---------- 재생 ----------
  function restartClock() {
    S.t0 = performance.now(); S.f0 = S.cur; S.lastShown = S.t0;
    S.drawn = [];
    syncControls();
  }

  function tick(now) {
    if (!S.open) return;
    S.raf = requestAnimationFrame(tick);
    if (!S.playing) return;
    const n = S.frames.length;
    const iv = 1000 / S.fps;
    if (S.mode === 'realtime') {
      // 시계 기준 위치. 못 읽은 프레임은 건너뜀(앞 그림 유지)
      let target = S.f0 + Math.floor(((now - S.t0) / 1000) * S.fps);
      if (target >= n) {
        if (S.loop) { target %= n; } else { S.cur = n - 1; pause(); drawFrame(); drawTimeline(); return; }
      }
      if (target !== S.cur) {
        S.cur = target;
        trim(); pump();
        if (S.cache.has(S.cur)) drawFrame();
        drawTimeline();
      }
    } else {
      // 모든 프레임: 다음 장을 읽어 뒀고 시간이 됐을 때만 넘어감
      if (now - S.lastShown < iv - 1) return;
      let nx = S.cur + 1;
      if (nx >= n) { if (S.loop) nx = 0; else { pause(); return; } }
      if (!S.cache.has(nx)) { updateTexts(); return; } // 기다림 → 실제 fps가 떨어짐
      S.cur = nx;
      // 밀린 시간은 버려서 한꺼번에 몰아 재생하지 않게
      S.lastShown = now - S.lastShown > iv * 2 ? now : S.lastShown + iv;
      trim(); pump();
      drawFrame(); drawTimeline();
    }
  }

  function play() {
    if (S.frames.length < 2) return;
    if (!S.loop && S.cur >= S.frames.length - 1) S.cur = 0;
    S.playing = true;
    restartClock();
    pump();
  }
  function pause() { S.playing = false; S.drawn = []; syncControls(); updateTexts(); }
  function seek(i) {
    S.cur = i; S.f0 = i; S.t0 = performance.now();
    trim(); pump(); drawFrame(true); drawTimeline(); updateTexts();
  }
  function step(d) {
    const n = S.frames.length;
    let i = S.cur + d;
    if (i < 0) i = S.loop ? n - 1 : 0;
    if (i >= n) i = S.loop ? 0 : n - 1;
    seek(i);
  }

  function act(a) {
    switch (a) {
      case 'play': S.playing ? pause() : play(); break;
      case 'prev': pause(); step(-1); break;
      case 'next': pause(); step(1); break;
      case 'first': pause(); seek(0); break;
      case 'last': pause(); seek(S.frames.length - 1); break;
      case 'loop': S.loop = !S.loop; store.set('loop', S.loop); syncControls(); trim(); pump(); drawTimeline(); break;
      case 'close': close(); break;
    }
  }

  function key(e) {
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); close(); }
    else if (k === ' ' || k === 'p' || k === 'P') { e.preventDefault(); act('play'); }
    else if (k === 'ArrowRight' || k === '.') { e.preventDefault(); act('next'); }
    else if (k === 'ArrowLeft' || k === ',') { e.preventDefault(); act('prev'); }
    else if (k === 'Home') { e.preventDefault(); act('first'); }
    else if (k === 'End') { e.preventDefault(); act('last'); }
    else if (k === 'l' || k === 'L') act('loop');
    else if (k === 'F11' || k === 'f' || k === 'F') {
      e.preventDefault();
      document.fullscreenElement ? document.exitFullscreen() : $('#seq').requestFullscreen().catch(() => {});
    }
  }

  // ---------- 열기/닫기 ----------
  function open(frames, startIdx, opts) {
    build();
    S.api = opts.api;
    S.frames = frames;
    S.exr = opts.exr || null;
    S.cur = Math.max(0, Math.min(frames.length - 1, startIdx));
    S.fullW = frames[S.cur]?.w || 0;
    S.open = true;
    S.playing = false;
    $('#seq').classList.remove('hidden');
    sizeCanvas();
    syncControls();
    resetCache();
    cancelAnimationFrame(S.raf);
    S.raf = requestAnimationFrame(tick);
    // 첫 프레임이 오면 바로 재생
    const start = () => { if (!S.open) return; if (S.cache.has(S.cur)) play(); else setTimeout(start, 50); };
    start();
  }

  function close() {
    if (!S.open) return;
    S.open = false;
    S.playing = false;
    cancelAnimationFrame(S.raf);
    S.gen++;
    for (const b of S.cache.values()) b.close(); // 메모리 바로 비우기
    S.cache.clear();
    S.inflight.clear();
    S.workers = 0;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    $('#seq').classList.add('hidden');
    S.onClose && S.onClose(S.frames[S.cur]);
  }

  window.SeqPlayer = {
    open(frames, startIdx, opts) { S.onClose = opts.onClose; open(frames, startIdx, opts); },
    isOpen: () => S.open,
    key,
    close,
  };
})();
