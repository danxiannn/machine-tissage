// ===================== 帧序列 / GIF / 视频 / 时间线 / 逐帧导出 =====================
// 思路：每个图层（A / B / C）可以有一段“帧序列”。当前帧会被放进 layers[k].img，
// 所以后面的调整、格子模式、手工编织、导出都不用改，和单张图片完全一样。
// 序列里的每一帧只以 Blob（文件 / JPEG / PNG）形式存着，用到的时候才解码，内存不会爆。

const seq = { A: null, B: null, C: null };     // { kind, items: [Blob], name, fps, fpsLinked }
const TL = { frame: 0, playing: false, exporting: false, countAuto: true };
const SQK = ['A', 'B', 'C'];
let itemUid = 0;                                  // 每一帧一个编号，用来判断顺序有没有变
const FS = { k: 'A', sel: 0 };                  // 胶片条：当前看哪一层、选中第几帧
const tr = (en, zh) => (typeof lang !== 'undefined' && lang === 'zh') ? zh : en;
const hasSeq = k => !!seq[k];
const tlN = () => Math.max(1, Math.round(+$('tlCount').value) || 1);
const tlFpsV = () => Math.max(1, +$('tlFps').value || 12);
const nextPaint = () => new Promise(r => requestAnimationFrame(() => r()));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const canvasBlob = (cv, type, q) => new Promise(r => cv.toBlob(r, type, q));
const setMsg = t => { $('tlMsg').textContent = t || ''; };

// ---------- 导入入口 ----------
async function importFiles(k, files) {
  stopPlay();
  setMsg('');
  const vids = files.filter(f => f.type.startsWith('video/'));
  const imgs = files.filter(f => f.type.startsWith('image/'));
  try {
    if (k !== 'D' && vids.length) { await prepareVideo(k, vids[0]); return; }
    if (k !== 'D' && imgs.length > 1) {
      imgs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      setSeq(k, { kind: 'images', items: imgs, name: imgs[0].name + ' …', fps: tlFpsV() });
      return;
    }
    const f = imgs[0] || files[0];
    if (k !== 'D' && f.type === 'image/gif' && 'ImageDecoder' in window) {
      const g = await decodeGif(f);
      if (g) { setSeq(k, g); return; }                                  // 只有一帧的 GIF 当普通图片处理
    }
    loadSingle(k, f);
  } catch (err) {
    setMsg(tr('Could not read this file: ', '读不了这个文件：') + (err.message || err));
  }
}

function loadSingle(k, f) {                         // 单张图片：和以前一样
  if (seq[k]) seqClear(k);
  $('name' + k).textContent = f.name;
  const im = new Image();
  im.onload = () => {
    layers[k].img = im; layers[k].file = f;
    adjustLayer(k);
    if (k === 'C' && NO_C.includes($('algo').value)) { $('algo').value = 'threshold'; showAlgoUI(); }
    queueRender();
    pushHistory('Import ' + k);
    if (typeof sessionSaveImage === 'function') sessionSaveImage(k, f);
  };
  im.onerror = () => setMsg(tr('Could not read this image.', '读不了这张图片。'));
  im.src = URL.createObjectURL(f);
}

async function decodeGif(f) {
  const dec = new ImageDecoder({ data: await f.arrayBuffer(), type: 'image/gif' });
  await dec.tracks.ready;
  const n = dec.tracks.selectedTrack.frameCount;
  if (n < 2) { dec.close(); return null; }
  const items = [], cv = document.createElement('canvas'), g = cv.getContext('2d');
  let dur = 0;
  for (let i = 0; i < n; i++) {
    setMsg(tr(`Reading GIF… ${i + 1} / ${n}`, `正在读取 GIF… ${i + 1} / ${n}`));
    const { image } = await dec.decode({ frameIndex: i });
    cv.width = image.displayWidth; cv.height = image.displayHeight;
    g.clearRect(0, 0, cv.width, cv.height); g.drawImage(image, 0, 0);
    dur += (image.duration || 100000) / 1e6;
    image.close();
    items.push(await canvasBlob(cv, 'image/png'));
  }
  dec.close(); setMsg('');
  return { kind: 'gif', items, name: f.name, fps: Math.round(n / Math.max(0.01, dur) * 10) / 10, src: { kind: 'gif', name: f.name, size: f.size } };
}

// ---------- 视频：先读信息，选好起止和抽帧速度，再抽取 ----------
const pendingVid = { k: null, v: null, f: null, cancel: false, busy: false };
async function prepareVideo(k, f) {
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.playsInline = true;
  v.src = URL.createObjectURL(f);
  await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error(tr('this browser cannot play this video format', '浏览器不能播放这种视频格式（试试 mp4 / webm）'))); });
  Object.assign(pendingVid, { k, v, f, cancel: false });
  $('vidTitle').textContent = `${tr('Layer', '图层')} ${k} · ${f.name}`;
  $('vidStart').value = 0; $('vidEnd').value = Math.round(v.duration * 100) / 100;
  $('vidFps').value = Math.min(12, Math.max(1, Math.round(tlFpsV())));
  $('vidPanel').hidden = false;
  $('g-frames').open = true;
  vidInfo();
}
function vidRange() {
  const d = pendingVid.v ? pendingVid.v.duration : 0;
  const a = Math.min(d, Math.max(0, +$('vidStart').value || 0));
  const b = Math.min(d, Math.max(a, +$('vidEnd').value || d));
  const fps = Math.max(0.5, +$('vidFps').value || 12);
  return { a, b, fps, n: Math.max(1, Math.min(1500, Math.floor((b - a) * fps + 1e-6))) };
}
function vidInfo() {
  if (!pendingVid.v) return;
  const { a, b, fps, n } = vidRange(), v = pendingVid.v;
  $('vidInfo').textContent = tr(`${v.videoWidth}×${v.videoHeight}, ${v.duration.toFixed(2)} s → ${n} frames (${a.toFixed(2)}–${b.toFixed(2)} s at ${fps} fps)`,
                                `${v.videoWidth}×${v.videoHeight}，共 ${v.duration.toFixed(2)} 秒 → 抽 ${n} 帧（${a.toFixed(2)}–${b.toFixed(2)} 秒，每秒 ${fps} 帧）`);
}
['vidStart', 'vidEnd', 'vidFps'].forEach(id => $(id).addEventListener('input', vidInfo));
const seekTo = (v, t) => new Promise(res => {
  if (Math.abs(v.currentTime - t) < 1e-4) { res(); return; }
  const done = () => { v.removeEventListener('seeked', done); res(); };
  v.addEventListener('seeked', done); v.currentTime = t;
});
$('vidCancel').addEventListener('click', () => {
  if (pendingVid.busy) { pendingVid.cancel = true; return; }
  $('vidPanel').hidden = true; pendingVid.v = null; setMsg('');
});
$('vidGo').addEventListener('click', async () => {
  if (!pendingVid.v || pendingVid.busy) return;
  const { k, v, f } = pendingVid, { a, fps, n } = vidRange();
  const sc = Math.min(1, 2400 / Math.max(v.videoWidth, v.videoHeight));                // 长边最多 2400 px
  const cv = document.createElement('canvas'); cv.width = Math.round(v.videoWidth * sc); cv.height = Math.round(v.videoHeight * sc);
  const g = cv.getContext('2d'), items = [];
  pendingVid.busy = true; pendingVid.cancel = false; $('vidGo').disabled = true;
  try {
    for (let i = 0; i < n && !pendingVid.cancel; i++) {
      await seekTo(v, Math.min(a + i / fps, Math.max(0, v.duration - 0.001)));
      g.drawImage(v, 0, 0, cv.width, cv.height);
      items.push(await canvasBlob(cv, 'image/jpeg', 0.95));
      setMsg(tr(`Extracting frames… ${i + 1} / ${n}`, `正在抽帧… ${i + 1} / ${n}`));
    }
  } catch (err) { setMsg(tr('Extraction failed: ', '抽帧失败：') + (err.message || err)); }
  pendingVid.busy = false; $('vidGo').disabled = false;
  if (pendingVid.cancel || !items.length) { setMsg(tr('Cancelled.', '已取消。')); pendingVid.cancel = false; return; }
  URL.revokeObjectURL(v.src); pendingVid.v = null; $('vidPanel').hidden = true; setMsg('');
  setSeq(k, { kind: 'video', items, name: f.name, fps, src: { kind: 'video', name: f.name, size: f.size, a, fps, n } });
});

async function extractVideoFile(f, a, fps, n) {          // 工程文件重新打开时，用同样的参数重新抽帧
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = URL.createObjectURL(f);
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('video')); });   // 等第一帧真正解码好，否则第 0 秒会抽到空帧
  const sc = Math.min(1, 2400 / Math.max(v.videoWidth, v.videoHeight));
  const cv = document.createElement('canvas'); cv.width = Math.round(v.videoWidth * sc); cv.height = Math.round(v.videoHeight * sc);
  const g = cv.getContext('2d'), items = [];
  for (let i = 0; i < n; i++) {
    await seekTo(v, Math.min(a + i / fps, Math.max(0, v.duration - 0.001)));
    g.drawImage(v, 0, 0, cv.width, cv.height);
    items.push(await canvasBlob(cv, 'image/jpeg', 0.95));
    setMsg(tr(`Re-extracting video frames… ${i + 1} / ${n}`, `正在重新抽取视频帧… ${i + 1} / ${n}`));
  }
  URL.revokeObjectURL(v.src); setMsg('');
  return items;
}

// ---------- 设置 / 清除一段序列 ----------
function clearCache(k) {
  for (const b of bmpCache[k].values()) if (b !== layers[k].img) b.close();
  bmpCache[k].clear();
}
function delayWarn() {                                  // 延后超过总帧数时提醒
  SQK.forEach(k => {
    const el = $('sqWarn' + k); if (!el) return;
    const off = Math.round(+$('sqOff' + k).value || 0);
    el.textContent = seq[k] && off >= tlN() ? tr(`The delay (${off}) is not shorter than the total frames (${tlN()}), so this layer never starts. Raise “Output frames”.`, `延后（${off}）不小于总帧数（${tlN()}），这一层永远开始不了。把“总帧数”调大。`) : '';
  });
}
function seqLabel(k) {                                // 文件名旁边只显示“N 帧”，完整名字放在鼠标悬停提示里
  const s = seq[k]; if (!s) return;
  $('name' + k).textContent = `${s.items.length} ${tr('frames', '帧')}`; $('name' + k).title = s.name;
  $('sqInfo' + k).textContent = `${s.items.length} ${tr('frames', '帧')} · ${s.kind}`;
}
function seqClear(k) {
  seq[k] = null; clearCache(k);
  $('sq' + k).hidden = true;
  if (FS.k === k) FS.k = SQK.find(x => seq[x]) || 'A';
  syncTimelineUI();
}
function setSeq(k, s) {
  clearCache(k);
  s.items = s.items.map((b, i) => ({ b, t: null, u: ++itemUid, v: s.src ? i : undefined }));        // b = 帧的文件，t = 缩略图，v = 在原视频 / GIF 里是第几帧
  s.fpsLinked = s.kind === 'images';
  seq[k] = s; layers[k].file = null;
  FS.k = k; FS.sel = 0; FS.set = new Set([0]);
  if (k !== 'C') {                                   // A / B 的来源要设为“图片”
    const sel = document.querySelector(`.src[data-k="${k}"]`);
    if (sel.value !== 'image') { sel.value = 'image'; updSrcFns[k](); }
  }
  $('sq' + k).hidden = false;
  seqLabel(k);
  $('sqFps' + k).value = s.fps; $('sqOff' + k).value = 0; $('sqEnd' + k).value = 'loop'; $('sqIn' + k).value = 1; $('sqOut' + k).value = '';
  if (k === 'C' && NO_C.includes($('algo').value)) { $('algo').value = 'threshold'; showAlgoUI(); }
  autoCount();
  syncTimelineUI();
  applyFrame(TL.frame).then(() => pushHistory('Import ' + k + ' sequence'));
}
SQK.forEach(k => {
  $('sqClear' + k).addEventListener('click', () => {
    seqClear(k); layers[k].img = null; layers[k].proc = null; $('name' + k).textContent = '';
    autoCount(); syncTimelineUI(); queueRender(); pushHistory('Clear sequence ' + k);
  });
  $('sqFps' + k).addEventListener('input', () => { if (seq[k]) { seq[k].fpsLinked = false; autoCount(); applyFrame(TL.frame); } });
  $('sqOff' + k).addEventListener('input', () => { if (seq[k]) { autoCount(); syncTimelineUI(); applyFrame(TL.frame); } });
  ['sqEnd', 'sqPre'].forEach(p => $(p + k).addEventListener('input', () => { if (seq[k]) applyFrame(TL.frame); }));
  ['sqIn', 'sqOut'].forEach(p => $(p + k).addEventListener('input', () => { if (seq[k]) { autoCount(); syncTimelineUI(); applyFrame(TL.frame); } }));
  ['sqFps', 'sqOff', 'sqEnd', 'sqPre', 'sqIn', 'sqOut'].forEach(p => $(p + k).addEventListener('change', () => pushHistory('Timeline ' + k)));
});

// ---------- 时间线：第 i 个输出帧对应素材的第几帧 ----------
function seqRange(k) {                              // 用素材的哪一段：第 a 帧到第 b 帧（编号从 0 起，含两端）
  const M = seq[k].items.length;
  const a = Math.min(M, Math.max(1, Math.round(+$('sqIn' + k).value) || 1)) - 1;
  const bRaw = Math.round(+$('sqOut' + k).value) || M;
  const b = Math.min(M, Math.max(a + 1, bRaw)) - 1;
  return { a, R: b - a + 1 };
}
function frameIndex(k, i) {
  const s = seq[k], { a: A0, R: M } = seqRange(k), N = tlN(), end = $('sqEnd' + k).value;
  const off = Math.round(+$('sqOff' + k).value || 0);
  if (off > 0 && i < off && $('sqPre' + k).value === 'none') return -1;           // 还没开始：什么都不显示
  if (M === 1) return A0;
  if (end === 'stretch') {                                                         // 拉伸：把素材铺满“延后之后”剩下的帧
    const span = N - 1 - Math.max(0, off);
    return A0 + (span > 0 ? Math.min(M - 1, Math.max(0, Math.round((i - off) * (M - 1) / span))) : 0);
  }
  const fs = Math.max(0.1, +$('sqFps' + k).value || tlFpsV());
  const j = Math.max(0, Math.floor((i - off) / tlFpsV() * fs + 1e-6));        // 按时间对齐：帧率不同也不会错开
  if (end === 'loop') return A0 + j % M;
  if (end === 'pingpong') { const p = 2 * M - 2, m = j % p; return A0 + (m < M ? m : p - m); }
  return A0 + Math.min(j, M - 1);
}
function autoCount() {                              // 没手动改过总帧数时，取最长的那段
  if (!TL.countAuto) return;
  let need = 0;
  SQK.forEach(k => {
    const s = seq[k]; if (!s) return;
    const fs = Math.max(0.1, +$('sqFps' + k).value || tlFpsV());
    const off = Math.max(0, Math.round(+$('sqOff' + k).value || 0));
    need = Math.max(need, off + Math.ceil(seqRange(k).R / fs * tlFpsV() - 1e-6));    // 延后多少帧，总帧数就多多少
  });
  if (need > 0) $('tlCount').value = Math.min(2000, need);
}

// ---------- 解码缓存 + 应用某一帧 ----------
const bmpCache = { A: new Map(), B: new Map(), C: new Map() };
async function getBitmap(k, idx) {
  const m = bmpCache[k];
  if (m.has(idx)) { const b = m.get(idx); m.delete(idx); m.set(idx, b); return b; }
  const b = await createImageBitmap(seq[k].items[idx].b);
  m.set(idx, b);
  return b;
}
function trimCache(k) {                             // 每层最多留 4 张解码好的帧，当前正在用的不动
  const m = bmpCache[k];
  for (const [idx, b] of m) {
    if (m.size <= 4) break;
    if (b !== layers[k].img) { m.delete(idx); b.close(); }
  }
}
let applySerial = 0;
async function applyFrame(i) {
  const N = tlN();
  TL.frame = Math.min(N - 1, Math.max(0, Math.round(i) || 0));
  updateTimelineUI();
  const my = ++applySerial, ks = SQK.filter(k => seq[k]);
  const bmps = ks.length ? await Promise.all(ks.map(k => { const ix = frameIndex(k, TL.frame); return ix < 0 ? null : getBitmap(k, ix); })) : [];
  if (my !== applySerial) return;                   // 期间又切到别的帧了，这一次作废
  if (typeof applyTracks === 'function') applyTracks(TL.frame);      // 关键帧：把这一帧的参数值写回控件
  ks.forEach((k, n) => {
    if (!seq[k]) return;
    layers[k].img = bmps[n]; adjustLayer(k); trimCache(k);
  });
  queueRender();
}
function seqSnapshot() {                                  // 只记“哪几帧、什么顺序”（引用同一批文件，几乎不占内存）
  const o = {};
  SQK.forEach(k => { const s = seq[k]; o[k] = s ? { kind: s.kind, name: s.name, fps: s.fps, fpsLinked: s.fpsLinked, src: s.src, items: s.items.slice() } : null; });
  return o;
}
function seqSig(o) { return JSON.stringify(SQK.map(k => o && o[k] ? o[k].items.map(i => i.u) : null)); }
function seqRestore(o) {
  SQK.forEach(k => {
    const a = o[k];
    clearCache(k);
    if (!a) { if (seq[k]) { seq[k] = null; $('sq' + k).hidden = true; } return; }
    seq[k] = { kind: a.kind, name: a.name, fps: a.fps, fpsLinked: a.fpsLinked, src: a.src, items: a.items.slice() };
    $('sq' + k).hidden = false; seqLabel(k);
  });
  if (!seq[FS.k]) FS.k = SQK.find(k => seq[k]) || 'A';
}
function tlAfterRestore(s) {
  if (s && s.seqs) seqRestore(s.seqs);
  if (s && s.extra && typeof trackRestore === 'function') { try { const a = JSON.parse(s.extra); if (a.length > 3) trackRestore(a[3] || {}); } catch (e) {} }
  syncTimelineUI(); applyFrame(TL.frame);
}

// ---------- 时间线界面 / 播放 ----------
function updateTimelineUI() {
  const N = tlN();
  $('tlSlider').max = N - 1; $('tlSlider').value = TL.frame;
  $('tlLabel').textContent = `${tr('Frame', '第')} ${TL.frame + 1} / ${N}`;
  $('tlPlay').textContent = TL.playing ? '❚❚' : '▶';
  markStripCurrent();
}
function syncTimelineUI() {
  $('timeline').hidden = !(SQK.some(k => seq[k]) || (typeof hasTracks === 'function' && hasTracks()));
  $('tlDur').textContent = tr(`= ${(tlN() / tlFpsV()).toFixed(2)} s at ${tlFpsV()} fps`, `= ${(tlN() / tlFpsV()).toFixed(2)} 秒（${tlFpsV()} fps）`);
  TL.frame = Math.min(TL.frame, tlN() - 1);
  delayWarn();
  updateTimelineUI();
  renderStrip();
  if (typeof renderTicks === 'function') renderTicks();
}
function stopPlay() { TL.playing = false; updateTimelineUI(); }
async function playLoop() {
  while (TL.playing) {
    const t0 = performance.now();
    await applyFrame((TL.frame + 1) % tlN());
    await nextPaint();
    const wait = 1000 / tlFpsV() - (performance.now() - t0);
    if (wait > 0) await sleep(wait);
  }
}
$('tlPlay').addEventListener('click', () => {
  if (TL.playing) { stopPlay(); return; }
  TL.playing = true; updateTimelineUI(); playLoop();
});
$('tlPrev').addEventListener('click', () => { stopPlay(); applyFrame((TL.frame - 1 + tlN()) % tlN()); });
$('tlNext').addEventListener('click', () => { stopPlay(); applyFrame((TL.frame + 1) % tlN()); });
$('tlSlider').addEventListener('input', e => { stopPlay(); applyFrame(+e.target.value); });
document.addEventListener('keydown', e => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || $('timeline').hidden) return;
  if (e.key === 'ArrowLeft') { stopPlay(); applyFrame((TL.frame - 1 + tlN()) % tlN()); }
  else if (e.key === 'ArrowRight') { stopPlay(); applyFrame((TL.frame + 1) % tlN()); }
});
$('tlCount').addEventListener('input', () => { TL.countAuto = false; syncTimelineUI(); applyFrame(TL.frame); });
$('tlCount').addEventListener('change', () => pushHistory('Output frames'));
$('tlFps').addEventListener('input', () => {
  SQK.forEach(k => { if (seq[k] && seq[k].fpsLinked) $('sqFps' + k).value = tlFpsV(); });       // 图片序列默认一张图 = 一帧
  autoCount(); syncTimelineUI(); applyFrame(TL.frame);
});
$('tlFps').addEventListener('change', () => pushHistory('Output fps'));

// ---------- 导出逐帧 PNG（打成 .zip，不依赖任何外部库）----------
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let j = 0; j < 8; j++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStamp() {
  const d = new Date();
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
function zipLocal(nameU8, crc, size, st) {
  const b = new Uint8Array(30 + nameU8.length), dv = new DataView(b.buffer);
  dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, 0, true);
  dv.setUint16(10, st.time, true); dv.setUint16(12, st.date, true); dv.setUint32(14, crc, true);
  dv.setUint32(18, size, true); dv.setUint32(22, size, true); dv.setUint16(26, nameU8.length, true); dv.setUint16(28, 0, true);
  b.set(nameU8, 30); return b;
}
function zipCentral(nameU8, crc, size, st, offset) {
  const b = new Uint8Array(46 + nameU8.length), dv = new DataView(b.buffer);
  dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 20, true); dv.setUint16(8, 0x0800, true); dv.setUint16(10, 0, true);
  dv.setUint16(12, st.time, true); dv.setUint16(14, st.date, true); dv.setUint32(16, crc, true);
  dv.setUint32(20, size, true); dv.setUint32(24, size, true); dv.setUint16(28, nameU8.length, true);
  dv.setUint32(42, offset, true); b.set(nameU8, 46); return b;
}
function zipEnd(count, cdSize, cdOffset) {
  const b = new Uint8Array(22), dv = new DataView(b.buffer);
  dv.setUint32(0, 0x06054b50, true); dv.setUint16(8, count, true); dv.setUint16(10, count, true);
  dv.setUint32(12, cdSize, true); dv.setUint32(16, cdOffset, true); return b;
}

let exportStop = false;
$('tlExportStop').addEventListener('click', () => { exportStop = true; });
$('tlExport').addEventListener('click', async () => {
  if (TL.exporting) return;
  if (!SQK.some(k => seq[k]) && !(typeof hasTracks === 'function' && hasTracks())) { setMsg(tr('Import a sequence, GIF or video, or add keyframes first.', '请先导入一段帧序列、GIF 或视频，或者先打关键帧。')); return; }
  const N = tlN(), s = +$('exp').value, W = CW() * s, H = CH() * s;
  if (Math.max(W, H) > 16000) { alert(MSG[lang].replace('{w}', W).replace('{h}', H)); return; }
  const from = Math.min(N, Math.max(1, Math.round(+$('tlFrom').value) || 1)), to = Math.min(N, Math.max(from, Math.round(+$('tlTo').value) || N));
  TL.exporting = true; exportStop = false; stopPlay();
  $('tlExport').disabled = true; $('tlExportStop').hidden = false;
  const enc = new TextEncoder(), parts = [], cds = [], st = zipStamp();
  let offset = 0, done = 0;
  try {
    for (let i = from - 1; i < to && !exportStop; i++) {
      setMsg(tr(`Rendering frame ${i + 1} (${done + 1} / ${to - from + 1})…`, `正在渲染第 ${i + 1} 帧（${done + 1} / ${to - from + 1}）…`));
      await applyFrame(i);
      await nextPaint();
      const blob = await canvasBlob(compose(s), 'image/png');
      const u8 = new Uint8Array(await blob.arrayBuffer());
      const name = enc.encode(`frame_${String(i + 1).padStart(4, '0')}.png`), crc = crc32(u8);
      const lh = zipLocal(name, crc, u8.length, st);
      parts.push(lh, blob); cds.push(zipCentral(name, crc, u8.length, st, offset));
      offset += lh.length + u8.length; done++;
    }
    if (done) {
      const cdSize = cds.reduce((n, b) => n + b.length, 0);
      const zip = new Blob([...parts, ...cds, zipEnd(done, cdSize, offset)], { type: 'application/zip' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(zip); a.download = `weave-frames-${W}x${H}.zip`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setMsg(tr(`Done: ${done} frames (${W}×${H}).`, `完成：${done} 帧（${W}×${H}）。`) + (exportStop ? tr(' (stopped early)', '（中途停止）') : ''));
    } else setMsg(tr('Stopped.', '已停止。'));
  } catch (err) { setMsg(tr('Export failed: ', '导出失败：') + (err.message || err)); }
  TL.exporting = false; $('tlExport').disabled = false; $('tlExportStop').hidden = true;
});

// ===================== 胶片条：看到每一帧、点选、拖动换顺序、删除 / 复制 / 替换 / 追加 / 倒序 =====================
let thumbChain = Promise.resolve();
function makeThumb(item) {                            // 一张一张生成缩略图，不会一下子解码几百张大图
  if (item.t) return Promise.resolve();
  return thumbChain = thumbChain.then(async () => {
    if (item.t) return;
    try {
      const bmp = await createImageBitmap(item.b, { resizeHeight: 112, resizeQuality: 'medium' });
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0); bmp.close(); item.t = c;
    } catch (e) { item.t = null; }
  });
}
function fillThumb(div, item) {
  const c = document.createElement('canvas'); c.width = item.t.width; c.height = item.t.height;
  c.getContext('2d').drawImage(item.t, 0, 0);
  div.insertBefore(c, div.firstChild);
}
// ---- 多选：FS.set = 选中的帧号集合；FS.sel = 最后点的那一张（Shift 选范围的起点）----
FS.set = new Set([0]);
const fsIdx = () => {                                   // 当前选中的帧号（从小到大）
  const n = seq[FS.k] ? seq[FS.k].items.length : 0;
  const a = [...FS.set].filter(i => i >= 0 && i < n).sort((x, y) => x - y);
  return a.length ? a : (n ? [Math.min(FS.sel, n - 1)] : []);
};
function paintSel() { [...$('fsScroll').children].forEach((d, n) => d.classList.toggle('sel', FS.set.has(n))); $('fsCount').textContent = FS.set.size > 1 ? tr(`${FS.set.size} selected`, `已选 ${FS.set.size} 张`) : ''; }
function renderStrip() {
  const strip = $('filmstrip'), ks = SQK.filter(k => seq[k]);
  strip.hidden = !ks.length;
  if (!ks.length) return;
  if (!seq[FS.k]) FS.k = ks[0];
  const s = seq[FS.k];
  FS.sel = Math.min(s.items.length - 1, Math.max(0, FS.sel));
  FS.set = new Set([...FS.set].filter(i => i >= 0 && i < s.items.length)); if (!FS.set.size) FS.set.add(FS.sel);
  const tabs = $('fsTabs'); tabs.innerHTML = '';
  ks.forEach(k => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = k;
    b.className = k === FS.k ? 'on' : ''; b.title = tr('Show the frames of layer ', '查看图层 ') + k;
    b.onclick = () => { FS.k = k; FS.sel = 0; FS.set = new Set([0]); renderStrip(); };
    tabs.appendChild(b);
  });
  const box = $('fsScroll'), keepScroll = box.scrollLeft; box.innerHTML = '';
  s.items.forEach((item, i) => {
    const d = document.createElement('div');
    d.className = 'fthumb'; d.draggable = true; d.dataset.i = i;
    d.title = `#${i + 1} · ${item.b.name || (s.name + ' · ' + (i + 1))}`;        // 鼠标悬停一会儿显示文件名
    const n = document.createElement('span'); n.className = 'fnum'; n.textContent = i + 1; d.appendChild(n);
    if (item.t) fillThumb(d, item); else makeThumb(item).then(() => { if (d.isConnected && item.t && !d.querySelector('canvas')) fillThumb(d, item); });
    d.onclick = e => {
      if (e.shiftKey) {                                   // Shift：从上次点的那张到这一张，全部选中
        const a = Math.min(FS.sel, i), z = Math.max(FS.sel, i);
        FS.set = new Set(); for (let x = a; x <= z; x++) FS.set.add(x);
        paintSel(); return;
      }
      if (e.metaKey || e.ctrlKey) {                       // Cmd / Ctrl：一张一张加选 / 取消
        if (FS.set.has(i) && FS.set.size > 1) FS.set.delete(i); else FS.set.add(i);
        FS.sel = i; paintSel(); return;
      }
      FS.set = new Set([i]); FS.sel = i; stripSelect(i, true);
    };
    d.ondragstart = e => {
      if (!FS.set.has(i)) { FS.set = new Set([i]); FS.sel = i; paintSel(); }       // 拖没选中的那张 = 只拖它；拖选中的 = 整组一起拖
      e.dataTransfer.setData('text/plain', JSON.stringify(fsIdx())); e.dataTransfer.effectAllowed = 'move';
    };
    d.ondragover = e => { e.preventDefault(); const r = d.getBoundingClientRect(); d.classList.toggle('dropL', e.clientX < r.left + r.width / 2); d.classList.toggle('dropR', e.clientX >= r.left + r.width / 2); };
    d.ondragleave = () => d.classList.remove('dropL', 'dropR');
    d.ondrop = e => {
      e.preventDefault();
      let from; try { from = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (x) { return; }
      if (!Array.isArray(from)) from = [+from];
      const r = d.getBoundingClientRect(), slot = i + (e.clientX >= r.left + r.width / 2 ? 1 : 0);
      if (from.includes(i)) { renderStrip(); return; }
      fsMoveBlock(from, slot);
    };
    box.appendChild(d);
  });
  box.scrollLeft = keepScroll;
  paintSel(); markStripCurrent();
}
function markStripCurrent() {                         // 高亮“现在画布上正在用的那一帧”
  const box = $('fsScroll'), s = seq[FS.k];
  if (!box || !s || $('filmstrip').hidden) return;
  const cur = frameIndex(FS.k, TL.frame);
  let curEl = null;
  [...box.children].forEach((d, i) => { const on = i === cur; d.classList.toggle('cur', on); if (on) curEl = d; });
  if (curEl && (curEl.offsetLeft < box.scrollLeft || curEl.offsetLeft + curEl.offsetWidth > box.scrollLeft + box.clientWidth))
    box.scrollLeft = curEl.offsetLeft - box.clientWidth / 2 + curEl.offsetWidth / 2;
}
function stripSelect(i, jump) {
  FS.sel = i;
  paintSel();
  if (!jump) return;
  stopPlay();
  for (let f = 0; f < tlN(); f++) if (frameIndex(FS.k, f) === i) { applyFrame(f); return; }     // 跳到第一个用到这一帧的输出帧
}
function fsAfterEdit(label) {                              // 改了顺序 / 数量之后，让画面和时间线跟上
  const k = FS.k;
  clearCache(k); seqLabel(k); autoCount(); syncTimelineUI();
  applyFrame(TL.frame).then(() => pushHistory(label || 'Edit frames'));     // 记进历史，可以撤销
}
// 把选中的几张（保持它们原来的先后顺序）作为一组，挪到“第 slot 个缝”里（slot 按挪动前的编号算）
function fsMoveBlock(idxs, slot) {
  const it = seq[FS.k].items, set = new Set(idxs);
  const moving = idxs.slice().sort((a, b) => a - b).map(i => it[i]);
  const before = idxs.filter(i => i < slot).length;
  const rest = it.filter((_, i) => !set.has(i));
  const at = slot - before;
  rest.splice(at, 0, ...moving);
  it.splice(0, it.length, ...rest);
  FS.set = new Set(moving.map((_, j) => at + j)); FS.sel = at;
  fsAfterEdit(moving.length > 1 ? 'Reorder frames' : 'Reorder frame');
}
function fsShift(dir) {                                    // 选中的帧整体向左 / 向右挪一格
  const it = seq[FS.k].items, sel = new Set(fsIdx()), n = it.length;
  if (dir < 0) { if (sel.has(0)) return; for (let i = 1; i < n; i++) if (sel.has(i)) { [it[i - 1], it[i]] = [it[i], it[i - 1]]; sel.delete(i); sel.add(i - 1); } }
  else { if (sel.has(n - 1)) return; for (let i = n - 2; i >= 0; i--) if (sel.has(i)) { [it[i + 1], it[i]] = [it[i], it[i + 1]]; sel.delete(i); sel.add(i + 1); } }
  FS.set = sel; FS.sel = Math.max(0, Math.min(n - 1, FS.sel + dir));
  fsAfterEdit('Reorder frames');
}
$('fsLeft').onclick = () => fsShift(-1);
$('fsRight').onclick = () => fsShift(1);
$('fsDup').onclick = () => {                               // 复制选中的这一组，插在它们后面
  const it = seq[FS.k].items, idx = fsIdx(); if (!idx.length) return;
  const copies = idx.map(i => ({ b: it[i].b, t: it[i].t, u: ++itemUid, v: it[i].v })), at = idx[idx.length - 1] + 1;
  it.splice(at, 0, ...copies);
  FS.set = new Set(copies.map((_, j) => at + j)); FS.sel = at;
  fsAfterEdit(copies.length > 1 ? 'Duplicate frames' : 'Duplicate frame');
};
$('fsDel').onclick = () => {
  const k = FS.k, it = seq[k].items, idx = fsIdx(), set = new Set(idx);
  if (!idx.length) return;
  if (idx.length >= it.length) { $('sqClear' + k).click(); return; }
  const rest = it.filter((_, i) => !set.has(i)); it.splice(0, it.length, ...rest);
  FS.sel = Math.min(idx[0], it.length - 1); FS.set = new Set([FS.sel]);
  fsAfterEdit(idx.length > 1 ? 'Delete frames' : 'Delete frame');
};
$('fsRev').onclick = () => {                               // 选了几张：只把这几张的顺序倒过来；没多选：整段倒过来
  const it = seq[FS.k].items, idx = fsIdx();
  if (idx.length > 1) { const vals = idx.map(i => it[i]).reverse(); idx.forEach((i, j) => { it[i] = vals[j]; }); }
  else { it.reverse(); FS.sel = it.length - 1 - FS.sel; FS.set = new Set([FS.sel]); }
  fsAfterEdit('Reverse frames');
};
$('fsAdd').onclick = () => $('fsAddIn').click();
$('fsRep').onclick = () => $('fsRepIn').click();
const sortFiles = fl => fl.filter(f => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
$('fsAddIn').onchange = e => {
  const fl = sortFiles([...e.target.files]);
  e.target.value = ''; if (!fl.length || !seq[FS.k]) return;
  const idx = fsIdx(), at = (idx.length ? idx[idx.length - 1] : FS.sel) + 1;
  seq[FS.k].items.splice(at, 0, ...fl.map(b => ({ b, t: null, u: ++itemUid })));
  FS.set = new Set(fl.map((_, j) => at + j)); FS.sel = at; fsAfterEdit('Add frames');
};
$('fsRepIn').onchange = e => {                             // 换图：按顺序换掉选中的帧；选了更多图就接着插在后面
  const fl = sortFiles([...e.target.files]); e.target.value = ''; if (!fl.length || !seq[FS.k]) return;
  const it = seq[FS.k].items, idx = fsIdx(), m = Math.min(idx.length, fl.length);
  for (let j = 0; j < m; j++) it[idx[j]] = { b: fl[j], t: null, u: ++itemUid };
  const extra = fl.slice(m).map(b => ({ b, t: null, u: ++itemUid }));
  if (extra.length) it.splice(idx[m - 1] + 1, 0, ...extra);
  fsAfterEdit('Replace frames');
};
document.addEventListener('keydown', e => {                   // 选中后按 Delete 删除；Cmd/Ctrl+A 全选
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || $('filmstrip').hidden || !seq[FS.k]) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); $('fsDel').click(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); FS.set = new Set(seq[FS.k].items.map((_, i) => i)); paintSel(); }
});

// ---------- 一键互换 A 和 B ----------
function swapAB() {
  stopPlay();
  const A = layers.A, B = layers.B;
  ['img', 'proc', 'adj', 'scale', 'x', 'y', 'mode', 'c1', 'c2', 'angle', 'file'].forEach(p => { const t = A[p]; A[p] = B[p]; B[p] = t; });
  const sw = (a, b) => { const x = $(a).value; $(a).value = $(b).value; $(b).value = x; };
  ['c1', 'c2', 'ang'].forEach(p => sw(p + 'A', p + 'B'));
  ['sqFps', 'sqOff', 'sqIn', 'sqOut', 'sqPre', 'sqEnd'].forEach(p => sw(p + 'A', p + 'B'));
  [seq.A, seq.B] = [seq.B, seq.A];
  [bmpCache.A, bmpCache.B] = [bmpCache.B, bmpCache.A];       // 解码缓存跟着序列一起换，不要关掉还在用的图
  const nA = $('nameA'), nB = $('nameB');
  [nA.textContent, nB.textContent] = [nB.textContent, nA.textContent]; [nA.title, nB.title] = [nB.title, nA.title];
  ['A', 'B'].forEach(k => {
    $('sq' + k).hidden = !seq[k]; if (seq[k]) seqLabel(k);
    document.querySelector(`.src[data-k="${k}"]`).value = layers[k].mode; updSrcFns[k]();
  });
  if (FS.k === 'A' || FS.k === 'B') FS.k = FS.k === 'A' ? 'B' : 'A';
  if (!seq[FS.k]) FS.k = SQK.find(k => seq[k]) || 'A';
  ['x', 'y', 's'].forEach(p => { const a = `L:A:${p}`, b = `L:B:${p}`, t = TR[a]; if (TR[b]) TR[a] = TR[b]; else delete TR[a]; if (t) TR[b] = t; else delete TR[b]; });
  ['A', 'B'].forEach(k => adjustLayer(k)); syncAdjUI();
  $('scale').value = layers[cur].scale;
  autoCount(); syncTimelineUI(); renderStrip(); syncKfUI();
  applyFrame(TL.frame).then(() => pushHistory('Swap A and B'));
}
$('swapAB').addEventListener('click', swapAB);

syncTimelineUI();
