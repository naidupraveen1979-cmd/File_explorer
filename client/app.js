/* Smart Student Workspace: file explorer, viewer/annotator, notes, quiz maker, classroom rooms.
   Everything is stored locally in IndexedDB. The optional room server only relays messages. */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

/* ---------- storage (IndexedDB) ---------- */
let db;
const openDB = () => new Promise((res, rej) => {
  const r = indexedDB.open('smart-student-workspace', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('files', { keyPath: 'id' });
    d.createObjectStore('notes', { keyPath: 'id' });
    d.createObjectStore('annots');
    d.createObjectStore('meta');
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const store = (s, mode = 'readonly') => db.transaction(s, mode).objectStore(s);
const dbAll = s => req(store(s).getAll());
const dbGet = (s, k) => req(store(s).get(k));
const dbPut = (s, v, k) => req(store(s, 'readwrite').put(v, k));
const dbDel = (s, k) => req(store(s, 'readwrite').delete(k));

/* ---------- state ---------- */
const state = {
  files: [], folders: new Set(), notes: [],
  cur: null, page: 1, count: 1, zoom: 1, tool: 'none', color: '#d12f4a',
  strokes: [], pdf: null, slides: null, img: null, kind: null,
  ws: null, room: null, name: '', chat: [], members: []
};
const KIND = { pdf: 'pdf', pptx: 'pptx', ppt: 'ppt', jpg: 'img', jpeg: 'img', png: 'img', gif: 'img', webp: 'img', txt: 'txt', md: 'txt' };
const kindOf = name => KIND[(name.split('.').pop() || '').toLowerCase()] || null;
const kindLabel = k => ({ pdf: 'PDF', pptx: 'Slides', ppt: 'PPT', img: 'Image', txt: 'Text' }[k] || '');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.id); toast.id = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- file manager ---------- */
async function addFile(file, path) {
  const kind = kindOf(file.name);
  if (!kind) return false;
  path = (path || file.name).replace(/^\/+/, '');
  const existing = state.files.find(f => f.path === path);
  const rec = {
    id: existing ? existing.id : uid(), name: file.name, path, kind,
    size: file.size, mtime: file.lastModified || Date.now(), blob: file
  };
  await dbPut('files', rec);
  if (existing) Object.assign(existing, rec); else state.files.push(rec);
  return true;
}

async function addMany(entries) { // entries: [{file, path}]
  let n = 0;
  for (const e of entries) if (await addFile(e.file, e.path)) n++;
  renderTree();
  toast(n ? `Added ${n} file${n > 1 ? 's' : ''}` : 'No supported files found (PDF, PPTX, JPG, PNG, TXT, MD).');
}

async function walkDir(handle, prefix, out) {
  for await (const [name, h] of handle.entries()) {
    if (h.kind === 'directory') await walkDir(h, `${prefix}${name}/`, out);
    else if (kindOf(name)) out.push({ file: await h.getFile(), path: `${prefix}${name}` });
  }
}

async function openFolder() {
  if (window.showDirectoryPicker) {
    try {
      const dir = await window.showDirectoryPicker();
      const out = []; await walkDir(dir, `${dir.name}/`, out);
      await addMany(out);
    } catch (e) { if (e.name !== 'AbortError') toast('Could not open that folder.'); }
  } else $('#dirInput').click(); // Firefox/Safari fallback
}

async function saveFolders() { await dbPut('meta', [...state.folders], 'folders'); }

function buildTree(list) {
  const root = { dirs: {}, files: [] };
  const ensure = parts => parts.reduce((n, p) => (n.dirs[p] ??= { dirs: {}, files: [] }), root);
  for (const f of list) { const parts = f.path.split('/'); parts.pop(); ensure(parts).files.push(f); }
  for (const d of state.folders) ensure(d.split('/'));
  return root;
}

const sorters = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
  date: (a, b) => b.mtime - a.mtime,
  size: (a, b) => b.size - a.size
};

function fileButton(f) {
  const b = document.createElement('button');
  b.className = 'file';
  b.setAttribute('aria-current', state.cur && state.cur.id === f.id ? 'true' : 'false');
  const n = document.createElement('span'); n.className = 'name'; n.textContent = f.name; n.title = f.path;
  const k = document.createElement('span'); k.className = 'kind'; k.textContent = kindLabel(f.kind);
  b.append(n, k);
  b.onclick = () => openFile(f);
  return b;
}

function renderNode(node, name, open) {
  const d = document.createElement('details'); d.open = open;
  const s = document.createElement('summary'); s.textContent = name; d.append(s);
  Object.keys(node.dirs).sort().forEach(k => d.append(renderNode(node.dirs[k], k, false)));
  node.files.sort(sorters[$('#sortBy').value]).forEach(f => d.append(fileButton(f)));
  return d;
}

function renderTree() {
  const tree = $('#tree'); tree.replaceChildren();
  const q = $('#search').value.trim().toLowerCase();
  const tf = $('#typeFilter').value;
  if (!state.files.length && !state.folders.size) {
    tree.innerHTML = '<p class="hint">No files yet. Use Open folder or Add files.</p>'; return;
  }
  if (q || tf) {
    const hits = state.files.filter(f => (!tf || f.kind === tf) && (!q || f.path.toLowerCase().includes(q)))
      .sort(sorters[$('#sortBy').value]);
    const h = document.createElement('div'); h.className = 'result-head'; h.textContent = `Files (${hits.length})`;
    tree.append(h); hits.forEach(f => tree.append(fileButton(f)));
    if (q) {
      const nh = state.notes.filter(n => (n.text + ' ' + (n.tags || []).join(' ')).toLowerCase().includes(q));
      const h2 = document.createElement('div'); h2.className = 'result-head'; h2.textContent = `Notes (${nh.length})`;
      tree.append(h2);
      nh.forEach(n => {
        const f = state.files.find(x => x.id === n.fileId);
        const el = document.createElement('div'); el.className = 'note-hit';
        el.textContent = `${f ? f.name : 'Shared note'}${n.page ? ' p.' + n.page : ''}: ${n.text.slice(0, 90)}`;
        if (f) el.onclick = () => openFile(f, n.page);
        tree.append(el);
      });
    }
    return;
  }
  const root = buildTree(state.files);
  // top-level: files without a folder first, then folders
  root.files.sort(sorters[$('#sortBy').value]).forEach(f => tree.append(fileButton(f)));
  Object.keys(root.dirs).sort().forEach(k => tree.append(renderNode(root.dirs[k], k, true)));
}

async function renameCur() {
  const f = state.cur; if (!f) return;
  const name = prompt('New file name', f.name); if (!name || name === f.name) return;
  const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/') + 1) : '';
  f.name = name; f.path = dir + name; await dbPut('files', f);
  $('#fileTitle').textContent = f.name; renderTree();
}
async function moveCur() {
  const f = state.cur; if (!f) return;
  let dest = prompt('Move to folder (use / for subfolders, empty for top level)', f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '');
  if (dest === null) return;
  dest = dest.trim().replace(/^\/+|\/+$/g, '');
  f.path = (dest ? dest + '/' : '') + f.name; await dbPut('files', f);
  renderTree();
}
async function deleteCur() {
  const f = state.cur; if (!f || !confirm(`Delete "${f.name}" and its annotations and notes from this workspace?`)) return;
  await dbDel('files', f.id);
  for (const key of await req(store('annots').getAllKeys())) if (String(key).startsWith(f.id + ':')) await dbDel('annots', key);
  for (const n of state.notes.filter(n => n.fileId === f.id)) await dbDel('notes', n.id);
  state.notes = state.notes.filter(n => n.fileId !== f.id);
  state.files = state.files.filter(x => x.id !== f.id);
  closeViewer(); renderTree(); renderNotes();
}
async function newFolder() {
  const name = prompt('Folder name (use / for subfolders, e.g. Physics/Unit 2)'); if (!name) return;
  state.folders.add(name.trim().replace(/^\/+|\/+$/g, '')); await saveFolders(); renderTree();
}

/* ---------- viewer ---------- */
const base = $('#base'), overlay = $('#overlay');
const bctx = base.getContext('2d'), octx = overlay.getContext('2d');
const dpr = Math.min(window.devicePixelRatio || 1, 2);
let renderTok = 0, pdfTask = null;

function closeViewer() {
  state.cur = null; $('#toolbar').hidden = true; $('#page').hidden = true; $('#textView').hidden = true; $('#empty').hidden = false;
  renderNotes();
}

async function openFile(f, page = 1) {
  state.cur = f; state.page = page; state.zoom = 1; state.pdf = state.slides = state.img = null; state.kind = f.kind;
  $('#toolbar').hidden = false; $('#empty').hidden = true; $('#fileTitle').textContent = f.name;
  $('#pager').style.visibility = 'visible';
  renderTree();
  try {
    if (f.kind === 'pdf') {
      state.pdf = await pdfjsLib.getDocument({ data: await f.blob.arrayBuffer() }).promise; state.count = state.pdf.numPages;
    } else if (f.kind === 'pptx') {
      state.slides = await loadPptx(f.blob); state.count = state.slides.length || 1;
    } else if (f.kind === 'img') {
      state.img = await loadImage(f.blob); state.count = 1;
    } else if (f.kind === 'txt') {
      state.count = 1; $('#page').hidden = true; $('#textView').hidden = false;
      $('#textView').textContent = await f.blob.text(); $('#pager').style.visibility = 'hidden';
      updateInfo(); renderNotes(); return;
    } else {
      toast('Old .ppt files are not supported. Save the deck as .pptx and add it again.'); closeViewer(); return;
    }
  } catch (e) { console.error(e); toast('Could not open this file. It may be damaged or password protected.'); closeViewer(); return; }
  $('#textView').hidden = true; $('#page').hidden = false;
  state.page = Math.min(Math.max(1, page), state.count);
  await renderPage(); renderNotes();
}

const loadImage = blob => new Promise((res, rej) => {
  const img = new Image(); const url = URL.createObjectURL(blob);
  img.onload = () => res(img); img.onerror = rej; img.src = url;
});

async function loadPptx(blob) {
  const zip = await JSZip.loadAsync(blob);
  const num = n => +n.match(/slide(\d+)\.xml$/)[1];
  const names = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const slides = [];
  for (const n of names) {
    const xml = await zip.file(n).async('string');
    const paras = [...xml.matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g)]
      .map(m => [...m[1].matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)].map(t => dec(t[1])).join('')).filter(s => s.trim());
    slides.push({ title: paras[0] || 'Untitled slide', body: paras.slice(1) });
  }
  return slides;
}

function wrap(ctx, text, x, y, maxW, lh) {
  let line = '';
  for (const w of text.split(' ')) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, y); y += lh; line = w; } else line = t;
  }
  ctx.fillText(line, x, y); return y + lh;
}

function drawSlide(ctx, s, w, h) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ffe45c'; ctx.fillRect(0, 0, w * 0.018, h);
  ctx.fillStyle = '#1b2430'; ctx.textBaseline = 'top';
  const pad = w * 0.07; let y = h * 0.09;
  ctx.font = `700 ${w * 0.05}px "Atkinson Hyperlegible", sans-serif`;
  y = wrap(ctx, s.title, pad, y, w - pad * 2, w * 0.06) + h * 0.04;
  ctx.font = `400 ${w * 0.028}px "Atkinson Hyperlegible", sans-serif`;
  for (const p of s.body) { if (y > h * 0.92) break; y = wrap(ctx, '\u2022 ' + p, pad, y, w - pad * 2, w * 0.038) + h * 0.01; }
}

async function renderPage() {
  const tok = ++renderTok;
  const stage = $('#stage');
  const cssW = Math.max(240, Math.min(stage.clientWidth - 36, 1100) * state.zoom);
  if (pdfTask) { try { pdfTask.cancel(); } catch {} pdfTask = null; }
  if (state.kind === 'pdf') {
    const page = await state.pdf.getPage(state.page);
    if (tok !== renderTok) return;
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (cssW / v1.width) * dpr });
    base.width = vp.width; base.height = vp.height;
    pdfTask = page.render({ canvasContext: bctx, viewport: vp });
    try { await pdfTask.promise; } catch (e) { if (e && e.name === 'RenderingCancelledException') return; throw e; }
  } else if (state.kind === 'img') {
    base.width = cssW * dpr; base.height = cssW * (state.img.height / state.img.width) * dpr;
    bctx.drawImage(state.img, 0, 0, base.width, base.height);
  } else if (state.kind === 'pptx') {
    base.width = cssW * dpr; base.height = cssW * 9 / 16 * dpr;
    drawSlide(bctx, state.slides[state.page - 1] || { title: 'Empty deck', body: [] }, base.width, base.height);
  }
  if (tok !== renderTok) return;
  overlay.width = base.width; overlay.height = base.height;
  for (const c of [base, overlay]) { c.style.width = base.width / dpr + 'px'; c.style.height = base.height / dpr + 'px'; }
  state.strokes = (await dbGet('annots', `${state.cur.id}:${state.page}`)) || [];
  redraw(); updateInfo();
}

function updateInfo() {
  $('#pageInfo').textContent = `${state.page} / ${state.count}`;
  $('#zoomInfo').textContent = Math.round(state.zoom * 100) + '%';
  $('#prev').disabled = state.page <= 1; $('#next').disabled = state.page >= state.count;
}
function go(n) { if (!state.cur || n < 1 || n > state.count) return; state.page = n; renderPage(); renderNotes(); }
function setZoom(z) { state.zoom = Math.min(3, Math.max(0.5, z)); if (state.cur && state.kind !== 'txt') renderPage(); }

/* ---------- annotation ---------- */
function redraw() {
  octx.clearRect(0, 0, overlay.width, overlay.height);
  for (const s of state.strokes) {
    if (!s.pts.length) continue;
    octx.save(); octx.lineCap = octx.lineJoin = 'round';
    octx.strokeStyle = s.tool === 'highlight' ? '#ffe45c' : s.color;
    octx.globalAlpha = s.tool === 'highlight' ? 0.45 : 1;
    octx.lineWidth = (s.tool === 'highlight' ? 18 : 3) * dpr;
    octx.beginPath();
    s.pts.forEach(([x, y], i) => i ? octx.lineTo(x * overlay.width, y * overlay.height) : octx.moveTo(x * overlay.width, y * overlay.height));
    if (s.pts.length === 1) octx.lineTo(s.pts[0][0] * overlay.width + 0.1, s.pts[0][1] * overlay.height);
    octx.stroke(); octx.restore();
  }
}
const saveStrokes = () => dbPut('annots', state.strokes, `${state.cur.id}:${state.page}`);
let drawing = null;
const pos = e => { const r = overlay.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };

function eraseAt(p) {
  const before = state.strokes.length;
  state.strokes = state.strokes.filter(s => !s.pts.some(q => Math.hypot((q[0] - p[0]) * overlay.width, (q[1] - p[1]) * overlay.height) < 14 * dpr));
  if (state.strokes.length !== before) redraw();
}
overlay.addEventListener('pointerdown', e => {
  if (state.tool === 'none' || !state.cur) return;
  overlay.setPointerCapture(e.pointerId);
  const p = pos(e);
  if (state.tool === 'eraser') { drawing = 'erase'; eraseAt(p); return; }
  drawing = { tool: state.tool, color: state.color, pts: [p] }; state.strokes.push(drawing); redraw();
});
overlay.addEventListener('pointermove', e => {
  if (!drawing) return;
  if (drawing === 'erase') return eraseAt(pos(e));
  drawing.pts.push(pos(e)); redraw();
});
const endDraw = () => { if (drawing) { drawing = null; saveStrokes(); } };
overlay.addEventListener('pointerup', endDraw); overlay.addEventListener('pointercancel', endDraw);

function setTool(t) {
  state.tool = t;
  $$('#tools [data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  overlay.className = t === 'none' ? '' : t === 'eraser' ? 'erase' : 'draw';
}

/* ---------- notes ---------- */
function visibleNotes() {
  const tag = $('#tagFilter').value.trim().toLowerCase();
  return state.notes.filter(n => (!state.cur || n.fileId === state.cur.id || (n.shared && n.fileName === state.cur.name))
    && (!tag || (n.tags || []).some(t => t.toLowerCase().includes(tag)))).sort((a, b) => (a.page || 0) - (b.page || 0) || a.ts - b.ts);
}
function renderNotes() {
  const ul = $('#noteList'); ul.replaceChildren();
  $('#noteSave').disabled = !state.cur;
  $('#noteText').placeholder = state.cur ? `Write a note about page ${state.page}` : 'Open a file to write notes';
  const list = visibleNotes();
  if (!list.length) { ul.innerHTML = '<li class="hint">No notes here yet.</li>'; return; }
  for (const n of list) {
    const li = document.createElement('li'); if (n.shared) li.className = 'shared';
    const meta = document.createElement('div'); meta.className = 'meta';
    const chip = document.createElement('button'); chip.className = 'page-chip'; chip.type = 'button';
    chip.textContent = 'Page ' + (n.page || 1); chip.onclick = () => go(n.page || 1);
    meta.append(chip);
    if (n.author) meta.append(document.createTextNode(n.author));
    (n.tags || []).forEach(t => { const s = document.createElement('span'); s.className = 'tag'; s.textContent = t; meta.append(s); });
    if (!n.shared || !n.author) {
      const del = document.createElement('button'); del.className = 'del'; del.type = 'button'; del.textContent = 'Delete';
      del.onclick = async () => { await dbDel('notes', n.id); state.notes = state.notes.filter(x => x.id !== n.id); renderNotes(); };
      meta.append(del);
    }
    const txt = document.createElement('div'); txt.className = 'text'; txt.textContent = n.text;
    li.append(meta, txt); ul.append(li);
  }
}
$('#noteForm').addEventListener('submit', async e => {
  e.preventDefault(); if (!state.cur) return;
  const text = $('#noteText').value.trim(); if (!text) return;
  const tags = $('#noteTags').value.split(',').map(t => t.trim()).filter(Boolean);
  const note = { id: uid(), fileId: state.cur.id, fileName: state.cur.name, page: state.page, text, tags, ts: Date.now() };
  await dbPut('notes', note); state.notes.push(note);
  if ($('#noteShare').checked) {
    if (wsSend({ t: 'note', note })) toast('Shared with the room'); else toast('Saved here. Join a room to share notes.');
  }
  $('#noteText').value = ''; $('#noteTags').value = ''; renderNotes();
});
function download(name, text, type = 'text/markdown') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#exportNotes').onclick = () => {
  const list = state.cur ? visibleNotes() : state.notes;
  if (!list.length) return toast('No notes to export yet.');
  const md = list.map(n => `## ${n.fileName || 'Note'}, page ${n.page || 1}\n${(n.tags || []).length ? 'Tags: ' + n.tags.join(', ') + '\n' : ''}\n${n.text}\n`).join('\n');
  download(`${state.cur ? state.cur.name.replace(/\.[^.]+$/, '') : 'all'}-notes.md`, md);
};

/* ---------- quiz ---------- */
async function extractText(f) {
  if (f.kind === 'txt') return f.blob.text();
  if (f.kind === 'pptx') return (await loadPptx(f.blob)).map(s => [s.title, ...s.body].map(x => /[.!?]$/.test(x) ? x : x + '.').join(' ')).join(' ');
  if (f.kind === 'pdf') {
    const doc = state.cur && state.cur.id === f.id && state.pdf ? state.pdf : await pdfjsLib.getDocument({ data: await f.blob.arrayBuffer() }).promise;
    let out = '';
    for (let i = 1; i <= Math.min(doc.numPages, 80); i++) out += (await (await doc.getPage(i)).getTextContent()).items.map(t => t.str).join(' ') + ' ';
    return out;
  }
  return '';
}
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const STOP = new Set('because between through during before after should would could about their there which where while these those other another without within against around however therefore'.split(' '));
function makeQuiz(text, n = 8) {
  const sents = (text.replace(/\s+/g, ' ').match(/[^.!?]{50,220}[.!?]/g) || []).map(s => s.trim());
  const items = [];
  for (const s of sents) {
    const words = (s.match(/\b[A-Za-z][A-Za-z-]{5,}\b/g) || []).filter(w => !STOP.has(w.toLowerCase()));
    if (!words.length) continue;
    items.push({ s, ans: words.sort((a, b) => b.length - a.length)[0] });
  }
  const pool = [...new Set(items.map(i => i.ans))];
  return shuffle(items).slice(0, n).map(i => {
    const wrong = shuffle(pool.filter(p => p.toLowerCase() !== i.ans.toLowerCase())).slice(0, 3);
    return { q: i.s.replace(i.ans, '_____'), ans: i.ans, opts: shuffle([i.ans, ...wrong]) };
  }).filter(q => q.opts.length >= 3);
}
async function startQuiz() {
  const f = state.cur; if (!f) return;
  toast('Reading the file...');
  const qs = makeQuiz(await extractText(f));
  if (qs.length < 3) return toast('Not enough readable text to build a quiz. Scanned PDFs and image-only slides have no text to use.');
  let i = 0, score = 0;
  $('#quizTitle').textContent = `Quiz: ${f.name}`;
  const body = $('#quizBody'), sc = $('#quizScore');
  const show = () => {
    if (i >= qs.length) { body.innerHTML = `<p class="q">You scored ${score} out of ${qs.length}.</p>`; sc.textContent = ''; return; }
    const q = qs[i]; body.replaceChildren();
    const p = document.createElement('p'); p.className = 'q'; p.textContent = q.q; body.append(p);
    const box = document.createElement('div'); box.className = 'opts';
    q.opts.forEach(o => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = o;
      b.onclick = () => {
        $$('button', box).forEach(x => { x.disabled = true; if (x.textContent === q.ans) x.classList.add('right'); });
        if (o === q.ans) score++; else b.classList.add('wrong');
        sc.textContent = `Question ${i + 1} of ${qs.length}`;
        setTimeout(() => { i++; show(); }, 1100);
      };
      box.append(b);
    });
    body.append(box); sc.textContent = `Question ${i + 1} of ${qs.length}`;
  };
  show(); $('#quizDlg').showModal();
}

/* ---------- rooms (collaboration) ---------- */
function wsSend(msg) { if (state.ws && state.ws.readyState === 1) { state.ws.send(JSON.stringify(msg)); return true; } return false; }
function setRoomUI() {
  const on = !!state.room;
  $('#roomDot').classList.toggle('on', on);
  $('#roomStatus').textContent = on ? `Connected to room "${state.room}".` : 'Not connected. Use Join room to study with classmates.';
  $('#btnRoom').textContent = on ? 'Leave room' : 'Join room';
  const ml = $('#memberList'); ml.replaceChildren();
  state.members.forEach(m => { const li = document.createElement('li'); li.textContent = m; ml.append(li); });
  const cl = $('#chatList'); cl.replaceChildren();
  state.chat.forEach(m => { const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = m.author; li.append(b, document.createTextNode(m.text)); cl.append(li); });
  cl.scrollTop = cl.scrollHeight;
}
function connect(url, room, name) {
  let ws; try { ws = new WebSocket(url); } catch { return toast('That server address is not valid.'); }
  state.ws = ws; state.name = name;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', room, name }));
  ws.onerror = () => toast('Could not reach the room server. Is it running?');
  ws.onclose = () => { if (state.ws === ws) { state.ws = null; state.room = null; state.members = []; setRoomUI(); } };
  ws.onmessage = async ev => {
    const m = JSON.parse(ev.data);
    if (m.t === 'error') toast(m.message);
    else if (m.t === 'joined') {
      state.room = m.room; state.members = m.members; state.chat = m.chat;
      for (const n of m.notes) if (!state.notes.some(x => x.id === n.id)) state.notes.push(n);
      setRoomUI(); renderNotes(); toast('Joined ' + m.room);
    } else if (m.t === 'members') { state.members = m.members; setRoomUI(); }
    else if (m.t === 'note') { if (!state.notes.some(x => x.id === m.note.id)) state.notes.push(m.note); renderNotes(); }
    else if (m.t === 'chat') { state.chat.push(m.msg); setRoomUI(); }
    else if (m.t === 'file') {
      const blob = await (await fetch(`data:${m.mime || 'application/octet-stream'};base64,${m.data}`)).blob();
      const file = new File([blob], m.name, { lastModified: Date.now() });
      await addFile(file, `Shared in ${state.room}/${m.name}`); renderTree(); toast(`${m.author} shared ${m.name}`);
    }
  };
}
function leaveRoom() { if (state.ws) state.ws.close(); state.ws = null; state.room = null; state.members = []; state.chat = []; setRoomUI(); }
async function shareFile() {
  if (!state.cur) return;
  if (!state.room) return toast('Join a room first.');
  if (state.cur.size > 12 * 1024 * 1024) return toast('Files over 12 MB are too large to share.');
  const buf = new Uint8Array(await state.cur.blob.arrayBuffer()); let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  wsSend({ t: 'file', name: state.cur.name, mime: state.cur.blob.type, data: btoa(bin) });
  toast('Shared ' + state.cur.name);
}

/* ---------- wiring ---------- */
function bind() {
  $('#btnFolder').onclick = openFolder;
  $('#btnFiles').onclick = () => $('#fileInput').click();
  $('#btnNewFolder').onclick = newFolder;
  $('#fileInput').onchange = e => { addMany([...e.target.files].map(f => ({ file: f, path: f.name }))); e.target.value = ''; };
  $('#dirInput').onchange = e => { addMany([...e.target.files].map(f => ({ file: f, path: f.webkitRelativePath || f.name }))); e.target.value = ''; };
  ['search', 'typeFilter', 'sortBy'].forEach(id => $('#' + id).addEventListener('input', renderTree));
  $('#prev').onclick = () => go(state.page - 1); $('#next').onclick = () => go(state.page + 1);
  $('#zoomIn').onclick = () => setZoom(state.zoom + 0.25); $('#zoomOut').onclick = () => setZoom(state.zoom - 0.25);
  $$('#tools [data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
  $('#penColor').oninput = e => { state.color = e.target.value; };
  $('#undo').onclick = () => { if (state.strokes.length) { state.strokes.pop(); redraw(); saveStrokes(); } };
  $('#btnQuiz').onclick = startQuiz; $('#btnShare').onclick = shareFile;
  $('#btnRename').onclick = renameCur; $('#btnMove').onclick = moveCur; $('#btnDelete').onclick = deleteCur;
  $('#tagFilter').addEventListener('input', renderNotes);
  document.addEventListener('keydown', e => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') go(state.page + 1);
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(state.page - 1);
  });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => state.cur && state.kind !== 'txt' && renderPage(), 200); });

  // tabs
  const tab = which => {
    $('#tabNotes').setAttribute('aria-selected', String(which === 'notes')); $('#tabRoom').setAttribute('aria-selected', String(which === 'room'));
    $('#panelNotes').hidden = which !== 'notes'; $('#panelRoom').hidden = which !== 'room';
  };
  $('#tabNotes').onclick = () => tab('notes'); $('#tabRoom').onclick = () => tab('room');

  // room dialog
  $('#btnRoom').onclick = () => {
    if (state.room) return leaveRoom();
    $('#roomName').value = localStorage.getItem('ssw-name') || '';
    $('#roomServer').value = location.protocol.startsWith('http') ? location.origin.replace(/^http/, 'ws') : 'ws://localhost:3000';
    $('#roomDlg').showModal();
  };
  $('#roomCancel').onclick = () => $('#roomDlg').close();
  $('#roomForm').onsubmit = e => {
    e.preventDefault();
    localStorage.setItem('ssw-name', $('#roomName').value.trim());
    connect($('#roomServer').value.trim(), $('#roomCode').value.trim(), $('#roomName').value.trim());
    $('#roomDlg').close(); tab('room');
  };
  $('#chatForm').onsubmit = e => { e.preventDefault(); const t = $('#chatText').value.trim(); if (t && wsSend({ t: 'chat', text: t })) $('#chatText').value = ''; };

  // drag and drop
  const ex = $('#explorer');
  ['dragenter', 'dragover'].forEach(ev => ex.addEventListener(ev, e => { e.preventDefault(); ex.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => ex.addEventListener(ev, e => { e.preventDefault(); ex.classList.remove('drag'); }));
  ex.addEventListener('drop', async e => {
    const out = [];
    const walk = async (entry, prefix) => {
      if (entry.isFile) await new Promise(r => entry.file(f => { out.push({ file: f, path: prefix + f.name }); r(); }));
      else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise(r => reader.readEntries(r)); if (!batch.length) break;
          for (const c of batch) await walk(c, prefix + entry.name + '/');
        }
      }
    };
    const items = [...(e.dataTransfer.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (items.length) for (const it of items) await walk(it, ''); else [...e.dataTransfer.files].forEach(f => out.push({ file: f, path: f.name }));
    addMany(out);
  });
}

(async function init() {
  db = await openDB();
  state.files = await dbAll('files'); state.notes = await dbAll('notes');
  state.folders = new Set((await dbGet('meta', 'folders')) || []);
  bind(); renderTree(); renderNotes(); setRoomUI();
})();
