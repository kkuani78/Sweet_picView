/* Sweet picView — 워터마크 (처음 쓸 때만 불러옴)
 * 글자(Pretendard)·로고를 "도장" 그림 하나로 만들고,
 * - 파일 저장: 도장 PNG를 Rust(watermark.rs)로 넘겨 합침 (원본은 그대로, 사본 저장)
 * - PPT·인쇄·미리보기: 여기서 캔버스에 직접 그림
 * 자리 계산(layout)은 watermark.rs의 layout과 같은 식이어야 한다.
 */
'use strict';
(() => {
  const POS = [
    { v: 'tl', label: '왼쪽 위', size: 22 },
    { v: 'center', label: '가운데', size: 45 },
    { v: 'diag', label: '대각선 가운데', size: 65 },
    { v: 'tile', label: '바둑판 반복', size: 16 },
    { v: 'bottom', label: '아래 가운데', size: 30 },
  ];
  const DEF = { useText: true, text: '© Studio Sweet', useLogo: false, logoPath: '', position: 'bottom', sizes: {}, opacity: 50, margin: 3, color: '#ffffff', shadow: true, bold: true };

  function opts() { return Object.assign({}, DEF, store.get('wmOpt', {})); }
  function save(o) { store.set('wmOpt', o); }
  function sizeOf(o) { return o.sizes[o.position] ?? POS.find((p) => p.v === o.position).size; }

  // ---------- 글꼴·로고 ----------
  let fontReady = null;
  function loadFont() {
    if (!fontReady) {
      const faces = [
        new FontFace('Pretendard', 'url(fonts/Pretendard-Regular.woff2)', { weight: '400' }),
        new FontFace('Pretendard', 'url(fonts/Pretendard-Bold.woff2)', { weight: '700' }),
      ];
      fontReady = Promise.all(faces.map((f) => f.load().then((ff) => document.fonts.add(ff)).catch(() => {})));
    }
    return fontReady;
  }

  const logoCache = new Map();
  async function loadLogo(path) {
    if (!path) return null;
    if (logoCache.has(path)) return logoCache.get(path);
    const p = (async () => {
      const bytes = await api.readFile(path);
      const ext = path.split('.').pop().toLowerCase();
      const type = ext === 'png' ? 'image/png' : ext === 'svg' ? 'image/svg+xml' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      const img = new Image();
      await new Promise((r, j) => { img.onload = r; img.onerror = () => j(new Error('로고 그림을 읽을 수 없습니다')); img.src = url; });
      return img;
    })();
    logoCache.set(path, p);
    p.catch(() => logoCache.delete(path));
    return p;
  }

  // ---------- 도장 만들기: [로고] [글자] 가로로 ----------
  async function buildStamp(o) {
    await loadFont();
    const H = 220; // 기준 높이(px). 크게 만들어 두고 저장할 때 줄여서 선명하게
    const logo = o.useLogo && o.logoPath ? await loadLogo(o.logoPath).catch(() => null) : null;
    const text = o.useText ? (o.text || '').trim() : '';
    if (!logo && !text) return null;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = `${o.bold ? 700 : 400} ${Math.round(H * 0.62)}px Pretendard, "Malgun Gothic", sans-serif`;
    g.font = font;
    const tw = text ? Math.ceil(g.measureText(text).width) : 0;
    const lh = logo ? H : 0;
    const lw = logo ? Math.round((logo.naturalWidth / logo.naturalHeight) * lh) : 0;
    const gap = logo && text ? Math.round(H * 0.25) : 0;
    const pad = Math.round(H * 0.12); // 그림자 여유
    c.width = lw + gap + tw + pad * 2;
    c.height = H + pad * 2;
    const g2 = c.getContext('2d');
    if (o.shadow) { g2.shadowColor = 'rgba(0,0,0,0.55)'; g2.shadowBlur = H * 0.06; g2.shadowOffsetX = H * 0.02; g2.shadowOffsetY = H * 0.03; }
    if (logo) g2.drawImage(logo, pad, pad, lw, lh);
    if (text) {
      g2.font = font;
      g2.fillStyle = o.color;
      g2.textBaseline = 'middle';
      g2.fillText(text, pad + lw + gap, pad + H / 2 + H * 0.02);
    }
    return c;
  }

  // ---------- 자리 계산 (watermark.rs layout과 같음) ----------
  function layout(w, h, pos, size, margin, stampW, stampH) {
    const base = pos === 'diag' ? Math.hypot(w, h) : w;
    const sw = Math.max(1, (size / 100) * base);
    const sh = Math.max(1, (sw * stampH) / stampW);
    const m = (margin / 100) * Math.min(w, h);
    switch (pos) {
      case 'tl': return { angle: 0, sw, sh, centers: [[m + sw / 2, m + sh / 2]] };
      case 'bottom': return { angle: 0, sw, sh, centers: [[w / 2, h - m - sh / 2]] };
      case 'diag': return { angle: -Math.atan2(h, w), sw, sh, centers: [[w / 2, h / 2]] };
      case 'tile': {
        const a = -Math.PI / 6, sx = sw * 1.35, sy = sh * 2.6;
        const r = Math.hypot(w, h) / 2 + sw;
        const c = Math.cos(a), s = Math.sin(a), cx = w / 2, cy = h / 2, pad = Math.max(sw, sh);
        const centers = [];
        const rows = Math.ceil(r / sy), cols = Math.ceil(r / sx) + 1;
        for (let j = -rows; j <= rows; j++) {
          const off = ((j % 2) + 2) % 2 === 1 ? sx / 2 : 0;
          for (let i = -cols; i <= cols; i++) {
            const u = i * sx + off, v = j * sy;
            const x = cx + c * u - s * v, y = cy + s * u + c * v;
            if (x > -pad && x < w + pad && y > -pad && y < h + pad) centers.push([x, y]);
          }
        }
        return { angle: a, sw, sh, centers };
      }
      default: return { angle: 0, sw, sh, centers: [[w / 2, h / 2]] };
    }
  }

  function draw(ctx, w, h, o, stamp) {
    if (!stamp) return;
    const L = layout(w, h, o.position, sizeOf(o), o.margin, stamp.width, stamp.height);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = Math.max(0, Math.min(1, o.opacity / 100));
    ctx.imageSmoothingQuality = 'high';
    for (const [cx, cy] of L.centers) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(L.angle);
      ctx.drawImage(stamp, -L.sw / 2, -L.sh / 2, L.sw, L.sh);
      ctx.restore();
    }
    ctx.restore();
  }

  // PPT·인쇄용: 저장된 설정으로 도장을 한 번 만들어 둠
  let exportStamp = null;
  async function prepareExport() {
    const o = opts();
    exportStamp = { o, stamp: await buildStamp(o) };
    if (!exportStamp.stamp) throw new Error('워터마크 내용이 없습니다. [💧 워터마크]에서 글자나 로고를 정하세요.');
  }
  function drawExport(ctx, w, h) { if (exportStamp) draw(ctx, w, h, exportStamp.o, exportStamp.stamp); }

  // ---------- 대화상자 ----------
  function open() {
    if (!state.view.length) { toast('먼저 이미지가 있는 폴더를 여세요.', { error: true }); return; }
    const { items, note } = toolTargets();
    tool.items = items;
    const o = opts();
    const out = store.get('wmOut', {});
    openTool('watermark', '💧 워터마크 넣기', '워터마크 넣어 저장', `
      <div class="target">대상: <b>${items.length.toLocaleString()}장</b>${note} · 원본은 그대로 두고 사본으로 저장합니다</div>
      <div class="wm-wrap">
        <div class="wm-left">
          <div class="trow"><span class="tl">글자</span>
            <label class="chk"><input type="checkbox" id="wmUseText" ${o.useText ? 'checked' : ''}></label>
            <input class="tin wide" id="wmText" value="${esc(o.text)}" placeholder="예: © Studio Sweet · 대외비">
          </div>
          <div class="trow"><span class="tl"></span>
            색 <input type="color" id="wmColor" value="${esc(o.color)}">
            <label class="chk"><input type="checkbox" id="wmBold" ${o.bold ? 'checked' : ''}> 굵게</label>
            <label class="chk"><input type="checkbox" id="wmShadow" ${o.shadow ? 'checked' : ''}> 그림자</label>
            <span class="pnote">글꼴: Pretendard</span>
          </div>
          <div class="trow"><span class="tl">로고</span>
            <label class="chk"><input type="checkbox" id="wmUseLogo" ${o.useLogo ? 'checked' : ''}></label>
            <button class="btn" id="wmPickLogo">그림 고르기…</button>
            <span class="pnote" id="wmLogoName">${esc(o.logoPath ? o.logoPath.split(/[\\/]/).pop() : '투명 배경 PNG 추천')}</span>
          </div>
          <div class="trow"><span class="tl">위치</span>
            ${POS.map((p) => `<label class="radio"><input type="radio" name="wmPos" value="${p.v}" ${o.position === p.v ? 'checked' : ''}> ${p.label}</label>`).join('')}
          </div>
          <div class="trow"><span class="tl">크기</span><input type="range" id="wmSize" min="3" max="100" value="${sizeOf(o)}"> <b id="wmSizeV"></b></div>
          <div class="trow"><span class="tl">투명도</span><input type="range" id="wmOp" min="5" max="100" value="${o.opacity}"> <b id="wmOpV"></b></div>
          <div class="trow" id="wmMarginRow"><span class="tl">여백</span><input type="range" id="wmMargin" min="0" max="15" step="0.5" value="${o.margin}"> <b id="wmMarginV"></b></div>
          <div class="trow"><span class="tl">저장 형식</span>
            <select id="wmFmt" class="sel"><option value="same">원본 형식 유지</option><option value="jpg">JPG</option><option value="png">PNG</option></select>
            <span>JPG 품질 <input type="range" id="wmQ" min="50" max="100" value="${out.quality || 92}"> <b id="wmQv">${out.quality || 92}</b></span>
          </div>
          <div class="trow"><span class="tl">저장 위치</span>
            <label class="radio"><input type="radio" name="wmOut" value="subfolder" ${out.output !== 'folder' ? 'checked' : ''}> 하위 폴더</label>
            <input class="tin" id="wmSub" value="${esc(out.subfolder || 'watermark')}">
            <label class="radio"><input type="radio" name="wmOut" value="folder" ${out.output === 'folder' ? 'checked' : ''}> 다른 폴더</label>
            <button class="btn" id="wmPickFolder">선택…</button><span id="wmFolder" class="pnote">${esc(out.folder || '')}</span>
          </div>
          <div class="trow"><span class="tl">파일 이름 뒤에</span><input class="tin wide" id="wmSuffix" value="${esc(out.suffix ?? '')}" placeholder="예: _wm (비워도 됨)"></div>
          <div class="pnote">· 같은 이름이 있으면 "이름 (2)"로 저장합니다. · 사진 정보(EXIF)는 새 파일에 저장되지 않습니다. · PPT·인쇄에서도 [워터마크 넣기]로 같은 설정을 씁니다.</div>
        </div>
        <div class="wm-right"><canvas id="wmPreview"></canvas><div class="pnote" id="wmPrevName"></div></div>
      </div>
    `);
    tool.wmFolder = out.folder || '';
    $('#wmFmt').value = out.format || 'same';
    $('#wmPickLogo').onclick = async () => {
      const f = await api.pickOpenFile('그림', ['png', 'jpg', 'jpeg', 'webp', 'svg']);
      if (f) { o.logoPath = f; $('#wmUseLogo').checked = true; $('#wmLogoName').textContent = f.split(/[\\/]/).pop(); sync(); }
    };
    $('#wmPickFolder').onclick = async () => {
      const f = await api.pickFolderFor(tool.wmFolder || state.folder);
      if (f) { tool.wmFolder = f; $('#wmFolder').textContent = f; document.querySelector('input[name=wmOut][value=folder]').checked = true; sync(); }
    };
    let lastPos = o.position;
    const sync = () => {
      o.useText = $('#wmUseText').checked; o.text = $('#wmText').value;
      o.useLogo = $('#wmUseLogo').checked; o.color = $('#wmColor').value;
      o.bold = $('#wmBold').checked; o.shadow = $('#wmShadow').checked;
      o.position = document.querySelector('input[name=wmPos]:checked').value;
      if (o.position !== lastPos) { $('#wmSize').value = sizeOf(o); lastPos = o.position; }
      o.sizes = { ...o.sizes, [o.position]: +$('#wmSize').value };
      o.opacity = +$('#wmOp').value; o.margin = +$('#wmMargin').value;
      $('#wmSizeV').textContent = sizeOf(o) + '%';
      $('#wmOpV').textContent = o.opacity + '%';
      $('#wmMarginV').textContent = o.margin + '%';
      $('#wmQv').textContent = $('#wmQ').value;
      $('#wmMarginRow').style.display = ['tl', 'bottom'].includes(o.position) ? '' : 'none';
      save(o);
      store.set('wmOut', readOut());
      preview(o);
    };
    $('#toolBody').querySelectorAll('input,select').forEach((el) => { el.addEventListener('input', sync); el.addEventListener('change', sync); });
    sync();
  }

  function readOut() {
    return {
      format: $('#wmFmt').value,
      quality: +$('#wmQ').value,
      output: document.querySelector('input[name=wmOut]:checked').value,
      subfolder: $('#wmSub').value.trim() || 'watermark',
      folder: tool.wmFolder || null,
      suffix: $('#wmSuffix').value,
    };
  }

  // 미리보기: 첫 번째 대상 이미지(화면용 크기)에 그림
  let prevImg = null, prevPath = '', prevToken = 0;
  async function preview(o) {
    const t = ++prevToken;
    const it = tool.items[0];
    const cv = $('#wmPreview');
    if (!cv || !it) return;
    if (prevPath !== it.path) {
      prevPath = it.path;
      prevImg = await loadImage(it.url).catch(() => null);
      $('#wmPrevName').textContent = it.name;
    }
    const stamp = await buildStamp(o);
    if (t !== prevToken || !prevImg) return;
    const maxW = 420, maxH = 300;
    const s = Math.min(maxW / prevImg.naturalWidth, maxH / prevImg.naturalHeight, 1);
    cv.width = Math.round(prevImg.naturalWidth * s); cv.height = Math.round(prevImg.naturalHeight * s);
    const g = cv.getContext('2d');
    g.drawImage(prevImg, 0, 0, cv.width, cv.height);
    draw(g, cv.width, cv.height, o, stamp);
  }

  async function run() {
    if (tool.busy) return;
    const o = opts();
    const out = readOut();
    if (out.output === 'folder' && !tool.wmFolder) { toolMsg('저장할 폴더를 선택하세요.', true); return; }
    const stamp = await buildStamp(o);
    if (!stamp) { toolMsg('글자나 로고 중 하나는 넣어야 합니다.', true); return; }
    const paths = tool.items.map((x) => x.path);
    setToolBusy(true);
    $('#toolProgress').classList.remove('hidden');
    const setP = (d, t) => { $('#toolBar').style.width = (d / t * 100) + '%'; $('#toolText').textContent = `${d} / ${t}`; };
    setP(0, paths.length);
    const un = await api.onWatermarkProgress(setP);
    let res = [];
    try {
      res = await api.watermarkImages(paths, {
        stamp: stamp.toDataURL('image/png'),
        position: o.position, size: sizeOf(o), opacity: o.opacity / 100, margin: o.margin,
        format: out.format, quality: out.quality, output: out.output, subfolder: out.subfolder, folder: out.folder, suffix: out.suffix,
      });
    } catch (err) { toolMsg('오류: ' + err, true); }
    finally { try { un(); } catch { /* 무시 */ } }
    setToolBusy(false);
    const ok = res.filter((r) => r.out), bad = res.filter((r) => !r.out);
    if (!res.length) return;
    closeTool();
    const outDir = ok.length ? ok[0].out.slice(0, ok[0].out.length - baseName(ok[0].out).length).replace(/[\\/]$/, '') : null;
    let msg = `워터마크 완료: <b>${ok.length}장</b>`;
    if (bad.length) msg += `<br><span style="color:#ff7b72">실패 ${bad.length}장</span><br><span style="font-size:12px;color:#a3a9b5">${bad.slice(0, 3).map((b) => esc(baseName(b.path) + ': ' + b.error)).join('<br>')}</span>`;
    toast(msg, { ms: 14000, error: !ok.length, actions: outDir ? [{ label: '결과 폴더 열기', run: () => openFolder(outDir) }] : [] });
    if (out.output === 'subfolder') refreshTreeNode(state.folder);
  }

  window.SpvWatermark = { open, run, prepareExport, drawExport, layout };
})();
