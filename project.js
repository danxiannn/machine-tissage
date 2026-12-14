// ===================== 工程文件：保存 / 打开（类似 PS 的 .psd 存档）=====================
// 工程文件是一个很小的 .json：所有设置、手画的形状、手动改过的内容、关键帧、每一层序列的帧顺序、
// 用到的素材的“文件名 + 大小”。素材图片本身不放进去；打开工程时选一次素材所在的文件夹，按文件名自动对上。
// 视频 / GIF 会记下抽帧的参数，打开时用原视频重新抽一遍，再按存档的顺序排好。

const PROJ_VER = 1;
const PROJ = { handle: null, name: '', data: null, openHandle: null };
const FS_API = typeof window.showOpenFilePicker === 'function' && typeof window.showDirectoryPicker === 'function';
const pmsg = t => { $('projMsg').textContent = t || ''; };

// ---------- 保存 ----------
function projectData() {
  const s = snapshot(), L = {};
  for (const k in s.L) { const { img, ...rest } = s.L[k]; L[k] = rest; }
  const files = {};
  ['A', 'B', 'C', 'D'].forEach(k => { const f = layers[k].file; files[k] = (f && !seq[k]) ? { n: f.name, s: f.size } : null; });
  const seqs = {};
  SQK.forEach(k => {
    const q = seq[k];
    seqs[k] = q ? { kind: q.kind, name: q.name, fps: q.fps, fpsLinked: q.fpsLinked, src: q.src || null,
      items: q.items.map(it => it.v !== undefined ? { v: it.v } : { n: it.b.name, s: it.b.size }) } : null;
  });
  return { app: 'weave-machine', ver: PROJ_VER, build: BUILD, savedAt: new Date().toISOString(),
    state: { inputs: s.inputs, L, names: s.names, tile: s.tile, shapes: s.shapes, extra: s.extra },
    files, seqs, tl: { frame: TL.frame, countAuto: TL.countAuto } };
}
async function saveProject(as) {
  if (PROJ.partial) as = true;                              // 有素材没找到时，不覆盖原工程文件，只能另存
  const text = JSON.stringify(projectData());
  try {
    if (typeof window.showSaveFilePicker === 'function') {
      if (as || !PROJ.handle) PROJ.handle = await showSaveFilePicker({
        suggestedName: PROJ.name || 'weave-project.weave.json',
        types: [{ description: 'Weave Machine project', accept: { 'application/json': ['.json'] } }] });
      const w = await PROJ.handle.createWritable(); await w.write(text); await w.close();
      PROJ.name = PROJ.handle.name; PROJ.dirty = false; PROJ.partial = false;
      pmsg(tr('Saved: ', '已保存：') + PROJ.name + ' · ' + new Date().toLocaleTimeString());
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = PROJ.name || 'weave-project.weave.json'; a.click(); PROJ.dirty = false;
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      pmsg(tr('Downloaded the project file.', '已下载工程文件。'));
    }
  } catch (e) { if (e.name !== 'AbortError') pmsg(tr('Save failed: ', '保存失败：') + (e.message || e)); }
}
$('projSave').addEventListener('click', () => saveProject(false));
$('projSaveAs').addEventListener('click', () => saveProject(true));
document.addEventListener('keydown', e => {                                   // Cmd/Ctrl + S = 保存工程
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(false); }
});

// ---------- 打开 ----------
async function openProjectFile() {
  try {
    let text;
    if (FS_API) {
      const [h] = await showOpenFilePicker({ types: [{ description: 'Weave Machine project', accept: { 'application/json': ['.json'] } }] });
      text = await (await h.getFile()).text(); PROJ.handle = h; PROJ.name = h.name;
      try { await h.requestPermission({ mode: 'readwrite' }); } catch (e) {}       // 先要好写入权限，之后才能自动保存
    } else {
      text = await new Promise((res, rej) => {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
        inp.onchange = async () => { const f = inp.files[0]; if (!f) return rej({ name: 'AbortError' }); PROJ.name = f.name; res(await f.text()); };
        inp.click();
      });
    }
    const data = JSON.parse(text);
    if (data.app !== 'weave-machine') throw new Error(tr('This is not a Weave Machine project file.', '这不是 Weave Machine 的工程文件。'));
    if (data.ver > PROJ_VER) throw new Error(tr('This project was saved by a newer version. Update the tool first.', '这个工程是更新的版本保存的，请先更新工具。'));
    PROJ.data = data; PROJ.map = new Map(); PROJ.triedSaved = false;
    const need = projectNeeds(data);
    if (!need) { await applyProject(data, null); return; }
    showMissing(projectRefs(data).map(r => r.n), true);
  } catch (e) { if (e.name !== 'AbortError') pmsg(tr('Could not open: ', '打开失败：') + (e.message || e)); }
}
$('projOpen').addEventListener('click', openProjectFile);
function projectNeeds(d) {
  let n = 0;
  ['A', 'B', 'C', 'D'].forEach(k => { if (d.files && d.files[k]) n++; });
  SQK.forEach(k => { const m = d.seqs && d.seqs[k]; if (!m) return; if (m.src) n++; m.items.forEach(r => { if (r.v === undefined) n++; }); });
  return n;
}
async function scanDir(handle, map, depth) {
  for await (const [name, h] of handle.entries()) {
    if (name.startsWith('.')) continue;
    if (h.kind === 'file') { const key = name; (map.get(key) || map.set(key, []).get(key)).push(h); }
    else if (depth < 8) await scanDir(h, map, depth + 1);
  }
}
// 素材可以分在好几个文件夹里：每选一个就把找到的并进来，直到找全，或者你点“用已找到的打开”
function projectRefs(d) {
  const r = [];
  ['A', 'B', 'C', 'D'].forEach(k => { if (d.files && d.files[k]) r.push(d.files[k]); });
  SQK.forEach(k => { const m = d.seqs && d.seqs[k]; if (!m) return; if (m.src) r.push({ n: m.src.name, s: m.src.size }); m.items.forEach(x => { if (x.v === undefined) r.push(x); }); });
  return r;
}
async function findIn(map, ref) {
  const hs = map.get(ref.n); if (!hs) return null;
  for (const h of hs) { const f = await h.getFile(); if (f.size === ref.s) return f; }
  return null;
}
async function missingRefs(d, map) {
  const out = [], seen = new Set();
  for (const r of projectRefs(d)) { const key = r.n + '|' + r.s; if (seen.has(key)) continue; seen.add(key); if (!(await findIn(map, r))) out.push(r.n); }
  return out;
}
// 记住选过的文件夹，下次打开工程时先自动找
function dirDB() { return new Promise((res, rej) => { const q = indexedDB.open('wm-proj', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function dirsGet() { try { const db = await dirDB(); return await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('dirs'); q.onsuccess = () => r(q.result || []); q.onerror = () => r([]); }); } catch (e) { return []; } }
async function dirsSet(list) { try { const db = await dirDB(); db.transaction('kv', 'readwrite').objectStore('kv').put(list.slice(-8), 'dirs'); } catch (e) {} }
async function scanFolderTo(handle) { const m = new Map(); await scanDir(handle, m, 0); for (const [k, v] of m) (PROJ.map.get(k) || PROJ.map.set(k, []).get(k)).push(...v); }

async function chooseFolder() {
  $('projBar').hidden = true;
  try {
    if (FS_API) {
      if (!PROJ.triedSaved) {                                                  // 第一次点：先试上次用过的文件夹
        PROJ.triedSaved = true;
        const old = await dirsGet();
        if (old.length) {
          pmsg(tr('Looking in the folders used before…', '先在用过的文件夹里找…'));
          for (const h of old) { try { if ((await h.requestPermission({ mode: 'read' })) === 'granted') await scanFolderTo(h); } catch (e) {} }
          const miss0 = await missingRefs(PROJ.data, PROJ.map);
          if (!miss0.length) { await applyProject(PROJ.data, PROJ.map); return; }
          showMissing(miss0, false); return;
        }
      }
      const dir = await showDirectoryPicker();
      pmsg(tr('Scanning the folder…', '正在查找素材…'));
      await scanFolderTo(dir);
      const saved = await dirsGet(); 
      const dup = []; for (const h of saved) { try { if (await h.isSameEntry(dir)) dup.push(1); } catch (e) {} }
      if (!dup.length) await dirsSet(saved.concat([dir]));
    } else {
      await new Promise(res => {
        const inp = document.createElement('input'); inp.type = 'file'; inp.webkitdirectory = true;
        inp.onchange = () => { [...inp.files].forEach(f => (PROJ.map.get(f.name) || PROJ.map.set(f.name, []).get(f.name)).push({ getFile: async () => f })); res(); };
        inp.click();
      });
    }
    const miss = await missingRefs(PROJ.data, PROJ.map);
    if (!miss.length) await applyProject(PROJ.data, PROJ.map); else showMissing(miss, false);
  } catch (e) { $('projBar').hidden = false; if (e.name !== 'AbortError') pmsg(tr('Could not open: ', '打开失败：') + (e.message || e)); }
}
function showMissing(miss, first) {
  const total = new Set(projectRefs(PROJ.data).map(r => r.n + '|' + r.s)).size;
  $('projBarText').textContent = first ? tr(`Choose the folder with the source files. ${total} files needed.`, `选素材所在的文件夹。共需要 ${total} 个文件。`)
    : tr(`${miss.length} of ${total} files not found yet: ${miss.slice(0, 4).join(', ')}${miss.length > 4 ? '…' : ''}. Add another folder.`, `还差 ${miss.length} 个，共 ${total} 个：${miss.slice(0, 4).join('、')}${miss.length > 4 ? '…' : ''}。再选一个文件夹。`);
  $('projChoose').textContent = first ? tr('Choose source folder…', '选择素材文件夹…') : tr('Add another folder…', '再选一个文件夹…');
  $('projSkip').textContent = tr('Open with what was found', '用已找到的打开');
  $('projBar').hidden = false; pmsg('');
}
$('projChoose').addEventListener('click', chooseFolder);
$('projSkip').addEventListener('click', async () => { $('projBar').hidden = true; await applyProject(PROJ.data, PROJ.map); });

async function applyProject(data, map) {
  loadingProj = true;
  try { await applyProjectInner(data, map); } finally { loadingProj = false; PROJ.dirty = false; }
}
async function applyProjectInner(data, map) {
  stopPlay();
  const missing = [];
  const find = async ref => {                                                  // 按 文件名 + 大小 找；同名多个时优先大小一致的
    const hs = map && map.get(ref.n); if (!hs) return null;
    for (const h of hs) { const f = await h.getFile(); if (f.size === ref.s) return f; }
    return null;
  };
  const st = data.state, imgs = {};
  SQK.forEach(k => { if (seq[k]) { clearCache(k); seq[k] = null; $('sq' + k).hidden = true; } });
  ['A', 'B', 'C', 'D'].forEach(k => { layers[k].file = null; });
  for (const k of ['A', 'B', 'C', 'D']) {                                      // 单张图片
    const ref = data.files && data.files[k]; if (!ref) continue;
    pmsg(tr(`Loading ${ref.n}…`, `正在载入 ${ref.n}…`));
    const f = await find(ref);
    if (f) { imgs[k] = await loadBlobImage(f); layers[k].file = f; } else missing.push(ref.n);
  }
  for (const k of SQK) {                                                       // 帧序列
    const m = data.seqs && data.seqs[k]; if (!m) continue;
    let pool = null;
    if (m.src) {
      const f = await find({ n: m.src.name, s: m.src.size });
      if (!f) missing.push(m.src.name);
      else if (m.src.kind === 'gif') { const g = await decodeGif(f); pool = g ? g.items : null; }
      else pool = await extractVideoFile(f, m.src.a, m.src.fps, m.src.n);
    }
    const items = [];
    for (const r of m.items) {
      if (r.v !== undefined) { if (pool && pool[r.v]) items.push({ b: pool[r.v], t: null, u: ++itemUid, v: r.v }); }
      else { const f = await find(r); if (f) items.push({ b: f, t: null, u: ++itemUid }); else missing.push(r.n); }
    }
    if (!items.length) continue;
    seq[k] = { kind: m.kind, name: m.name, fps: m.fps, fpsLinked: m.fpsLinked, src: m.src || undefined, items };
    $('sq' + k).hidden = false;
  }
  const L = {};
  for (const k in st.L) L[k] = { ...st.L[k], img: imgs[k] || null };
  FS.k = SQK.find(k => seq[k]) || 'A'; FS.sel = 0;
  TL.frame = (data.tl && data.tl.frame) || 0; TL.countAuto = data.tl ? !!data.tl.countAuto : true;
  restore({ inputs: st.inputs, L, names: st.names, tile: st.tile, shapes: st.shapes, extra: st.extra });
  SQK.forEach(k => { if (seq[k]) seqLabel(k); });
  renderStrip();
  hist.length = 0; hpos = -1;
  pushHistory('Opened project');
  if (typeof sessionReady !== 'undefined') { $('restoreBar').hidden = true; sessionReady = true; }
  const uniq = [...new Set(missing)];
  PROJ.partial = uniq.length > 0;                           // 缺文件的工程不自动保存，免得把缺的帧写没了
  pmsg(uniq.length ? tr(`Opened. ${uniq.length} file(s) not found: ${uniq.slice(0, 5).join(', ')}${uniq.length > 5 ? '…' : ''}`, `已打开。${uniq.length} 个文件没找到：${uniq.slice(0, 5).join('、')}${uniq.length > 5 ? '…' : ''}。不会自动保存，要保存请点另存为。`)
                   : tr('Opened ', '已打开 ') + PROJ.name);
}


// ---------- 自动保存 / 未保存提醒 ----------
// 有了工程文件（保存过一次，或者是打开的）之后，每次改动 3 秒后自动写回这个文件；没有文件时，只提醒“还没保存”。
PROJ.dirty = false;
let autoTimer = 0, loadingProj = false;
async function autoSave() {
  if (!PROJ.handle || PROJ.partial || !$('projAuto').checked) return;
  try {
    const w = await PROJ.handle.createWritable(); await w.write(JSON.stringify(projectData())); await w.close();
    PROJ.dirty = false; pmsg(tr('Autosaved: ', '已自动保存：') + PROJ.name + ' · ' + new Date().toLocaleTimeString());
  } catch (e) { pmsg(tr('Autosave failed (click Save project once): ', '自动保存失败，请点保存工程：') + (e.message || e)); }
}
function markDirty() {
  if (loadingProj || (typeof hist !== 'undefined' && hist.length < 2 && !PROJ.handle)) return;      // 刚打开页面的第一条历史不算“改动”
  PROJ.dirty = true;
  if (PROJ.handle && $('projAuto').checked) { clearTimeout(autoTimer); autoTimer = setTimeout(autoSave, 3000); }
  else pmsg(PROJ.handle ? tr('● Unsaved changes', '● 未保存') : tr('● Not saved to a project file yet — click “Save project”', '● 还没保存成工程文件'));
}
const _pushHistory = pushHistory;
pushHistory = function (...a) { const r = _pushHistory.apply(this, a); markDirty(); return r; };
window.addEventListener('beforeunload', e => { if (PROJ.dirty) { e.preventDefault(); e.returnValue = ''; } });
