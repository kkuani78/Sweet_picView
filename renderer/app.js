/* Sweet picView - 화면 로직 */
'use strict';

const $ = (s) => document.querySelector(s);
/* global api, PptxGenJS */ // PptxGenJS는 loadPptLib()로 필요할 때 불러옴 // api: preload.js에서 제공
const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

// ---------------- 상태 ----------------
const state = {
  folder: null,        // 현재 폴더 경로
  all: [],             // 폴더의 전체 이미지
  view: [],            // 검색/정렬 후 화면에 보이는 목록
  selected: new Set(), // 선택된 경로
  focus: -1,           // 포커스 위치 (view 인덱스)
  anchor: -1,          // Shift 범위 선택 기준
  sortBy: 'name',
  sortAsc: true,
  query: '',
  recursive: false,
  rotation: new Map(), // 경로 → 회전 각도 (0/90/180/270)
  loadToken: 0
};

// 1.12: 두 번째부터의 뷰어 창(pop2, pop3 …)은 폴더 칸 없이 뷰어만
const POP = (() => { try { return String(api.winLabel()).startsWith('pop'); } catch { return false; } })();

const store = {
  get(k, d) { try { const v = localStorage.getItem('pv.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pv.' + k, JSON.stringify(v)); } catch {} }
};

const imgUrl = (p) => api.imgUrl(p);
const HEIC_EXT = ['heic', 'heif'];
const extOf = (n) => { const i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i + 1).toLowerCase(); };
const fmtSize = (b) => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB';
const fmtDate = (ms) => { if (!ms) return ''; const d = new Date(ms); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const baseName = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;

// ---------------- 알림 ----------------
function toast(msg, opts = {}) {
  const el = document.createElement('div');
  el.className = 'toast' + (opts.error ? ' err' : '');
  el.innerHTML = `<div>${msg}</div>`;
  if (opts.actions) {
    const box = document.createElement('div');
    box.className = 't-actions';
    for (const a of opts.actions) {
      const b = document.createElement('button');
      b.className = 'btn'; b.textContent = a.label;
      b.onclick = () => { a.run(); el.remove(); };
      box.appendChild(b);
    }
    el.appendChild(box);
  }
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), opts.ms || 6000);
}

// ---------------- 폴더 트리 ----------------
let treeReady = null; // 드라이브 목록을 다 그리면 끝나는 약속
function buildTree() { treeReady = buildTreeInner(); return treeReady; }
async function buildTreeInner() {
  const tree = $('#tree');
  tree.innerHTML = '';
  const favBox = document.createElement('div');
  favBox.id = 'favs';
  tree.appendChild(favBox);
  renderFavs();
  const sep0 = document.createElement('div'); sep0.className = 'tree-sep'; tree.appendChild(sep0);
  const roots = await api.getRoots();
  let sepAdded = false;
  for (const r of roots) {
    if (r.kind !== 'special' && !sepAdded) { const s = document.createElement('div'); s.className = 'tree-sep'; tree.appendChild(s); sepAdded = true; }
    tree.appendChild(makeNode(r.kind === 'network' ? r.label + ' (네트워크)' : r.label, r.path, 0, r.kind === 'drive' ? '💽' : r.kind === 'network' ? '🌐' : '📂'));
  }
}

function makeNode(label, p, depth, icon = '📁') {
  const wrap = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'node';
  row.dataset.path = p;
  row.style.paddingLeft = (6 + depth * 14) + 'px';
  row.innerHTML = `<span class="twisty">▶</span><span class="ico">${icon}</span><span class="lbl"></span>`;
  row.querySelector('.lbl').textContent = label;
  row.title = p;
  const kids = document.createElement('div');
  kids.className = 'hidden';
  let loaded = false;
  const tw = row.querySelector('.twisty');
  let loading = null;
  async function toggle(forceOpen) {
    const open = forceOpen === true ? true : kids.classList.contains('hidden');
    if (open && !loaded) {
      loading = loading || (async () => {
        const res = await api.listDir(p, { dirsOnly: true });
        if (!res.dirs.length) tw.classList.add('none');
        for (const d of res.dirs) kids.appendChild(makeNode(d.name, d.path, depth + 1));
        loaded = true;
      })();
      await loading;
    }
    kids.classList.toggle('hidden', !open);
    tw.textContent = open ? '▼' : '▶';
  }
  row._open = () => toggle(true);
  // 하위 폴더 다시 읽기 (새로 만든 폴더 반영). 펼쳐져 있던 하위 폴더는 다시 펼침
  row._reload = async () => {
    if (!loaded && !loading) return;
    await loading;
    const res = await api.listDir(p, { dirsOnly: true });
    if (res.error) return;
    const openKids = new Set([...kids.querySelectorAll('.node')].filter((n) => n.nextElementSibling && !n.nextElementSibling.classList.contains('hidden')).map((n) => normPath(n.dataset.path)));
    kids.innerHTML = '';
    tw.classList.toggle('none', !res.dirs.length);
    for (const d of res.dirs) kids.appendChild(makeNode(d.name, d.path, depth + 1));
    for (const n of kids.querySelectorAll(':scope > div > .node')) if (openKids.has(normPath(n.dataset.path))) n._open();
    markTreeActive();
  };
  tw.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  row.addEventListener('click', () => { openFolder(p, null, { fromTree: true }); if (loaded) row._reload(); else toggle(true); kids.classList.remove('hidden'); tw.textContent = '▼'; });
  row.addEventListener('dblclick', (e) => { e.stopPropagation(); });
  wrap.appendChild(row);
  wrap.appendChild(kids);
  return wrap;
}

// ---------------- 폴더 즐겨찾기 ----------------
const favs = { list: store.get('favorites', []) }; // [{ path, name }]
const normPath = (p) => (p || '').replace(/[\\/]+$/, '').toLowerCase();
const isFav = (p) => !!p && favs.list.some((f) => normPath(f.path) === normPath(p));

function saveFavs() {
  store.set('favorites', favs.list);
  renderFavs();
  updateStar();
}
function addFav(p) {
  if (!p || isFav(p)) return;
  favs.list.push({ path: p, name: baseName(p) });
  saveFavs();
  toast(`★ 즐겨찾기에 추가했어요: <b>${esc(baseName(p))}</b>`, { ms: 2500 });
}
function removeFav(p) {
  favs.list = favs.list.filter((f) => normPath(f.path) !== normPath(p));
  saveFavs();
  toast(`즐겨찾기에서 뺐어요: <b>${esc(baseName(p))}</b>`, { ms: 2500 });
}
function toggleFav(p = state.folder) {
  if (!p) { toast('먼저 폴더를 여세요.', { error: true }); return; }
  isFav(p) ? removeFav(p) : addFav(p);
}
function moveFav(p, d) {
  const i = favs.list.findIndex((f) => normPath(f.path) === normPath(p));
  const j = i + d;
  if (i < 0 || j < 0 || j >= favs.list.length) return;
  [favs.list[i], favs.list[j]] = [favs.list[j], favs.list[i]];
  saveFavs();
}
function renderFavs() {
  const box = $('#favs');
  if (!box) return;
  box.innerHTML = '<div class="tree-head">★ 즐겨찾기</div>';
  if (!favs.list.length) {
    box.insertAdjacentHTML('beforeend', '<div class="fav-empty">폴더를 열고 ☆ 버튼이나 Ctrl+D</div>');
    return;
  }
  for (const f of favs.list) {
    const n = makeNode(f.name, f.path, 0, '★');
    n.firstChild.classList.add('fav');
    n.firstChild.dataset.fav = '1';
    box.appendChild(n);
  }
  markTreeActive();
}
function updateStar() {
  const b = $('#btnFav');
  const on = isFav(state.folder);
  b.textContent = on ? '★' : '☆';
  b.classList.toggle('on', on);
  b.title = on ? '즐겨찾기에서 빼기 (Ctrl+D)' : '이 폴더를 즐겨찾기에 추가 (Ctrl+D)';
}

// 폴더 트리 오른쪽 클릭
$('#tree').addEventListener('contextmenu', (e) => {
  const node = e.target.closest('.node');
  if (!node) return;
  e.preventDefault();
  const p = node.dataset.path;
  const items = [
    ['열기', '', () => openFolder(p)],
    ['탐색기에서 열기', '', () => api.openPath(p)],
    null,
    [isFav(p) ? '★ 즐겨찾기에서 빼기' : '☆ 즐겨찾기에 추가', '', () => toggleFav(p)]
  ];
  if (node.dataset.fav && favs.list.length > 1) {
    items.push(['위로', '', () => moveFav(p, -1)]);
    items.push(['아래로', '', () => moveFav(p, 1)]);
  }
  renderMenu(e.clientX, e.clientY, items);
});

// 폴더 트리에서 이 폴더(즐겨찾기 포함)의 하위 폴더를 다시 읽는다
function refreshTreeNode(path) {
  const target = normPath(path || state.folder || '');
  if (!target) return;
  for (const n of document.querySelectorAll('#tree .node')) {
    if (normPath(n.dataset.path) === target && n._reload) n._reload().catch(() => {});
  }
}

// 지금 연 폴더까지 왼쪽 트리를 펼친다 (즐겨찾기 말고 드라이브·특수 폴더 쪽)
// 위 폴더들만 차례로 읽고(폴더 이름만), 다른 폴더를 열면 하던 걸 멈춘다.
let revealToken = 0;
async function revealInTree(p) {
  const token = ++revealToken;
  if (treeReady) await treeReady;
  if (token !== revealToken) return;
  const target = normPath(p);
  const under = (a) => target === a || target.startsWith(a + '/') || target.startsWith(a + '\\');
  const top = [...document.querySelectorAll('#tree > div > .node')]
    .filter((n) => under(normPath(n.dataset.path)))
    .sort((a, b) => b.dataset.path.length - a.dataset.path.length)[0];
  let node = top;
  while (node && token === revealToken) {
    const np = normPath(node.dataset.path);
    if (np === target) {
      markTreeActive();
      const t = $('#tree').getBoundingClientRect(), r = node.getBoundingClientRect();
      if (r.top < t.top || r.bottom > t.bottom) node.scrollIntoView({ block: 'center' });
      return;
    }
    await node._open();
    if (token !== revealToken) return;
    const kids = node.nextElementSibling;
    node = [...kids.children].map((w) => w.firstChild).find((c) => under(normPath(c.dataset.path)));
  }
}

function markTreeActive() {
  document.querySelectorAll('.node.active').forEach((n) => n.classList.remove('active'));
  if (!state.folder) return;
  const cur = normPath(state.folder);
  document.querySelectorAll('.node').forEach((n) => { if (normPath(n.dataset.path) === cur) n.classList.add('active'); });
}

// ---------------- 폴더 열기 ----------------
async function openFolder(p, focusPath, opts = {}) {
  if (!p) return;
  const token = ++state.loadToken;
  $('#pathBar').value = p;
  let images;
  if (state.recursive) {
    $('#stCount').textContent = '하위 폴더 검색 중…';
    images = await api.listRecursive(p);
  } else {
    const res = await api.listDir(p, { imagesOnly: true });
    if (res.error) { toast('폴더를 열 수 없습니다: ' + esc(res.error), { error: true }); return; }
    images = res.images;
  }
  if (token !== state.loadToken) return;
  state.folder = p;
  state.all = images.map((it) => ({ ...it, ext: extOf(it.name), url: imgUrl(it.path) + '?v=' + Math.round(it.mtime || 0) }));
  state.selected.clear();
  state.focus = -1; state.anchor = -1;
  store.set('lastFolder', p);
  thumbQueue.length = 0;
  applyView();
  markTreeActive();
  if (!opts.fromTree) revealInTree(p);
  updateStar();
  if (focusPath) {
    const i = state.view.findIndex((x) => x.path === focusPath);
    if (i >= 0) { setFocus(i); selectOnly(i); }
  }
  if (!focusPath) $('#gridWrap').scrollTop = 0;
  if (!opts.keepViewer) $('#gridWrap').focus();
}

function applyView() {
  const q = state.query.trim().toLowerCase();
  let v = q ? state.all.filter((x) => x.name.toLowerCase().includes(q)) : state.all.slice();
  state.view = sortItems(v);
  renderGrid();
}
function sortItems(v) {
  const dir = state.sortAsc ? 1 : -1;
  const by = state.sortBy;
  v.sort((a, b) => {
    let r = 0;
    if (by === 'mtime') r = a.mtime - b.mtime;
    else if (by === 'size') r = a.size - b.size;
    else if (by === 'type') r = collator.compare(a.ext, b.ext);
    if (r === 0) r = collator.compare((a.rel || '') + '/' + a.name, (b.rel || '') + '/' + b.name);
    return r * dir;
  });
  return v;
}

// ---------------- 썸네일 ----------------
const thumbCache = new Map(); // path → {url, w, h}
const thumbQueue = [];
let thumbActive = 0;
const THUMB_MAX = 360;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 읽을 수 없음'));
    img.src = url;
  });
}

async function makeThumb(item) {
  if (thumbCache.has(item.path)) return thumbCache.get(item.path);
  // 1) 프로그램이 만든 빠른 썸네일 (디스크 캐시 포함)
  try {
    const r = await fetch(api.thumbUrl(item.path) + '?v=' + Math.round(item.mtime || 0));
    if (r.ok) {
      const w = +r.headers.get('X-W') || 0, h = +r.headers.get('X-H') || 0;
      const blob = await r.blob();
      const t = { url: URL.createObjectURL(blob), w: w || item.w || 0, h: h || item.h || 0 };
      thumbCache.set(item.path, t);
      return t;
    }
  } catch {}
  // 2) 안 되면 화면에서 직접 만들기 (SVG 등)
  const img = await loadImage(item.url);
  let w = img.naturalWidth || 300, h = img.naturalHeight || 300;
  const s = Math.min(1, THUMB_MAX / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.85));
  const t = { url: URL.createObjectURL(blob), w, h };
  thumbCache.set(item.path, t);
  return t;
}

function pumpThumbs() {
  while (thumbActive < 8 && thumbQueue.length) {
    const tile = thumbQueue.pop(); // 최근에 보인 것부터
    if (!tile.isConnected) continue;
    const item = state.view[+tile.dataset.i];
    if (!item || item.path !== tile.dataset.path) continue;
    thumbActive++;
    makeThumb(item).then((t) => {
      if (t.w) { item.w = t.w; item.h = t.h; }
      fillTile(tile, item, t);
      if (state.focus >= 0 && state.view[state.focus] === item) updatePreview();
    }).catch(() => {
      item.broken = true;
      const th = tile.querySelector('.thumb');
      th.innerHTML = `<span class="ph">${HEIC_EXT.includes(item.ext) ? 'HEIF 확장 필요' : '미리보기 불가'}</span>`;
    }).finally(() => { thumbActive--; pumpThumbs(); });
  }
}

const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) {
      observer.unobserve(e.target);
      const item = state.view[+e.target.dataset.i];
      if (item && thumbCache.has(item.path)) fillTile(e.target, item, thumbCache.get(item.path));
      else thumbQueue.push(e.target);
    }
  }
  pumpThumbs();
}, { root: document.getElementById('gridWrap'), rootMargin: '400px' });

function fillTile(tile, item, t) {
  const th = tile.querySelector('.thumb');
  th.innerHTML = '';
  const img = document.createElement('img');
  img.src = t.url; img.draggable = false;
  const r = state.rotation.get(item.path) || 0;
  if (r) img.style.transform = `rotate(${r}deg)`;
  th.appendChild(img);
  tile.querySelector('.meta').textContent = t.w ? `${t.w}×${t.h} · ${fmtSize(item.size)}` : fmtSize(item.size);
}


// 회전이 적용된 작은 미리보기 이미지 (CSS 회전 시 잘리는 문제 방지)
const rotThumbCache = new Map();
async function displayUrl(item) {
  const r = state.rotation.get(item.path) || 0;
  const t = thumbCache.get(item.path) || await makeThumb(item);
  if (!r) return t.url;
  const key = item.path + '|' + r;
  if (rotThumbCache.has(key)) return rotThumbCache.get(key);
  const img = await loadImage(t.url);
  const c = document.createElement('canvas');
  c.width = r % 180 ? img.naturalHeight : img.naturalWidth;
  c.height = r % 180 ? img.naturalWidth : img.naturalHeight;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2); ctx.rotate(r * Math.PI / 180);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  const url = c.toDataURL('image/png');
  rotThumbCache.set(key, url);
  return url;
}

// ---------------- 그리드 ----------------
function renderGrid() {
  const grid = $('#grid');
  observer.disconnect();
  grid.innerHTML = '';
  const frag = document.createDocumentFragment();
  state.view.forEach((item, i) => {
    const tile = document.createElement('div');
    tile.className = 'tile' + (state.selected.has(item.path) ? ' sel' : '');
    tile.dataset.i = i;
    tile.dataset.path = item.path;
    tile.title = item.path;
    tile.innerHTML = `<div class="thumb"><span class="ph">…</span></div><div class="check">✓</div>${item.ext ? `<span class="badge">${esc(item.ext.toUpperCase())}</span>` : ''}<div class="name"></div><div class="meta"></div>`;
    tile.querySelector('.name').textContent = item.rel ? item.rel + ' / ' + item.name : item.name;
    tile.querySelector('.meta').textContent = fmtSize(item.size);
    frag.appendChild(tile);
  });
  grid.appendChild(frag);
  grid.querySelectorAll('.tile').forEach((t) => observer.observe(t));
  $('#empty').classList.toggle('hidden', state.view.length > 0);
  if (state.folder && !state.view.length) {
    $('#empty').querySelector('div:nth-child(2)').innerHTML = state.query ? '검색 결과가 없습니다.' : '이 폴더에는 이미지가 없습니다.';
  }
  updateStatus();
}

function tileAt(i) { return $('#grid').children[i]; }

function refreshSelClasses() {
  const tiles = $('#grid').children;
  for (let i = 0; i < tiles.length; i++) {
    const item = state.view[i];
    tiles[i].classList.toggle('sel', state.selected.has(item.path));
  }
  updateStatus();
}

function setFocus(i, scroll = true) {
  if (state.focus >= 0 && tileAt(state.focus)) tileAt(state.focus).classList.remove('focus');
  state.focus = i;
  const t = tileAt(i);
  if (t) { t.classList.add('focus'); if (scroll) t.scrollIntoView({ block: 'nearest' }); }
  updatePreview();
}

function selectOnly(i) { state.selected.clear(); if (i >= 0) state.selected.add(state.view[i].path); state.anchor = i; refreshSelClasses(); }
function toggleSel(i) { const p = state.view[i].path; state.selected.has(p) ? state.selected.delete(p) : state.selected.add(p); state.anchor = i; refreshSelClasses(); }
function selectRange(a, b, additive) {
  if (!additive) state.selected.clear();
  const [s, e] = a < b ? [a, b] : [b, a];
  for (let k = s; k <= e; k++) state.selected.add(state.view[k].path);
  refreshSelClasses();
}
function selectAll() { state.view.forEach((x) => state.selected.add(x.path)); refreshSelClasses(); }
function selectNone() { state.selected.clear(); refreshSelClasses(); }
function selectInvert() { state.view.forEach((x) => state.selected.has(x.path) ? state.selected.delete(x.path) : state.selected.add(x.path)); refreshSelClasses(); }

function selectedItems() { return state.view.filter((x) => state.selected.has(x.path)); }

function updateStatus() {
  const n = state.view.length;
  $('#stCount').textContent = state.folder ? `이미지 ${n.toLocaleString()}개` + (n !== state.all.length ? ` (전체 ${state.all.length.toLocaleString()}개 중)` : '') : '';
  const sel = selectedItems();
  const total = sel.reduce((s, x) => s + (x.size || 0), 0);
  $('#stSel').textContent = sel.length ? `${sel.length.toLocaleString()}개 선택 · ${fmtSize(total)}` : '';
  $('#selInfo').innerHTML = sel.length ? `<b>${sel.length.toLocaleString()}</b>개 선택됨` : '선택 없음';
  $('#stPath').textContent = state.folder || '';
}

function updatePreview() {
  const item = state.view[state.focus];
  const img = $('#previewImg');
  if (!item) { img.removeAttribute('src'); $('#previewInfo').innerHTML = ''; return; }
  const t = thumbCache.get(item.path);
  img.src = t ? t.url : item.url;
  if (state.rotation.get(item.path)) displayUrl(item).then((u) => { if (state.view[state.focus] === item) img.src = u; }).catch(() => {});
  $('#previewInfo').innerHTML = `<b>${esc(item.name)}</b><br>${item.w ? `${item.w} × ${item.h} px · ` : ''}${fmtSize(item.size)}<br>${fmtDate(item.mtime)}`;
}

// 그리드 마우스 조작
const gridWrap = $('#gridWrap');
let rubber = null;

// ---- 썸네일을 끌어서 다른 프로그램(보드·크롬·탐색기 등)으로 보내기 ----
let tileDrag = null;              // 썸네일 위에서 누른 위치
let dragOutUntil = 0;             // 이 시간까지는 우리 창에 놓인 파일을 무시
window.addEventListener('mousemove', (e) => {
  if (!tileDrag || !(e.buttons & 1)) return;
  if (Math.hypot(e.clientX - tileDrag.x, e.clientY - tileDrag.y) < 8) return;
  const i = tileDrag.i;
  tileDrag = null;
  const item = state.view[i];
  if (!item) return;
  // 선택된 썸네일을 끌면 선택한 것 전부, 아니면 그 한 장
  // 잡은 파일을 맨 앞에 (같은 폴더 기준이 됨)
  const paths = state.selected.has(item.path) ? [item.path].concat(selectedItems().map((x) => x.path).filter((p) => p !== item.path)) : [item.path];
  if (!state.selected.has(item.path)) selectOnly(i);
  dragOutUntil = Infinity;
  api.startDrag(paths)
    .catch((err) => toast('끌어서 보내기를 할 수 없습니다: ' + esc(String(err)), { error: true }))
    .finally(() => { dragOutUntil = performance.now() + 800; });
});
window.addEventListener('mouseup', () => { tileDrag = null; });
window.addEventListener('blur', () => { tileDrag = null; });

gridWrap.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const tile = e.target.closest('.tile');
  if (tile) {
    const i = +tile.dataset.i;
    if (e.target.closest('.check')) { toggleSel(i); setFocus(i, false); return; }
    tileDrag = { x: e.clientX, y: e.clientY, i };
    if (e.shiftKey && state.anchor >= 0) { selectRange(state.anchor, i, e.ctrlKey || e.metaKey); setFocus(i, false); }
    else if (e.ctrlKey || e.metaKey) { toggleSel(i); setFocus(i, false); }
    else {
      if (!state.selected.has(state.view[i].path) || state.selected.size === 1) selectOnly(i);
      else state.anchor = i;
      setFocus(i, false);
    }
    return;
  }
  // 빈 곳에서 드래그 → 영역 선택
  if (e.target === gridWrap || e.target.id === 'grid') {
    const rect = gridWrap.getBoundingClientRect();
    if (e.clientX > rect.right - 14 || e.clientY > rect.bottom - 14) return; // 스크롤바
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    rubber = {
      x0: e.clientX - rect.left + gridWrap.scrollLeft,
      y0: e.clientY - rect.top + gridWrap.scrollTop,
      base: additive ? new Set(state.selected) : new Set(),
      lastX: e.clientX, lastY: e.clientY, moved: false
    };
    if (!additive) selectNone();
    e.preventDefault();
  }
});

function updateRubber() {
  if (!rubber) return;
  const rect = gridWrap.getBoundingClientRect();
  const x1 = rubber.lastX - rect.left + gridWrap.scrollLeft;
  const y1 = rubber.lastY - rect.top + gridWrap.scrollTop;
  const L = Math.min(rubber.x0, x1), T = Math.min(rubber.y0, y1);
  const W = Math.abs(x1 - rubber.x0), H = Math.abs(y1 - rubber.y0);
  const box = $('#rubber');
  box.style.display = 'block';
  box.style.left = L + 'px'; box.style.top = T + 'px'; box.style.width = W + 'px'; box.style.height = H + 'px';
  const next = new Set(rubber.base);
  const tiles = $('#grid').children;
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const tl = t.offsetLeft, tt = t.offsetTop, tw = t.offsetWidth, th = t.offsetHeight;
    if (tl < L + W && tl + tw > L && tt < T + H && tt + th > T) {
      const p = state.view[i].path;
      if (rubber.base.has(p)) next.delete(p); else next.add(p);
    }
  }
  state.selected = next;
  refreshSelClasses();
}

window.addEventListener('mousemove', (e) => {
  if (!rubber) return;
  rubber.lastX = e.clientX; rubber.lastY = e.clientY; rubber.moved = true;
  requestAnimationFrame(updateRubber);
});
window.addEventListener('mouseup', () => {
  if (!rubber) return;
  if (rubber.moved) updateRubber();
  rubber = null;
  $('#rubber').style.display = 'none';
});
// 드래그 중 가장자리에서 자동 스크롤
setInterval(() => {
  if (!rubber) return;
  const r = gridWrap.getBoundingClientRect();
  let dy = 0;
  if (rubber.lastY < r.top + 30) dy = -24; else if (rubber.lastY > r.bottom - 30) dy = 24;
  if (dy) { gridWrap.scrollTop += dy; updateRubber(); }
}, 30);

gridWrap.addEventListener('dblclick', (e) => {
  const tile = e.target.closest('.tile');
  if (tile && !e.target.closest('.check')) openViewer(+tile.dataset.i, { n: 1 });
});

gridWrap.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const tile = e.target.closest('.tile');
  if (tile) {
    const i = +tile.dataset.i;
    if (!state.selected.has(state.view[i].path)) selectOnly(i);
    setFocus(i, false);
  }
  showContextMenu(e.clientX, e.clientY, !!tile);
});

// ---------------- 우클릭 메뉴 ----------------
function showContextMenu(x, y, onTile) {
  const item = state.view[state.focus];
  const n = state.selected.size;
  const items = [];
  if (onTile && item) {
    items.push(['크게 보기', 'Enter', () => openViewer(state.focus, { n: 1 })]);
    items.push([n > 1 && state.selected.has(item.path) ? `선택한 ${n}개 새 창에서 보기` : '새 창에서 보기', 'Ctrl+Shift+Enter', openInNewWindow]);
    items.push(['2장 보기', '', () => openViewer(state.focus, { n: 2 })]);
    items.push(['4장 보기', '', () => openViewer(state.focus, { n: 4 })]);
    items.push(['기본 프로그램으로 열기', '', () => api.openPath(item.path)]);
    items.push(['탐색기에서 위치 열기', '', () => api.showInFolder(item.path)]);
    items.push(null);
    items.push(['오른쪽으로 회전', 'R', () => rotateSelected(90)]);
    items.push(['왼쪽으로 회전', 'L', () => rotateSelected(-90)]);
    items.push(null);
  }
  items.push(['모두 선택', 'Ctrl+A', selectAll]);
  items.push(['선택 해제', 'Esc', selectNone]);
  items.push(['선택 반전', 'Ctrl+I', selectInvert]);
  if (n) {
    items.push(null);
    items.push([`선택한 이미지만 보기`, '', () => openViewer(state.focus, { n: 1, selOnly: true })]);
    items.push([`선택한 이미지 2장씩 보기`, '', () => openViewer(state.focus, { n: 2, selOnly: true })]);
    items.push([`선택한 이미지 4장씩 보기`, '', () => openViewer(state.focus, { n: 4, selOnly: true })]);
    items.push(null);
    items.push([`선택한 ${n}개 보드로 보내기`, 'B', () => sendToBoard()]);
    items.push([`선택한 ${n}개 이동/복사…`, 'F7', () => openTransfer()]);
    items.push([`선택한 ${n}개 크기 바꾸기`, '', () => openResize()]);
    items.push([`선택한 ${n}개 이름 바꾸기`, 'F2', () => openRename()]);
    items.push([`선택한 ${n}개 PPT로 내보내기`, 'Ctrl+E', () => openDialog('ppt')]);
    items.push([`선택한 ${n}개 인쇄`, 'Ctrl+P', () => openDialog('print')]);
  }
  if (state.folder) {
    items.push(null);
    items.push([isFav(state.folder) ? '★ 이 폴더를 즐겨찾기에서 빼기' : '☆ 이 폴더를 즐겨찾기에 추가', 'Ctrl+D', () => toggleFav()]);
  }
  renderMenu(x, y, items);
}

// items: [이름, 단축키, 실행] 또는 null(구분선)
function renderMenu(x, y, items) {
  const m = $('#ctxMenu');
  m.innerHTML = '';
  for (const it of items) {
    if (!it) { const s = document.createElement('div'); s.className = 'ms'; m.appendChild(s); continue; }
    const d = document.createElement('div');
    d.className = 'mi';
    d.innerHTML = `<span>${esc(it[0])}</span><span class="k">${esc(it[1])}</span>`;
    d.onclick = () => { hideContextMenu(); it[2](); };
    m.appendChild(d);
  }
  m.classList.remove('hidden');
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.min(x, innerWidth - mw - 6) + 'px';
  m.style.top = Math.min(y, innerHeight - mh - 6) + 'px';
}
function hideContextMenu() { $('#ctxMenu').classList.add('hidden'); }
window.addEventListener('mousedown', (e) => { if (!e.target.closest('#ctxMenu')) hideContextMenu(); });
window.addEventListener('blur', hideContextMenu);

function rotateSelected(deg) {
  const targets = state.selected.size ? selectedItems() : (state.view[state.focus] ? [state.view[state.focus]] : []);
  for (const it of targets) rotateItem(it, deg);
  updatePreview();
}

// ---------------- 키보드 (그리드) ----------------
function gridCols() {
  const tiles = $('#grid').children;
  if (tiles.length < 2) return 1;
  const top0 = tiles[0].offsetTop;
  let c = 0;
  while (c < tiles.length && tiles[c].offsetTop === top0) c++;
  return c || 1;
}

document.addEventListener('keydown', (e) => {
  if (window.SeqPlayer && window.SeqPlayer.isOpen()) return window.SeqPlayer.key(e);
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.shiftKey) { e.preventDefault(); openInNewWindow(); return; }
  const kk = e.key.toLowerCase();
  if ((e.ctrlKey && ['r', 'u', 'j', 'g', 'h', 's', 'n', 'w'].includes(kk)) || e.key === 'F7' || (e.key === 'F5' && !viewerOpen())) e.preventDefault();
  if (!$('#toolModal').classList.contains('hidden')) return;
  if (viewerOpen()) return viewerKey(e);
  if (!$('#modal').classList.contains('hidden')) {
    if (e.key === 'Escape') closeDialog();
    if (e.key === 'Enter' && e.target.tagName !== 'SELECT') { e.preventDefault(); $('#dlgOk').click(); }
    return;
  }
  const inInput = ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); pickFolder(); return; }
  if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); toggleFav(); return; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#search').focus(); $('#search').select(); return; }
  if (e.key === 'F5') { e.preventDefault(); openFolder(state.folder); return; }
  if (inInput) return;
  const n = state.view.length;
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
  if (ctrl && e.key.toLowerCase() === 'i') { e.preventDefault(); selectInvert(); return; }
  if (ctrl && e.key.toLowerCase() === 'e') { e.preventDefault(); openDialog('ppt'); return; }
  if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); openDialog('print'); return; }
  if (e.key === 'Escape') { selectNone(); return; }
  if (e.key === 'F2') { e.preventDefault(); openRename(); return; }
  if (e.key === 'F7') { e.preventDefault(); openTransfer(); return; }
  if (e.key.toLowerCase() === 'b' && !ctrl) { sendToBoard(); return; }
  if (e.key === 'Backspace') { e.preventDefault(); goUp(); return; }
  if (!n) return;
  if (e.key === 'Enter') { if (state.focus >= 0) openViewer(state.focus, { n: 1 }); return; }
  if (e.key === ' ') { e.preventDefault(); if (state.focus >= 0) toggleSel(state.focus); return; }
  if (e.key.toLowerCase() === 'r' && !ctrl) { rotateSelected(e.shiftKey ? -90 : 90); return; }
  if (e.key.toLowerCase() === 'l' && !ctrl) { rotateSelected(-90); return; }
  const cols = gridCols();
  let to = null;
  const f = state.focus < 0 ? 0 : state.focus;
  if (e.key === 'ArrowRight') to = Math.min(n - 1, state.focus < 0 ? 0 : f + 1);
  else if (e.key === 'ArrowLeft') to = Math.max(0, f - 1);
  else if (e.key === 'ArrowDown') to = Math.min(n - 1, state.focus < 0 ? 0 : f + cols);
  else if (e.key === 'ArrowUp') to = Math.max(0, f - cols);
  else if (e.key === 'Home') to = 0;
  else if (e.key === 'End') to = n - 1;
  else if (e.key === 'PageDown') to = Math.min(n - 1, f + cols * 4);
  else if (e.key === 'PageUp') to = Math.max(0, f - cols * 4);
  if (to !== null) {
    e.preventDefault();
    if (e.shiftKey) { if (state.anchor < 0) state.anchor = f; selectRange(state.anchor, to, false); }
    else if (!ctrl) selectOnly(to);
    setFocus(to);
  }
});

// ---------------- 뷰어 (1장 / 2장 / 4장, 정보 패널, 선택만 보기) ----------------
const V = {
  list: [], idx: 0, n: 1, active: 0,
  show: null, wheelAcc: 0, wheelT: 0, idleT: null, selOnly: false,
  info: store.get('vInfo', false),
  barPos: ['bottom', 'top', 'left', 'right'].includes(store.get('vBarPos', 'bottom')) ? store.get('vBarPos', 'bottom') : 'bottom', // 메뉴 바 위치 (1.11)
  barPin: !!store.get('vBarPin', false), // 항상 표시 — 이미지가 메뉴 바를 침범하지 않게 그 자리만큼 비움
  panes: []
};

function viewerOpen() { return !$('#viewer').classList.contains('hidden'); }

// i: state.view 인덱스, opts: { n, selOnly }
function openViewer(i, opts = {}) {
  if (opts.selOnly && !state.selected.size) { toast('먼저 이미지를 선택하세요.', { error: true }); return; }
  V.selOnly = !!opts.selOnly;
  V.list = V.selOnly ? selectedItems() : state.view;
  if (!V.list.length) return;
  if (opts.n) V.n = opts.n;
  const item = state.view[i];
  let start = item ? V.list.indexOf(item) : 0;
  if (start < 0) start = 0;
  $('#viewer').classList.remove('hidden');
  $('#viewer').classList.toggle('info', V.info);
  applyBarLayout(false);
  V.active = 0;
  buildPanes();
  showPage(start);
  pokeIdle();
}

// 아직 폴더 목록이 없을 때 파일 하나를 바로 보여준다 (더블클릭 실행 시)
function openViewerWithItems(items, start) {
  V.selOnly = false;
  V.list = items;
  V.n = 1; V.active = 0;
  $('#viewer').classList.remove('hidden');
  $('#viewer').classList.toggle('info', V.info);
  applyBarLayout(false);
  buildPanes();
  showPage(start || 0);
  pokeIdle();
}

function closeViewer() {
  if (POP) { api.closeWindow(); return; } // 뷰어 창은 Esc = 창 닫기
  stopSlideshow();
  V.panes.forEach(resetExr);
  V.exrSticky = null;
  exrClearCache();
  $('#vExr').classList.add('hidden');
  api.exrForget().catch(() => {});
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('#viewer').classList.add('hidden');
  const cur = V.list[V.idx + V.active];
  const gi = cur ? state.view.indexOf(cur) : -1;
  if (gi >= 0) setFocus(gi);
  gridWrap.focus();
}

function buildPanes() {
  const st = $('#vStage');
  st.className = 'n' + V.n;
  st.innerHTML = '';
  V.panes = [];
  for (let k = 0; k < V.n; k++) {
    const pane = document.createElement('div');
    pane.className = 'pane';
    pane.dataset.k = k;
    pane.innerHTML = '<img alt="" draggable="false"><div class="plabel"></div><div class="phud hidden"></div>';
    st.appendChild(pane);
    V.panes.push({ el: pane, img: pane.querySelector('img'), item: null, nw: 0, nh: 0, fit: 1, z: 1, tx: 0, ty: 0, isFit: true, wantActual: false });
  }
  document.querySelectorAll('#vBar .lay').forEach((b) => b.classList.toggle('on', b.dataset.act === 'lay' + V.n));
}

function showPage(i) {
  const len = V.list.length;
  if (!len) return;
  if (V.n === 1) i = ((i % len) + len) % len;
  else if (i >= len) i = 0;
  else if (i < 0) i = Math.max(0, len - V.n);
  V.idx = i;
  if (V.active >= V.n || V.idx + V.active >= len) V.active = 0;
  V.panes.forEach((p, k) => loadPane(p, V.list[i + k] || null));
  markActive();
  updateViewerTexts();
  // 다음 장 미리 읽기
  for (let k = 0; k < V.n; k++) {
    const nx = V.list[i + V.n + k];
    if (nx && nx.ext === 'exr' && V.exrSticky) exrPrefetch(nx);
    else if (nx) { const pre = new Image(); pre.src = nx.url; }
  }
}

// keep: 같은 파일을 다시 읽을 때(1.12 바뀐 파일) 보던 확대·위치 — 크기가 같으면 그대로
function loadPane(p, item, keep) {
  resetExr(p);
  p.item = item;
  p.stamp = keep ? p.stamp : null;
  p.nw = 0; p.nh = 0;
  p.z = 1; p.tx = 0; p.ty = 0; p.isFit = true; p.wantActual = false;
  const old = p.el.querySelector('.pempty');
  if (old) old.remove();
  if (!item) {
    p.img.removeAttribute('src');
    p.img.style.opacity = '0';
    p.el.querySelector('.plabel').textContent = '';
    p.el.insertAdjacentHTML('beforeend', '<div class="pempty">—</div>');
    return;
  }
  p.el.querySelector('.plabel').textContent = item.name;
  updatePaneCheck(p);
  if (!keep) p.img.style.opacity = '0';
  p.img.onload = () => {
    if (p.item !== item) return;
    p.nw = p.img.naturalWidth || 800; p.nh = p.img.naturalHeight || 600;
    item.w = p.nw; item.h = p.nh;
    p.img.style.width = p.nw + 'px'; p.img.style.height = p.nh + 'px';
    fitPane(p);
    if (keep && !keep.isFit && keep.nw === p.nw && keep.nh === p.nh) { p.z = keep.z; p.tx = keep.tx; p.ty = keep.ty; p.isFit = false; applyTransform(); }
    else if (p.wantActual) actualSize(p); else applyTransform();
    p.img.style.opacity = '1';
    if (V.info) renderInfo();
  };
  p.img.onerror = () => {
    if (p.item !== item) return;
    const msg = HEIC_EXT.includes(item.ext)
      ? 'HEIC 사진을 보려면 Microsoft Store에서<br>“HEIF 이미지 확장”과 “HEVC 비디오 확장”을 설치하세요.'
      : '표시할 수 없는 이미지';
    p.el.insertAdjacentHTML('beforeend', `<div class="pempty" style="text-align:center;line-height:1.7">${msg}</div>`);
  };
  // EXR: 앞 이미지에서 고른 레이어·채널·노출을 이어서
  if (item.ext === 'exr' && V.exrSticky) {
    exrInfo(item.path).then((info) => {
      if (p.item !== item) return;
      if (!info) { p.img.src = item.url; return; }
      p.exr = exrStateFor(info);
      applyExr(p, true);
      if (V.panes[V.active] === p) updateExrBar();
    });
    return;
  }
  p.img.src = item.url;
}

// ---------------- EXR 레이어·채널·노출 ----------------
// 고른 레이어·채널·노출은 다음/이전 이미지로 넘어가도 유지 (시퀀스 보기). 뷰어를 닫으면 처음으로.
const exrLayerCache = new Map(); // 경로 → { layers, default }
const exrImgCache = new Map();   // "경로|레이어|채널|노출" → 그림 주소(blob). 최근 8장
let exrTimer = 0;
function exrPane() { const p = V.panes[V.active]; return p && p.item && p.item.ext === 'exr' ? p : null; }
function exrDefault(info) { return info.default ?? ''; }
function exrIsDefault(info, st) { return !st || (st.layer === exrDefault(info) && !st.ch && !st.exp); }

async function exrInfo(path) {
  if (exrLayerCache.has(path)) return exrLayerCache.get(path);
  let info = null;
  try { info = await api.exrLayers(path); } catch { info = null; }
  exrLayerCache.set(path, info);
  return info;
}

// 이 파일에서 쓸 설정: 유지 중인 설정(V.exrSticky)이 이 파일에도 맞으면 그것, 아니면 기본
function exrStateFor(info) {
  const def = { layer: exrDefault(info), ch: '', exp: 0 };
  const s = V.exrSticky;
  if (!s) return def;
  const l = info.layers.find((x) => x.name === s.layer);
  if (!l) return def;
  return { layer: s.layer, ch: l.channels.includes(s.ch) ? s.ch : '', exp: s.exp };
}

function exrKey(path, st) { return `${path}|${st.layer}|${st.ch}|${st.exp}`; }

async function exrImage(path, st) {
  const key = exrKey(path, st);
  let hit = exrImgCache.get(key);
  if (hit) { exrImgCache.delete(key); exrImgCache.set(key, hit); return hit; }
  hit = (async () => {
    const buf = await api.exrLayerImage(path, st.layer, st.ch, Number(st.exp));
    return URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
  })();
  exrImgCache.set(key, hit);
  hit.catch(() => exrImgCache.delete(key));
  while (exrImgCache.size > 8) {
    const [k, v] = exrImgCache.entries().next().value;
    exrImgCache.delete(k);
    v.then((u) => setTimeout(() => URL.revokeObjectURL(u), 5000)).catch(() => {});
  }
  return hit;
}

function exrClearCache() {
  for (const v of exrImgCache.values()) v.then((u) => URL.revokeObjectURL(u)).catch(() => {});
  exrImgCache.clear();
}

async function updateExrBar() {
  const bar = $('#vExr');
  const p = exrPane();
  if (!p) { bar.classList.add('hidden'); return; }
  const item = p.item;
  const info = await exrInfo(item.path);
  if (exrPane() !== p || p.item !== item) return;
  if (!info || !info.layers.length) { bar.classList.add('hidden'); return; }
  const st = p.exr || (p.exr = exrStateFor(info));
  const sel = $('#exrLayer');
  sel.innerHTML = info.layers.map((l) => {
    const label = l.name === '' ? 'RGBA (기본)' : l.name + (l.name === info.default ? ' (기본)' : '');
    return `<option value="${esc(l.name)}">${esc(label)} · ${esc(l.channels.join(''))}</option>`;
  }).join('');
  sel.value = st.layer;
  sel.classList.toggle('hidden', info.layers.length < 2);
  const layer = info.layers.find((l) => l.name === st.layer) || info.layers[0];
  const chs = layer.channels.length > 1 ? ['', ...layer.channels] : [];
  $('#exrCh').innerHTML = chs.map((c) => `<button data-ch="${esc(c)}" class="${c === st.ch ? 'on' : ''}">${c ? esc(c) : '전체'}</button>`).join('');
  // 노출은 색 레이어에서만 (노말·Z 같은 데이터 레이어는 값 범위로 자동 표시)
  const isColor = layer.channels.some((c) => c === 'R' || c === 'G' || c === 'B') && !/normal/i.test(layer.name);
  $('#vExr .exr-exp').classList.toggle('hidden', !isColor);
  $('#exrExp').value = st.exp;
  $('#exrExpV').textContent = (st.exp > 0 ? '+' : '') + st.exp;
  bar.classList.remove('hidden');
}

// first: 이 칸에 이 이미지를 처음 띄우는 경우(맞춤 계산 필요)
async function applyExr(p, first) {
  const item = p.item;
  const st = p.exr;
  if (!item || !st) return;
  const info = await exrInfo(item.path);
  if (p.item !== item) return;
  const token = (p.exrToken = (p.exrToken || 0) + 1);
  const setSrc = (url) => {
    if (!first) {
      // 같은 이미지에서 레이어만 바꿈: 확대·위치 그대로
      p.img.onload = () => { if (p.item === item) p.img.style.opacity = '1'; };
      p.img.onerror = null;
    }
    p.img.src = url;
  };
  if (!info || exrIsDefault(info, st)) { setSrc(item.url); return; }
  const busy = setTimeout(() => $('#exrBusy').classList.remove('hidden'), 250);
  try {
    const url = await exrImage(item.path, st);
    if (token !== p.exrToken || p.item !== item) return;
    setSrc(url);
  } catch (e) {
    if (token !== p.exrToken) return;
    toast('레이어를 열 수 없습니다: ' + esc(String(e)));
    if (first) setSrc(item.url);
  } finally {
    clearTimeout(busy);
    if (token === p.exrToken) $('#exrBusy').classList.add('hidden');
  }
}

// 다음 장을 같은 설정으로 미리 만들어 둠 (시퀀스 넘길 때 기다리지 않게)
async function exrPrefetch(item) {
  if (!item || item.ext !== 'exr' || !V.exrSticky) return;
  const info = await exrInfo(item.path);
  if (!info) return;
  const st = exrStateFor(info);
  if (!exrIsDefault(info, st)) exrImage(item.path, st).catch(() => {});
}

function resetExr(p) {
  p.exr = null; p.exrToken = (p.exrToken || 0) + 1;
}

// 사용자가 바꾼 설정을 기억 (기본으로 돌아가면 잊음)
function exrRemember(p) {
  const info = exrLayerCache.get(p.item.path);
  V.exrSticky = info && !exrIsDefault(info, p.exr) ? { ...p.exr } : null;
  clearTimeout(exrRemember.t);
  exrRemember.t = setTimeout(() => exrPrefetch(V.list[V.idx + V.n]), 400); // 다음 장 미리
}

$('#exrLayer').addEventListener('change', (e) => {
  const p = exrPane(); if (!p || !p.exr) return;
  p.exr.layer = e.target.value; p.exr.ch = '';
  exrRemember(p); updateExrBar(); applyExr(p);
  e.target.blur(); // 키보드(←→ 등)가 다시 뷰어로 가게
});
$('#exrCh').addEventListener('click', (e) => {
  const b = e.target.closest('button'); const p = exrPane();
  if (!b || !p || !p.exr) return;
  p.exr.ch = b.dataset.ch; exrRemember(p); updateExrBar(); applyExr(p);
});
$('#exrExp').addEventListener('input', (e) => {
  const p = exrPane(); if (!p || !p.exr) return;
  p.exr.exp = Number(e.target.value); exrRemember(p);
  $('#exrExpV').textContent = (p.exr.exp > 0 ? '+' : '') + p.exr.exp;
  clearTimeout(exrTimer); exrTimer = setTimeout(() => applyExr(p), 120);
});
$('#exrExp').addEventListener('change', (e) => e.target.blur());
$('#exrExpReset').addEventListener('click', () => {
  const p = exrPane(); if (!p || !p.exr) return;
  p.exr.exp = 0; exrRemember(p); updateExrBar(); applyExr(p);
});
['#exrLayer', '#exrExp'].forEach((q) => $(q).addEventListener('keydown', (e) => e.stopPropagation()));

function updatePaneCheck(p) {
  const lb = p.el.querySelector('.plabel');
  const on = !!(p.item && state.selected.has(p.item.path));
  lb.classList.toggle('sel', on);
  lb.textContent = p.item ? (on ? '✓ ' : '') + p.item.name : '';
}

function rotOfItem(item) { return item ? (state.rotation.get(item.path) || 0) : 0; }

function fitPane(p) {
  if (!p.nw) return;
  const r = rotOfItem(p.item);
  const rw = r % 180 ? p.nh : p.nw, rh = r % 180 ? p.nw : p.nh;
  p.fit = Math.min(p.el.clientWidth / rw, p.el.clientHeight / rh); // 작은 이미지도 화면에 맞게 키움
}

// 확대/이동은 칸마다 따로 (다중 보기에서 하나만 확대 가능)
function fitView(p) {
  const list = p ? [p] : V.panes;
  for (const q of list) { fitPane(q); q.z = 1; q.tx = 0; q.ty = 0; q.isFit = true; q.wantActual = false; }
  applyTransform();
}

function applyTransform() {
  for (const p of V.panes) {
    if (!p.item) continue;
    const r = rotOfItem(p.item);
    p.img.style.transform = `translate(-50%, -50%) translate(${p.tx}px, ${p.ty}px) scale(${p.fit * p.z}) rotate(${r}deg)`;
  }
  const ap = V.panes[V.active];
  $('#vZoom').textContent = ap && ap.item ? Math.round(ap.fit * ap.z * 100) + '%' : '';
}

function paneAt(x, y) {
  return V.panes.find((p) => { const r = p.el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
}

function activePane() { return V.panes[V.active]; }

// factor 배율로 확대/축소. 기준점(cx, cy)이 없으면 칸 가운데
function zoomAt(factor, cx, cy, pane) {
  const p = pane || activePane();
  if (!p || !p.item) return;
  const r = p.el.getBoundingClientRect();
  const mx = (cx ?? r.left + r.width / 2) - (r.left + r.width / 2);
  const my = (cy ?? r.top + r.height / 2) - (r.top + r.height / 2);
  const nz = Math.max(0.05, Math.min(64, p.z * factor));
  p.tx = mx - (mx - p.tx) * (nz / p.z);
  p.ty = my - (my - p.ty) * (nz / p.z);
  p.z = nz; p.isFit = false;
  applyTransform();
}

function actualSize(pane) {
  const p = pane || activePane();
  if (!p) return;
  if (!p.nw) { p.wantActual = true; return; } // 아직 읽는 중이면 다 읽은 뒤 적용
  p.wantActual = false;
  p.z = 1 / p.fit; p.tx = 0; p.ty = 0; p.isFit = false;
  applyTransform();
}

function markActive() {
  V.panes.forEach((p, k) => p.el.classList.toggle('active', k === V.active));
  updateViewerSelBtn();
  updateExrBar();
}

function activeItem() { return V.list[V.idx + V.active]; }

function updateViewerTexts() {
  const len = V.list.length;
  const pre = V.selOnly ? '선택한 이미지 · ' : '';
  const it = activeItem();
  if (V.n === 1) {
    $('#vName').textContent = it ? (it.rel ? it.rel + ' / ' + it.name : it.name) : '';
    $('#vCounter').textContent = `${pre}${V.idx + 1} / ${len}`;
  } else {
    $('#vName').textContent = '';
    $('#vCounter').textContent = `${pre}${V.idx + 1}–${Math.min(V.idx + V.n, len)} / ${len}`;
  }
  const sob = $('#vSelOnlyBtn');
  sob.classList.toggle('on', V.selOnly);
  sob.textContent = V.selOnly ? '✓ 선택만' : '선택만';
  $('#vInfoBtn').classList.toggle('on', V.info);
  if (V.info) renderInfo();
  updateSeqBtn();
}

// ---------------- 시퀀스 (번호로 이어진 파일) ----------------
// "shot.0001.exr", "bg_0125.png"처럼 확장자 바로 앞 숫자만 다른 파일들을 한 시퀀스로 본다
function seqKey(name) {
  const m = /^(.*?)(\d+)\.([^.]+)$/.exec(name);
  return m ? { key: (m[1] + '#.' + m[3]).toLowerCase(), num: Number(m[2]), numText: m[2] } : null;
}
function findSequence(item) {
  const k = item && seqKey(item.name);
  if (!k) return null;
  const dirOf = (it) => it.path.slice(0, it.path.length - it.name.length);
  const d = dirOf(item);
  const frames = [];
  for (const it of V.list) {
    const s = seqKey(it.name);
    if (s && s.key === k.key && dirOf(it) === d) frames.push({ path: it.path, name: it.name, num: s.num, numText: s.numText, w: it.w, h: it.h, item: it });
  }
  if (frames.length < 2) return null;
  frames.sort((a, b) => a.num - b.num);
  return frames;
}
function updateSeqBtn() {
  const b = $('#vSeqBtn');
  if (b) b.classList.toggle('hidden', !findSequence(activeItem()));
}

let seqLib = null;
function loadSeqLib() {
  if (window.SeqPlayer) return Promise.resolve();
  if (!seqLib) {
    seqLib = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'seq.css';
      document.head.appendChild(css);
      const sc = document.createElement('script');
      sc.src = 'seq.js';
      sc.onload = resolve;
      sc.onerror = () => { seqLib = null; reject(new Error('시퀀스 재생을 불러오지 못했습니다')); };
      document.head.appendChild(sc);
    });
  }
  return seqLib;
}

async function openSequence() {
  const item = activeItem();
  const frames = findSequence(item);
  if (!frames) { toast('번호로 이어진 파일(예: shot.0001.exr)이 2장 이상 있어야 재생할 수 있어요.'); return; }
  stopSlideshow();
  try { await loadSeqLib(); } catch (e) { toast(esc(e.message)); return; }
  // EXR은 지금 보고 있는 레이어·채널·노출 그대로
  const p = V.panes[V.active];
  const exr = item.ext === 'exr' ? (p && p.exr ? { ...p.exr } : V.exrSticky) : null;
  window.SeqPlayer.open(frames, frames.findIndex((f) => f.path === item.path), {
    api,
    exr,
    onClose: (f) => {
      // 멈춘 프레임을 뷰어에 띄움
      const i = f ? V.list.indexOf(f.item) : -1;
      if (i >= 0 && V.n === 1) showPage(i);
    },
  });
}

function updateViewerSelBtn() {
  const item = activeItem();
  const on = item && state.selected.has(item.path);
  const b = $('#vSelBtn');
  b.textContent = on ? '☑ 선택됨' : '☐ 선택';
  b.classList.toggle('on', !!on);
}

function setLayout(n) {
  const cur = activeItem();
  V.n = n;
  buildPanes();
  let start = cur ? V.list.indexOf(cur) : V.idx;
  V.active = 0;
  showPage(Math.max(0, start));
}

function toggleSelOnly() {
  const cur = activeItem();
  if (!V.selOnly) {
    if (!state.selected.size) { toast('선택한 이미지가 없습니다. 먼저 이미지를 선택하세요.', { error: true }); return; }
    V.selOnly = true;
    V.list = selectedItems();
  } else {
    V.selOnly = false;
    V.list = state.view;
  }
  let i = cur ? V.list.indexOf(cur) : 0;
  V.active = 0;
  showPage(i < 0 ? 0 : i);
}

const exifCache = new Map();
const depthCache = new Map();
function renderInfo() {
  // 정보 HUD (1.11): 칸마다 이미지 위에 반투명으로 겹쳐 띄움 — 이미지 크기는 그대로 (꿀뷰 방식)
  const len = V.list.length;
  V.panes.forEach((p, k) => {
    const hud = p.el.querySelector('.phud');
    if (!hud) return;
    const it = p.item;
    hud.classList.toggle('hidden', !V.info || !it);
    if (!V.info || !it) { hud.innerHTML = ''; return; }
    const folder = it.path.slice(0, it.path.length - it.name.length).replace(/[\\/]$/, '');
    const r = rotOfItem(it);
    hud.innerHTML = `<div class="ib-name">${esc(it.name)}</div><table>
      <tr><td>순서</td><td>${V.idx + k + 1} / ${len}</td></tr>
      <tr><td>해상도</td><td>${it.w ? `${it.w} × ${it.h} px` : '…'}</td></tr>
      <tr><td>파일 크기</td><td>${it.size ? fmtSize(it.size) : '…'}</td></tr>
      <tr><td>형식</td><td>${esc((it.ext || '').toUpperCase())}</td></tr>
      <tr><td>비트 수</td><td class="depth" data-path="${esc(it.path)}">…</td></tr>
      <tr><td>수정 날짜</td><td>${fmtDate(it.mtime) || '…'}</td></tr>
      ${r ? `<tr><td>회전</td><td>${r}° (보기에만 적용)</td></tr>` : ''}
      <tr><td>선택</td><td>${state.selected.has(it.path) ? '✓ 선택됨' : '—'}</td></tr>
      <tr><td>폴더</td><td>${esc(folder)}</td></tr>
    </table><div class="exif" data-path="${esc(it.path)}"></div>`;
  });
  const panel = $('#vStage');
  // 비트 수: 파일 헤더만 읽음 (한 번 읽으면 기억)
  panel.querySelectorAll('.depth').forEach((el) => {
    const p = el.dataset.path;
    const fill = (v) => { el.textContent = v || '—'; };
    if (depthCache.has(p)) fill(depthCache.get(p));
    else api.bitDepth(p).then((v) => { depthCache.set(p, v); fill(v); }).catch(() => { depthCache.set(p, null); fill(null); });
  });
  panel.querySelectorAll('.exif').forEach((el) => {
    const p = el.dataset.path;
    const fill = (rows) => {
      if (!rows || !rows.length) return;
      el.innerHTML = '<div class="sub">' + (/\.clip$/i.test(p) ? '클립스튜디오' : '사진 정보 (EXIF)') + '</div><table>' + rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('') + '</table>';
    };
    if (exifCache.has(p)) fill(exifCache.get(p));
    else api.exif(p).then((rows) => { exifCache.set(p, rows); fill(rows); }).catch(() => exifCache.set(p, []));
  });
}

function toggleInfo() {
  V.info = !V.info;
  store.set('vInfo', V.info);
  $('#viewer').classList.toggle('info', V.info);
  renderInfo();
  $('#vInfoBtn').classList.toggle('on', V.info);
}

/* 메뉴 바 위치·항상 표시 (1.11) */
function applyBarLayout(refit = true) {
  const vw = $('#viewer'), bar = $('#vBar'), st = $('#vStage');
  ['bottom', 'top', 'left', 'right'].forEach((x) => vw.classList.toggle('bar-' + x, V.barPos === x));
  vw.classList.toggle('pin', V.barPin);
  st.style.top = st.style.bottom = st.style.left = st.style.right = '';
  if (V.barPin && !vw.classList.contains('hidden')) {
    const gap = 16 + 8; // 바의 바깥 여백(16) + 이미지와 띄울 틈(8)
    if (V.barPos === 'bottom') st.style.bottom = (bar.offsetHeight + gap) + 'px';
    else if (V.barPos === 'top') st.style.top = (bar.offsetHeight + gap) + 'px';
    else if (V.barPos === 'left') st.style.left = (bar.offsetWidth + gap) + 'px';
    else st.style.right = (bar.offsetWidth + gap) + 'px';
  }
  if (refit) requestAnimationFrame(() => { V.panes.forEach((p) => { if (p.isFit) fitView(p); else fitPane(p); }); applyTransform(); });
}
function toggleBarMenu(force) {
  const m = $('#vBarMenu');
  const open = force !== undefined ? force : m.classList.contains('hidden');
  m.classList.toggle('hidden', !open);
  $('#vBarMenuBtn').classList.toggle('on', open);
  if (!open) return;
  m.querySelectorAll('[data-pos]').forEach((b) => b.classList.toggle('on', b.dataset.pos === V.barPos));
  m.querySelector('#vBarPin').checked = V.barPin;
  // 바 옆에 붙여서 띄움
  const r = $('#vBar').getBoundingClientRect(), mr = m.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  let x, y;
  if (V.barPos === 'bottom') { x = r.right - mr.width; y = r.top - mr.height - 8; }
  else if (V.barPos === 'top') { x = r.right - mr.width; y = r.bottom + 8; }
  else if (V.barPos === 'left') { x = r.right + 8; y = r.bottom - mr.height; }
  else { x = r.left - mr.width - 8; y = r.bottom - mr.height; }
  m.style.left = Math.max(8, Math.min(W - mr.width - 8, x)) + 'px';
  m.style.top = Math.max(8, Math.min(H - mr.height - 8, y)) + 'px';
}
$('#vBarMenu').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pos]');
  if (b) { V.barPos = b.dataset.pos; store.set('vBarPos', V.barPos); applyBarLayout(); toggleBarMenu(true); }
});
$('#vBarPin').addEventListener('change', (e) => { V.barPin = e.target.checked; store.set('vBarPin', V.barPin); applyBarLayout(); pokeIdle(); });
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#vBarMenu, #vBarMenuBtn') && !$('#vBarMenu').classList.contains('hidden')) toggleBarMenu(false); }, true);

function viewerAction(act) {
  switch (act) {
    case 'prev': showPage(V.idx - V.n); break;
    case 'next': showPage(V.idx + V.n); break;
    case 'lay1': setLayout(1); break;
    case 'lay2': setLayout(2); break;
    case 'lay4': setLayout(4); break;
    case 'selOnly': toggleSelOnly(); break;
    case 'zoomIn': zoomAt(1.25); break;
    case 'zoomOut': zoomAt(0.8); break;
    case 'fit': fitView(V.n > 1 ? activePane() : null); break;
    case 'actual': actualSize(); break;
    case 'rotL': rotateItem(activeItem(), -90); fitView(activePane()); if (V.info) renderInfo(); break;
    case 'rotR': rotateItem(activeItem(), 90); fitView(activePane()); if (V.info) renderInfo(); break;
    case 'select': {
      const it = activeItem();
      if (!it) break;
      state.selected.has(it.path) ? state.selected.delete(it.path) : state.selected.add(it.path);
      refreshSelClasses();
      updateViewerSelBtn();
      V.panes.forEach(updatePaneCheck);
      if (V.info) renderInfo();
      break;
    }
    case 'info': toggleInfo(); break;
    case 'barMenu': toggleBarMenu(); break;
    case 'slideshow': V.show ? stopSlideshow() : startSlideshow(); break;
    case 'seq': openSequence(); break;
    case 'full': document.fullscreenElement ? document.exitFullscreen() : $('#viewer').requestFullscreen(); break;
    case 'close': closeViewer(); break;
  }
}

function rotateItem(it, deg) {
  if (!it) return;
  const r = (((state.rotation.get(it.path) || 0) + deg) % 360 + 360) % 360;
  if (r) state.rotation.set(it.path, r); else state.rotation.delete(it.path);
  const i = state.view.indexOf(it);
  const img = i >= 0 ? tileAt(i)?.querySelector('.thumb img') : null;
  if (img) img.style.transform = r ? `rotate(${r}deg)` : '';
}

function startSlideshow() {
  V.show = setInterval(() => showPage(V.idx + V.n), 3000);
  $('#vShowBtn').classList.add('on'); $('#vShowBtn').textContent = '■ 정지';
}
function stopSlideshow() {
  clearInterval(V.show); V.show = null;
  $('#vShowBtn').classList.remove('on'); $('#vShowBtn').textContent = '▶ 슬라이드쇼';
}

function viewerKey(e) {
  const k = e.key;
  const low = k.length === 1 ? k.toLowerCase() : k;
  if (k === 'Escape' || (k === 'Enter' && !POP)) { e.preventDefault(); if (k === 'Escape' && document.fullscreenElement) return; closeViewer(); }
  else if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { e.preventDefault(); viewerAction('next'); }
  else if (k === 'ArrowLeft' || k === 'PageUp' || k === 'Backspace') { e.preventDefault(); viewerAction('prev'); }
  else if (k === 'Home') showPage(0);
  else if (k === 'End') showPage(V.n === 1 ? V.list.length - 1 : Math.max(0, V.list.length - V.n));
  else if (k === 'Tab' && !e.ctrlKey) { e.preventDefault(); viewerAction('info'); } // Tab = 정보 HUD (1.11, 꿀뷰처럼)
  else if (k === 'Tab' && V.n > 1) { e.preventDefault(); const cnt = Math.min(V.n, V.list.length - V.idx); V.active = (V.active + (e.shiftKey ? cnt - 1 : 1)) % cnt; markActive(); applyTransform(); if (V.info) renderInfo(); updateViewerTexts(); }
  else if (k === '+' || k === '=') viewerAction('zoomIn');
  else if (k === '-') viewerAction('zoomOut');
  else if (k === '0') viewerAction('fit');
  else if (k === '1') viewerAction('lay1');
  else if (k === '2') viewerAction('lay2');
  else if (k === '4') viewerAction('lay4');
  else if (low === 'z') viewerAction('actual');
  else if (low === 'r') viewerAction(e.shiftKey ? 'rotL' : 'rotR');
  else if (low === 'l') viewerAction('rotL');
  else if (low === 's') viewerAction('select');
  else if (low === 'i') viewerAction('info');
  else if (low === 'o') viewerAction('selOnly');
  else if (low === 'f' || k === 'F11') { e.preventDefault(); viewerAction('full'); }
  else if (k === 'F5') { e.preventDefault(); viewerAction('slideshow'); }
  else if (low === 'p') viewerAction('seq');
  pokeIdle();
}

$('#vBar').addEventListener('click', (e) => { const b = e.target.closest('.vbtn'); if (b) viewerAction(b.dataset.act); });
const vStage = $('#vStage');
$('#viewer').addEventListener('wheel', (e) => {
  e.preventDefault();
  const hud = e.target.closest('.phud'); if (hud) { hud.scrollTop += e.deltaY; return; }
  if (e.ctrlKey) { const p = paneAt(e.clientX, e.clientY); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY, p); return; }
  // 휠 한 칸 = 한 장. 터치패드처럼 잘게 오는 입력은 모아서 처리
  const now = performance.now();
  if (now - V.wheelT > 250) V.wheelAcc = 0;
  V.wheelT = now;
  V.wheelAcc += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
  if (Math.abs(V.wheelAcc) >= 60) {
    viewerAction(V.wheelAcc > 0 ? 'next' : 'prev');
    V.wheelAcc = 0;
  }
  pokeIdle();
}, { passive: false });
let pan = null;
// 이미지가 칸 안에 다 보이는지 (맞춤, 또는 작은 이미지의 100%)
function paneFits(p) {
  const r = rotOfItem(p.item);
  const s = p.fit * p.z;
  const w = (r % 180 ? p.nh : p.nw) * s, h = (r % 180 ? p.nw : p.nh) * s;
  return w <= p.el.clientWidth + 1 && h <= p.el.clientHeight + 1;
}
vStage.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const p = paneAt(e.clientX, e.clientY);
  if (!p || !p.item) return;
  // 창 이동: 이미지가 칸 안에 다 보이거나 Ctrl을 누른 채 끌 때. 최대화·전체 화면에서는 Ctrl을 눌러야만
  const winMove = !document.fullscreenElement && (e.ctrlKey || (p.nw && paneFits(p)));
  pan = { x: e.clientX, y: e.clientY, pane: p, tx: p.tx, ty: p.ty, moved: false, winMove, ctrl: e.ctrlKey,
    maxed: winMove && !e.ctrlKey ? window.api.isMaximized().catch(() => false) : null };
  vStage.classList.add('drag');
});
window.addEventListener('mousemove', (e) => {
  if (!viewerOpen()) return;
  pokeIdle();
  if (!pan) return;
  const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
  if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
  if (!pan.moved) return;
  if (pan.winMove) {
    const cur = pan; pan = null; vStage.classList.remove('drag');
    Promise.resolve(cur.maxed).then((maxed) => {
      if (maxed) return; // 최대화 상태에선 그냥 끌어도 창이 작아지지 않게
      if (e.buttons & 1) window.api.startWindowMove().catch(() => {});
    });
    return;
  }
  pan.pane.tx = pan.tx + dx; pan.pane.ty = pan.ty + dy; pan.pane.isFit = false;
  applyTransform();
});
window.addEventListener('mouseup', (e) => {
  if (pan && !pan.moved && viewerOpen() && V.n > 1) {
    const p = paneAt(e.clientX, e.clientY);
    const k = p ? V.panes.indexOf(p) : -1;
    if (k >= 0 && V.panes[k].item && k !== V.active) { V.active = k; markActive(); applyTransform(); updateViewerTexts(); }
  }
  pan = null; vStage.classList.remove('drag');
});
vStage.addEventListener('dblclick', (e) => {
  if (V.n > 1) {
    const p = paneAt(e.clientX, e.clientY);
    if (p && p.item) { const i = V.list.indexOf(p.item); V.n = 1; buildPanes(); V.active = 0; showPage(i); }
    return;
  }
  const p = activePane();
  if (p) p.isFit ? actualSize(p) : fitView(p);
});
window.addEventListener('resize', () => {
  if (!viewerOpen()) return;
  applyBarLayout(false);
  for (const p of V.panes) { if (p.isFit) fitView(p); else { fitPane(p); } }
  applyTransform();
});
function pokeIdle() {
  $('#viewer').classList.remove('idle');
  clearTimeout(V.idleT);
  // 2.5초 동안 움직임이 없으면 메뉴 숨김 (메뉴 위에 마우스가 있거나 정보 패널이 열려 있으면 숨기지 않음)
  V.idleT = setTimeout(() => { if (!V.hoverBar && $('#vBarMenu').classList.contains('hidden')) $('#viewer').classList.add('idle'); }, 2500);
}
$('#vBar').addEventListener('mouseenter', () => { V.hoverBar = true; clearTimeout(V.idleT); $('#viewer').classList.remove('idle'); });
$('#vBar').addEventListener('mouseleave', () => { V.hoverBar = false; pokeIdle(); });

// ---------------- 레이아웃 계산 (PPT/인쇄 공용) ----------------
// 한 장에 n개를 넣을 때, 이미지가 가장 크게 보이는 가로×세로 칸 수를 찾는다.
function bestGrid(n, W, H, aspect, capH, gap) {
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cw = (W - gap * (cols - 1)) / cols;
    const ch = (H - gap * (rows - 1)) / rows - capH;
    if (cw <= 0 || ch <= 0) continue;
    const iw = Math.min(cw, ch * aspect);
    const area = iw * (iw / aspect);
    const waste = cols * rows - n;
    const score = area * (1 - waste * 0.02);
    if (!best || score > best.score) best = { cols, rows, score };
  }
  return best || { cols: 1, rows: n };
}

function typicalAspect(items) {
  const a = items.filter((x) => x.w && x.h).map((x) => { const r = state.rotation.get(x.path) || 0; return r % 180 ? x.h / x.w : x.w / x.h; }).sort((p, q) => p - q);
  return a.length ? a[Math.floor(a.length / 2)] : 4 / 3;
}

// 레이아웃 결과: pages = [[{item, x, y, w, h, capY}...]], 단위는 W/H와 같음
function computeLayout(items, opt, W, H, marginV, gap, capH) {
  const innerW = W - marginV * 2, innerH = H - marginV * 2;
  let cols, rows, per;
  if (opt.custom) { cols = opt.cols; rows = opt.rows; per = cols * rows; }
  else { per = opt.per; const g = bestGrid(per, innerW, innerH, typicalAspect(items), capH, gap); cols = g.cols; rows = g.rows; }
  const cw = (innerW - gap * (cols - 1)) / cols;
  const ch = (innerH - gap * (rows - 1)) / rows;
  const pages = [];
  for (let p = 0; p < items.length; p += per) {
    const cells = [];
    items.slice(p, p + per).forEach((item, k) => {
      const c = k % cols, r = Math.floor(k / cols);
      cells.push({ item, x: marginV + c * (cw + gap), y: marginV + r * (ch + gap), w: cw, h: ch });
    });
    pages.push(cells);
  }
  return { pages, cols, rows, per, cw, ch };
}

// ---------------- 이미지 준비 ----------------
const PPT_OK = new Set(['jpg', 'jpeg', 'jfif', 'png', 'gif', 'bmp']);

function blobToDataURL(blob) {
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
}

// 회전/축소/형식변환을 적용한 이미지 데이터 (dataURL, 회전 반영된 w/h)
async function prepareImage(item, { maxSide = 0, forPpt = false, wm = false } = {}) {
  const r = state.rotation.get(item.path) || 0;
  const img = await loadImage(item.url);
  const nw = img.naturalWidth || 800, nh = img.naturalHeight || 600;
  const needScale = maxSide && Math.max(nw, nh) > maxSide;
  const needConvert = forPpt && !PPT_OK.has(item.ext);
  const outW = r % 180 ? nh : nw, outH = r % 180 ? nw : nh;
  if (!r && !needScale && !needConvert && !wm) {
    if (!forPpt) return { src: item.url, w: nw, h: nh };
    const bytes = await api.readFile(item.path);
    const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp' }[item.ext] || 'application/octet-stream';
    const data = await blobToDataURL(new Blob([bytes], { type: mime }));
    return { src: data, w: nw, h: nh };
  }
  const s = needScale ? maxSide / Math.max(nw, nh) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(outW * s); c.height = Math.round(outH * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  const alpha = ['png', 'gif', 'webp', 'svg', 'ico', 'avif', 'tga', 'tif', 'tiff', 'exr', 'psd', 'psb', 'iff', 'clip'].includes(item.ext);
  if (!alpha) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(r * Math.PI / 180);
  ctx.drawImage(img, -nw * s / 2, -nh * s / 2, nw * s, nh * s);
  if (wm && window.SpvWatermark) window.SpvWatermark.drawExport(ctx, c.width, c.height);
  const type = alpha ? 'image/png' : 'image/jpeg';
  return { src: c.toDataURL(type, 0.92), w: outW, h: outH };
}

function fitRect(cell, w, h, capH, fill) {
  const availH = cell.h - capH;
  if (fill) return { x: cell.x, y: cell.y, w: cell.w, h: availH };
  const s = Math.min(cell.w / w, availH / h);
  const iw = w * s, ih = h * s;
  return { x: cell.x + (cell.w - iw) / 2, y: cell.y + (availH - ih) / 2, w: iw, h: ih };
}

// ---------------- 내보내기/인쇄 대화상자 ----------------
const SLIDE = { '16x9': [13.333, 7.5], '4x3': [10, 7.5], 'a4l': [11.693, 8.268], 'a4p': [8.268, 11.693] }; // inch
const PAPER = { A4: [210, 297], A3: [297, 420], B5: [182, 257], Letter: [215.9, 279.4] }; // mm
const MARGIN_IN = { none: 0, narrow: 0.2, normal: 0.4, wide: 0.7 };
const MARGIN_MM = { none: 0, narrow: 5, normal: 10, wide: 18 };
const PER_CHOICES = [1, 2, 3, 4, 6, 8, 9, 12, 16, 20];

const dlg = { mode: null, items: [], per: 4, busy: false };

function openDialog(mode) {
  let items = selectedItems();
  let note = '';
  if (!state.view.length) { toast('먼저 이미지가 있는 폴더를 여세요.', { error: true }); return; }
  if (!items.length) {
    items = state.view.slice();
    note = `<div class="warn">선택한 이미지가 없어 화면의 이미지 전체를 대상으로 합니다.</div>`;
  }
  dlg.mode = mode; dlg.items = items;
  const isPpt = mode === 'ppt';
  $('#dlgTitle').textContent = isPpt ? '📊 PowerPoint로 내보내기' : '🖨 인쇄';
  $('#perLabel').textContent = isPpt ? '슬라이드 한 장에 넣을 이미지 수' : '종이 한 장에 인쇄할 이미지 수';
  $('#dlgTarget').innerHTML = `대상: <b>${items.length.toLocaleString()}장</b>의 이미지` + note;
  $('#fSlideSize').classList.toggle('hidden', !isPpt);
  $('#fPaper').classList.toggle('hidden', isPpt);
  $('#fOptimize').classList.toggle('hidden', !isPpt);
  $('#printHint').classList.toggle('hidden', isPpt);
  $('#dlgOk').textContent = isPpt ? '내보내기' : '인쇄하기';

  const s = store.get(mode + 'Opt', {});
  dlg.per = s.per || (isPpt ? 4 : 4);
  $('#customGrid').checked = !!s.custom;
  $('#gCols').value = s.cols || 3; $('#gRows').value = s.rows || 2;
  $('#slideSize').value = s.slide || '16x9';
  $('#paper').value = s.paper || 'A4';
  $('#orient').value = s.orient || 'portrait';
  $('#margin').value = s.margin || 'normal';
  $('#caption').checked = !!s.caption;
  $('#fillCell').checked = !!s.fill;
  $('#optimize').checked = s.optimize !== false;

  const chips = $('#perBtns');
  chips.innerHTML = '';
  for (const n of PER_CHOICES) {
    const b = document.createElement('button');
    b.className = 'chip'; b.textContent = n + '장'; b.dataset.n = n;
    b.onclick = () => { dlg.per = n; $('#customGrid').checked = false; syncDialog(); };
    chips.appendChild(b);
  }
  setProgress(null);
  $('#modal').classList.remove('hidden');
  syncDialog();
  // 썸네일이 아직 없는 대상 이미지의 크기 정보를 채워서 미리보기 정확도 향상
  ensureDims(items.slice(0, 40)).then(() => { if (!$('#modal').classList.contains('hidden')) syncDialog(); });
}

async function ensureDims(items) {
  await Promise.all(items.filter((x) => !x.w).map(async (x) => {
    try {
      const t = await makeThumb(x);
      if (t.w) { x.w = t.w; x.h = t.h; return; }
      const img = await loadImage(x.url);
      x.w = img.naturalWidth; x.h = img.naturalHeight;
      t.w = x.w; t.h = x.h;
    } catch {}
  }));
}

function readOpts() {
  return {
    per: dlg.per,
    custom: $('#customGrid').checked,
    cols: Math.max(1, Math.min(10, +$('#gCols').value || 1)),
    rows: Math.max(1, Math.min(10, +$('#gRows').value || 1)),
    slide: $('#slideSize').value,
    paper: $('#paper').value,
    orient: $('#orient').value,
    margin: $('#margin').value,
    caption: $('#caption').checked,
    fill: $('#fillCell').checked,
    optimize: $('#optimize').checked,
    watermark: $('#wmExport').checked
  };
}

function pageGeometry(o) {
  if (dlg.mode === 'ppt') {
    const [W, H] = SLIDE[o.slide];
    return { W, H, margin: MARGIN_IN[o.margin], gap: o.margin === 'none' ? 0.05 : 0.15, capH: o.caption ? 0.32 : 0, unit: 'in' };
  }
  let [W, H] = PAPER[o.paper];
  if (o.orient === 'landscape') [W, H] = [H, W];
  return { W, H, margin: MARGIN_MM[o.margin], gap: o.margin === 'none' ? 1.5 : 4, capH: o.caption ? 6 : 0, unit: 'mm' };
}

function syncDialog() {
  const o = readOpts();
  store.set(dlg.mode + 'Opt', o);
  $('#customInputs').classList.toggle('dim', !o.custom);
  document.querySelectorAll('#perBtns .chip').forEach((c) => c.classList.toggle('on', !o.custom && +c.dataset.n === o.per));
  const g = pageGeometry(o);
  const L = computeLayout(dlg.items, o, g.W, g.H, g.margin, g.gap, g.capH);
  const unitName = dlg.mode === 'ppt' ? '슬라이드' : '페이지';
  $('#pvPages').textContent = `${L.cols}×${L.rows} 배치 · 총 ${L.pages.length}${unitName}`;
  // 미리보기 그리기
  const box = $('#pvBox');
  const maxW = box.clientWidth - 32, maxH = box.clientHeight - 32;
  const sc = Math.min(maxW / g.W, maxH / g.H);
  const page = $('#pvPage');
  page.style.width = g.W * sc + 'px'; page.style.height = g.H * sc + 'px';
  page.innerHTML = '';
  const first = L.pages[0] || [];
  const slots = o.custom ? o.cols * o.rows : L.per;
  for (let k = 0; k < slots; k++) {
    const c = k % L.cols, r = Math.floor(k / L.cols);
    const cell = first[k] || { x: g.margin + c * (L.cw + g.gap), y: g.margin + r * (L.ch + g.gap), w: L.cw, h: L.ch };
    const d = document.createElement('div');
    d.className = 'pv-cell' + (first[k] ? '' : ' empty') + (o.fill ? ' fill' : '');
    Object.assign(d.style, { left: cell.x * sc + 'px', top: cell.y * sc + 'px', width: cell.w * sc + 'px', height: cell.h * sc + 'px' });
    if (first[k]) {
      const it = first[k].item;
      const t = thumbCache.get(it.path);
      const wrap = document.createElement('div'); wrap.className = 'pv-img';
      const im = document.createElement('img');
      im.src = t ? t.url : it.url;
      if (state.rotation.get(it.path)) displayUrl(it).then((u) => { im.src = u; }).catch(() => {});
      wrap.appendChild(im); d.appendChild(wrap);
      if (o.caption) { const cap = document.createElement('div'); cap.className = 'pv-cap'; cap.textContent = it.name; cap.style.fontSize = Math.max(6, Math.min(10, g.capH * sc * 0.6)) + 'px'; d.appendChild(cap); }
    }
    page.appendChild(d);
  }
}

['#customGrid', '#gCols', '#gRows', '#slideSize', '#paper', '#orient', '#margin', '#caption', '#fillCell', '#optimize'].forEach((s) => {
  $(s).addEventListener('input', syncDialog);
  $(s).addEventListener('change', syncDialog);
});
$('#gCols').addEventListener('focus', () => { $('#customGrid').checked = true; syncDialog(); });
$('#gRows').addEventListener('focus', () => { $('#customGrid').checked = true; syncDialog(); });
$('#customInputs').addEventListener('mousedown', () => { if (!$('#customGrid').checked) { $('#customGrid').checked = true; syncDialog(); } });
$('#dlgClose').onclick = closeDialog;
$('#dlgCancel').onclick = closeDialog;
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeDialog(); });
$('#dlgOk').onclick = () => (dlg.mode === 'ppt' ? doExportPpt() : doPrint());

function closeDialog() { if (dlg.busy) return; $('#modal').classList.add('hidden'); }

function setProgress(done, total, text) {
  const p = $('#dlgProgress');
  if (done == null) { p.classList.add('hidden'); return; }
  p.classList.remove('hidden');
  $('#progBar').style.width = (total ? (done / total) * 100 : 0) + '%';
  $('#progText').textContent = text || `${done} / ${total}`;
}

function setBusy(b) {
  dlg.busy = b;
  ['#dlgOk', '#dlgCancel'].forEach((s) => ($(s).disabled = b));
}

function stamp() { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`; }

// ---------------- PPT 내보내기 ----------------
// PPT 라이브러리(약 460KB)는 처음 내보낼 때만 불러온다 (프로그램 시작을 가볍게)
let pptLib = null;
function loadPptLib() {
  if (window.PptxGenJS) return Promise.resolve();
  if (!pptLib) {
    pptLib = new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = 'vendor/pptxgen.bundle.js';
      sc.onload = resolve;
      sc.onerror = () => { pptLib = null; reject(new Error('PPT 기능을 불러오지 못했습니다')); };
      document.head.appendChild(sc);
    });
  }
  return pptLib;
}

async function doExportPpt() {
  if (dlg.busy) return;
  const o = readOpts();
  const g = pageGeometry(o);
  const items = dlg.items;
  setBusy(true);
  try {
    await ensureDims(items);
    const L = computeLayout(items, o, g.W, g.H, g.margin, g.gap, g.capH);
    if (o.watermark) { await loadWmLib(); await window.SpvWatermark.prepareExport(); }
    await loadPptLib();
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'PV', width: g.W, height: g.H });
    pptx.layout = 'PV';
    pptx.title = state.folder ? baseName(state.folder) : 'Sweet picView';
    let done = 0;
    for (const cells of L.pages) {
      const slide = pptx.addSlide();
      slide.background = { color: 'FFFFFF' };
      for (const cell of cells) {
        let prep;
        try { prep = await prepareImage(cell.item, { maxSide: o.optimize ? 2000 : 0, forPpt: true, wm: o.watermark }); }
        catch { prep = null; }
        if (prep) {
          const r = fitRect(cell, prep.w, prep.h, g.capH, o.fill);
          const opts = { data: prep.src, x: r.x, y: r.y, w: r.w, h: r.h };
          if (o.fill) opts.sizing = { type: 'cover', w: r.w, h: r.h };
          slide.addImage(opts);
        } else {
          slide.addText('읽을 수 없는 이미지', { x: cell.x, y: cell.y, w: cell.w, h: cell.h - g.capH, align: 'center', color: '999999', fontSize: 10 });
        }
        if (o.caption) {
          slide.addText(cell.item.name, {
            x: cell.x, y: cell.y + cell.h - g.capH, w: cell.w, h: g.capH,
            align: 'center', valign: 'middle', fontSize: Math.max(7, Math.min(12, cell.w * 2.2)), color: '333333', fontFace: '맑은 고딕', fit: 'shrink'
          });
        }
        done++;
        setProgress(done, items.length, `이미지 준비 중 ${done} / ${items.length}`);
      }
    }
    setProgress(items.length, items.length, 'PPT 파일 만드는 중…');
    const buf = await pptx.write({ outputType: 'arraybuffer' });
    const name = `${state.folder ? baseName(state.folder).replace(/[\\/:*?"<>|]/g, '') : '이미지'}_${stamp()}.pptx`;
    const saved = await api.saveFile(new Uint8Array(buf), name, 'PowerPoint', 'pptx');
    setBusy(false);
    if (saved) {
      closeDialog();
      toast(`PPT 저장 완료 (${L.pages.length}슬라이드)<br><span style="color:#a3a9b5;font-size:12px">${esc(saved)}</span>`, {
        ms: 12000,
        actions: [{ label: '파일 열기', run: () => api.openPath(saved) }, { label: '폴더 열기', run: () => api.showInFolder(saved) }]
      });
      window.__lastSaved = saved;
    } else setProgress(null);
  } catch (err) {
    setBusy(false); setProgress(null);
    toast('PPT 내보내기 실패: ' + esc(err.message || err), { error: true });
    console.error(err);
  }
}

// ---------------- 인쇄 ----------------
async function doPrint() {
  if (dlg.busy) return;
  const o = readOpts();
  const g = pageGeometry(o);
  const items = dlg.items;
  setBusy(true);
  try {
    await ensureDims(items);
    const L = computeLayout(items, o, g.W, g.H, g.margin, g.gap, g.capH);
    if (o.watermark) { await loadWmLib(); await window.SpvWatermark.prepareExport(); }
    const pageSize = o.paper;
    const landscape = o.orient === 'landscape';
    let html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      @page { size: ${g.W}mm ${g.H}mm; margin: 0; }
      html, body { margin: 0; padding: 0; background: #fff; }
      .page { position: relative; width: ${g.W}mm; height: ${(g.H - 0.6).toFixed(2)}mm; overflow: hidden; page-break-after: always; break-after: page; }
      .page:last-child { page-break-after: auto; break-after: auto; }
      .im { position: absolute; display: block; }
      .fill { object-fit: cover; }
      .cap { position: absolute; text-align: center; font-family: "Malgun Gothic", sans-serif; color: #333; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    </style></head><body>`;
    let done = 0;
    for (const cells of L.pages) {
      html += '<div class="page">';
      for (const cell of cells) {
        let prep;
        try { prep = await prepareImage(cell.item, o.watermark ? { wm: true, maxSide: 3000 } : {}); } catch { prep = null; }
        if (prep) {
          const r = fitRect(cell, prep.w, prep.h, g.capH, o.fill);
          html += `<img class="im${o.fill ? ' fill' : ''}" src="${esc(prep.src)}" style="left:${r.x.toFixed(2)}mm;top:${r.y.toFixed(2)}mm;width:${r.w.toFixed(2)}mm;height:${r.h.toFixed(2)}mm">`;
        }
        if (o.caption) {
          html += `<div class="cap" style="left:${cell.x.toFixed(2)}mm;top:${(cell.y + cell.h - g.capH).toFixed(2)}mm;width:${cell.w.toFixed(2)}mm;height:${g.capH}mm;line-height:${g.capH}mm;font-size:${Math.max(6, Math.min(10, cell.w / 9)).toFixed(1)}pt">${esc(cell.item.name)}</div>`;
        }
        done++;
        setProgress(done, items.length, `인쇄 준비 중 ${done} / ${items.length}`);
      }
      html += '</div>';
    }
    html += '</body></html>';
    setProgress(items.length, items.length, '인쇄 창을 여는 중…');
    await printHtml(html);
    setBusy(false);
    closeDialog();
    window.__printedPages = L.pages.length;
  } catch (err) {
    setBusy(false); setProgress(null);
    toast('인쇄 실패: ' + esc(err.message || err), { error: true });
    console.error(err);
  }
}


// 인쇄용 문서를 보이지 않는 프레임에 넣고 인쇄 창을 연다
let printFrame = null;
async function printHtml(html) {
  if (printFrame) printFrame.remove();
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(f);
  printFrame = f;
  await new Promise((r) => { f.onload = r; f.srcdoc = html; });
  const doc = f.contentDocument;
  await Promise.all(Array.from(doc.images).map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; }))));
  window.__printDoc = doc;
  if (window.__noPrintDialog) return;
  f.contentWindow.focus();
  f.contentWindow.print();
}

// ---------------- 상단 툴바 ----------------
async function pickFolder() { const p = await api.pickFolder(); if (p) openFolder(p); }
async function goUp() { if (!state.folder) return; const p = await api.parentDir(state.folder); if (p) openFolder(p); }

$('#btnOpen').onclick = pickFolder;
$('#btnUp').onclick = goUp;
$('#btnRefresh').onclick = () => { openFolder(state.folder); refreshTreeNode(state.folder); };
$('#btnFav').onclick = () => toggleFav();
$('#pathBar').addEventListener('keydown', (e) => { if (e.key === 'Enter') { openFolder(e.target.value.trim()); } });
$('#search').addEventListener('input', (e) => { state.query = e.target.value; state.selected.clear(); state.focus = -1; applyView(); });
$('#sortBy').addEventListener('change', (e) => { state.sortBy = e.target.value; store.set('sortBy', state.sortBy); applyView(); });
$('#btnSortDir').onclick = () => { state.sortAsc = !state.sortAsc; $('#btnSortDir').textContent = state.sortAsc ? '↑' : '↓'; store.set('sortAsc', state.sortAsc); applyView(); };
$('#thumbSize').addEventListener('input', (e) => { document.documentElement.style.setProperty('--ts', e.target.value + 'px'); store.set('thumbSize', +e.target.value); });
$('#chkRecursive').addEventListener('change', (e) => { state.recursive = e.target.checked; openFolder(state.folder); });
$('#btnSelAll').onclick = selectAll;
$('#btnSelNone').onclick = selectNone;
$('#btnSelInvert').onclick = selectInvert;
$('#btnPpt').onclick = () => openDialog('ppt');
$('#btnPrint').onclick = () => openDialog('print');
gridWrap.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const s = $('#thumbSize');
  s.value = Math.max(80, Math.min(320, +s.value + (e.deltaY < 0 ? 20 : -20)));
  s.dispatchEvent(new Event('input'));
}, { passive: false });

// 끌어다 놓기 (폴더 또는 이미지)
api.onDrop(async (paths) => {
  if (performance.now() < dragOutUntil) return; // 방금 우리 창에서 끌어 나간 파일
  const p = paths[0];
  if (!p) return;
  if (POP) { popOpen(paths); return; }
  const res = await api.listDir(p, { imagesOnly: true });
  if (!res.error) openFolder(p);
  else openFile(p);
}, (on) => gridWrap.classList.toggle('dragover', on && performance.now() >= dragOutUntil));

// 이미지 파일 하나 열기 (더블클릭 실행 / 끌어다 놓기)
async function openFile(p) {
  if (extOf(p) === 'sref') { api.openBoard([], p); return; }
  const name = baseName(p);
  const tmp = { name, path: p, ext: extOf(name), url: imgUrl(p), size: 0, mtime: 0 };
  openViewerWithItems([tmp], 0);
  const parent = await api.parentDir(p);
  if (!parent) return;
  await openFolder(parent, p, { keepViewer: true });
  // 폴더를 다 읽으면 뷰어 목록을 폴더 전체로 바꿔서 ←/→로 넘길 수 있게
  if (viewerOpen() && V.list.length === 1 && V.list[0] === tmp) {
    const i = state.view.findIndex((x) => x.path === p);
    if (i >= 0) {
      V.list = state.view; V.selOnly = false;
      const p0 = V.panes[0];
      if (V.n === 1 && p0 && p0.item === tmp && p0.nw) {
        // 이미 보이고 있으면 그대로 두고 목록만 바꾼다
        V.idx = i; p0.item = state.view[i];
        Object.assign(state.view[i], { w: tmp.w, h: tmp.h });
        updatePaneCheck(p0);
        updateViewerTexts();
      } else {
        // 아직 읽는 중이었으면 새 목록 기준으로 다시 띄운다
        showPage(i);
      }
    }
  }
}

$('#btnDefault').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect(), on = !!store.get('openNewWin', false);
  renderMenu(r.left, r.bottom + 4, [
    ['Sweet picView를 기본 뷰어로…', '', openDefaultApps],
    null,
    [(on ? '✓ ' : '　') + '탐색기에서 열면 새 창으로', '', () => { store.set('openNewWin', !on); api.setOpenMode(!on).catch(() => {}); toast(!on ? '탐색기에서 더블클릭하면 새 뷰어 창으로 엽니다.' : '탐색기에서 더블클릭하면 메인 창에서 엽니다 (새 창은 Shift+더블클릭).'); }]
  ]);
};
function openDefaultApps() {
  api.openDefaultApps().catch(() => {});
  toast('Windows 설정의 <b>기본 앱</b> 창이 열립니다.<br>검색창에 <b>Sweet picView</b>를 입력해 누르고, .jpg · .png 등 사진 형식을 <b>Sweet picView</b>로 바꿔 주세요.', { ms: 15000 });
}
document.querySelectorAll('.seg-b').forEach((b) => {
  b.onclick = () => {
    const first = state.view.findIndex((x) => state.selected.has(x.path));
    openViewer(first, { n: +b.dataset.view, selOnly: true });
  };
});

// ---------------- 시작 ----------------
(async function init() {
  if (POP) return popInit();
  const ts = store.get('thumbSize', 160);
  $('#thumbSize').value = ts; document.documentElement.style.setProperty('--ts', ts + 'px');
  state.sortBy = store.get('sortBy', 'name'); $('#sortBy').value = state.sortBy;
  state.sortAsc = store.get('sortAsc', true); $('#btnSortDir').textContent = state.sortAsc ? '↑' : '↓';
  api.onOpenFile((p) => openFile(p));
  api.setOpenMode(!!store.get('openNewWin', false)).catch(() => {});
  buildTree(); // 드라이브 목록은 기다리지 않고 따로 그린다 (열린 폴더 펼치기가 이걸 기다림)
  const launch = await api.getLaunchPath();
  if (launch) {
    // 이미지를 더블클릭해서 실행한 경우: 바로 뷰어부터 띄운다
    const res = await api.listDir(launch, { imagesOnly: true });
    if (res.error) openFile(launch); else openFolder(launch);
  } else {
    const last = store.get('lastFolder', null);
    if (last) {
      const res = await api.listDir(last, { imagesOnly: true });
      if (!res.error) openFolder(last);
    }
  }
  $('#btnDefault').classList.toggle('hidden', !api.isWindows);
  updateStatus();
})();

// ---------------- 1.12 새 뷰어 창 ----------------
// 메인: 보고 있는 이미지(뷰어) 또는 선택한 것(여러 장이면 그 묶음)·포커스 이미지를 새 창으로
function openInNewWindow() {
  let files = [];
  if (viewerOpen()) { const it = activeItem(); if (it) files = [it.path]; }
  else {
    const sel = selectedItems();
    const cur = state.view[state.focus];
    files = sel.length > 1 && (!cur || state.selected.has(cur.path)) ? sel.map((x) => x.path) : cur ? [cur.path] : sel.map((x) => x.path);
  }
  if (!files.length) { toast('먼저 이미지를 고르세요.', { error: true }); return; }
  api.openPop(files).catch((e) => toast('새 창을 열지 못했습니다: ' + esc(String(e)), { error: true }));
}
// 뷰어 안 오른쪽 클릭
$('#vStage').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const p = paneAt(e.clientX, e.clientY); if (p && p.item) { const k = V.panes.indexOf(p); if (k >= 0 && k !== V.active) { V.active = k; markActive(); updateViewerTexts(); } }
  const it = activeItem(); if (!it) return;
  renderMenu(e.clientX, e.clientY, [
    ['새 창에서 보기', 'Ctrl+Shift+Enter', openInNewWindow],
    null,
    ['기본 프로그램으로 열기', '', () => api.openPath(it.path)],
    ['탐색기에서 위치 열기', '', () => api.showInFolder(it.path)]
  ]);
});
const fileItem = (p) => { const name = baseName(p); return { name, path: p, ext: extOf(name), url: imgUrl(p), size: 0, mtime: 0 }; };
// 뷰어 창: 파일 하나면 그 폴더를 ←/→로, 여러 개면 그 묶음만
async function popOpen(files) {
  files = (files || []).filter((p) => extOf(p) !== 'sref');
  if (!files.length) return;
  if (files.length > 1) {
    const items = files.map(fileItem).sort((a, b) => collator.compare(a.name, b.name));
    openViewerWithItems(items, 0);
    $('#vPop').title = `고른 ${items.length}장`;
    return;
  }
  const p = files[0];
  const tmp = fileItem(p);
  openViewerWithItems([tmp], 0);
  const parent = await api.parentDir(p);
  if (!parent) return;
  const res = await api.listDir(parent, { imagesOnly: true });
  if (res.error || !viewerOpen() || V.list.length !== 1 || V.list[0] !== tmp) return;
  const items = sortItems(res.images.map((it) => ({ ...it, ext: extOf(it.name), url: imgUrl(it.path) + '?v=' + Math.round(it.mtime || 0) })));
  const i = items.findIndex((x) => x.path === p);
  if (i < 0) return;
  V.list = items;
  const p0 = V.panes[0];
  if (V.n === 1 && p0 && p0.item === tmp && p0.nw) { V.idx = i; Object.assign(items[i], { w: tmp.w, h: tmp.h }); p0.item = items[i]; updateViewerTexts(); }
  else showPage(i);
}
async function popInit() {
  document.body.classList.add('pop');
  const info = await api.popTake().catch(() => null);
  const n = info ? info.n : 2;
  const col = '#' + ((info ? info.color : 0xE67E22) >>> 0).toString(16).padStart(6, '0');
  document.documentElement.style.setProperty('--pop', col);
  $('#vPop').textContent = `뷰어 ${n}`;
  $('#vPop').classList.remove('hidden');
  api.onPopFiles((files) => popOpen(files));
  if (info && info.files.length) popOpen(info.files);
  else { openViewerWithItems([], 0); }
}

// ---------------- 1.12 보고 있는 이미지가 바뀌면 다시 읽기 ----------------
// 1초마다 띄운 파일의 크기·수정 시각만 확인(내용은 안 읽음). 창이 최소화되면 쉼. 확대·위치는 크기가 같으면 그대로
let stampBusy = false;
async function checkStamps() {
  if (stampBusy || document.hidden || !viewerOpen()) return;
  stampBusy = true;
  try {
    for (const p of V.panes) {
      const it = p.item;
      if (!it || !it.path) continue;
      const s = await api.fileStamp(it.path).catch(() => null);
      if (!s || p.item !== it) continue;
      const k = s[0] + ':' + s[1];
      if (p.stamp == null) { p.stamp = k; continue; }
      if (k !== p.stamp) { p.stamp = k; reloadPane(p, it, s); }
    }
  } finally { stampBusy = false; }
}
function reloadPane(p, it, s) {
  it.size = s[0]; it.mtime = s[1];
  it.url = imgUrl(it.path) + '?v=' + Math.round(s[1]);
  // 이 파일의 화면 쪽 캐시 비우기 (Rust 쪽 변환·썸네일·EXR 캐시는 수정 시각으로 저절로 새로)
  const t = thumbCache.get(it.path); if (t && t.url.startsWith('blob:')) URL.revokeObjectURL(t.url);
  thumbCache.delete(it.path);
  for (const k of [...rotThumbCache.keys()]) if (k.startsWith(it.path + '|')) rotThumbCache.delete(k);
  exrLayerCache.delete(it.path);
  for (const [k, u] of [...exrImgCache]) if (k.startsWith(it.path + '|')) { if (String(u).startsWith('blob:')) URL.revokeObjectURL(u); exrImgCache.delete(k); }
  for (const q of V.panes) if (q.item === it) loadPane(q, it, { z: q.z, tx: q.tx, ty: q.ty, isFit: q.isFit, nw: q.nw, nh: q.nh });
  if (V.info) renderInfo();
  // 메인 창 격자의 그 칸 썸네일도
  if (!POP) {
    const i = state.view.indexOf(it), tile = i >= 0 ? tileAt(i) : null;
    if (tile && tile.dataset.path === it.path) makeThumb(it).then((t2) => fillTile(tile, it, t2)).catch(() => {});
  }
  toast(`바뀐 파일을 다시 읽었습니다: ${esc(it.name)}`, { ms: 1500 });
}
setInterval(checkStamps, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkStamps(); });

// 테스트/디버그용 접근자
window.__pv = { state, V, openFolder, openFile, selectAll, selectRange, openDialog, doExportPpt, doPrint, dlg, syncDialog, openViewer, closeViewer, viewerAction };
