// ===================== 参数关键帧 =====================
// 每个能“动”的参数（滑条 / 数字框）旁边有个 ◇：点一下，这个参数就在当前帧记一个关键帧，开始“动起来”。
// 之后在别的帧改它，会在那一帧自动再记一个关键帧；关键帧之间自动过渡。再点 ◆ 就删掉这一帧的关键帧。
// 数据：TR = { 控件id: [ {f: 帧号, v: 数值}, ... 按帧号排序 ] }
// 渲染时不需要改：applyFrame 每次切帧都会先把当前帧的参数值写回控件，其余代码照旧从控件读取。

const TR = {};
const KF_SKIP = new Set(['W', 'H', 'tileW', 'tileH']);                       // 画布大小、自定义图案大小不做关键帧
const trIds = () => Object.keys(TR);
const hasTracks = () => trIds().length > 0;

function trEase(t) {
  const e = $('tlEase').value;
  if (e === 'smooth') return t * t * (3 - 2 * t);
  if (e === 'in') return t * t;
  if (e === 'out') return 1 - (1 - t) * (1 - t);
  return t;
}
function trEval(id, f) {
  const a = TR[id], L = a[a.length - 1];
  if (f <= a[0].f) return a[0].v;
  if (f >= L.f) return L.v;
  let i = 0; while (a[i + 1].f <= f) i++;
  if (id[0] === 'L' && id[1] === ':' && $('lyHold').value === 'hold') return a[i].v;       // 图层位置 / 缩放：到下一个关键帧之前一直保持（一组一组）
  const A = a[i], B = a[i + 1];
  return A.v + (B.v - A.v) * trEase((f - A.f) / (B.f - A.f));
}
function trFormat(el, v) {
  const st = el.step === 'any' ? 0 : (+el.step || 1);                          // 没写 step 的输入框默认步长是 1
  if (st >= 1 && Number.isInteger(st)) return String(Math.round(v));          // 整数参数（格子大小、条数……）取整
  return String(Math.round(v * 10000) / 10000);
}
function applyTracks(f) {                                                   // 把第 f 帧的参数值写回控件
  let changed = false;
  for (const id of trIds()) {
    if (id[0] === 'L' && id[1] === ':') {                                     // 图层轨道 L:<层>:x / y / s
      const [, lk, p] = id.split(':'), ly = layers[lk]; if (!ly) continue;
      const nv = trEval(id, f), prop = p === 's' ? 'scale' : p;
      if (ly[prop] !== nv) { ly[prop] = nv; changed = true; }
      if (p === 's' && lk === cur) $('scale').value = nv;
      continue;
    }
    const el = $(id); if (!el) continue;
    const nv = trFormat(el, trEval(id, f));
    if (el.value !== nv) { el.value = nv; changed = true; }
  }
  syncKfUI();
  if (changed) queueRender();
}

// ---------- 记 / 删关键帧 ----------
function setKey(id, f, v) {
  const a = TR[id] || (TR[id] = []), k = a.find(x => x.f === f);
  if (k) k.v = v; else { a.push({ f, v }); a.sort((p, q) => p.f - q.f); }
}
function delKey(id, f) {
  const a = TR[id]; if (!a) return;
  const i = a.findIndex(x => x.f === f);
  if (i >= 0) a.splice(i, 1);
  if (!a.length) delete TR[id];
}
const kfBtns = {};
function toggleKey(id) {
  const el = $(id), f = TL.frame;
  if (TR[id] && TR[id].some(k => k.f === f)) delKey(id, f);
  else setKey(id, f, +el.value);
  syncKfUI(); syncTimelineUI(); pushHistory('Keyframe: ' + id);
}

// ---------- 参数旁边的 ◇ 按钮 ----------
document.querySelectorAll('aside input[type=range][id], aside input[type=number][id]').forEach(el => {
  if (KF_SKIP.has(el.id) || el.closest('#g-frames')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'kfb'; b.textContent = '◇';
  b.title = tr('Keyframe: click to animate this parameter from the current frame', '关键帧：点一下，让这个参数从当前帧开始“动起来”');
  b.addEventListener('click', e => { e.preventDefault(); toggleKey(el.id); });
  const host = el.parentNode.classList.contains('rangerow') ? el.parentNode : null;
  const sp = !host && el.closest('label') && el.closest('label').querySelector('span');
  if (host) host.appendChild(b); else if (sp) sp.insertAdjacentElement('afterend', b); else el.insertAdjacentElement('afterend', b);    // 数字框：放在名字后面
  kfBtns[el.id] = b;
  el.addEventListener('input', () => {                                      // 改了一个“动着的”参数：自动在当前帧记关键帧
    if (!TR[el.id] || isNaN(+el.value)) return;
    setKey(el.id, TL.frame, +el.value);
    requestAnimationFrame(() => { syncKfUI(); renderTicks(); });
  });
});

// ---------- 图层的位置 / 缩放关键帧 ----------
const lyIds = k => ['x', 'y', 's'].map(p => `L:${k}:${p}`);
const lyVal = (k, p) => p === 's' ? layers[k].scale : layers[k][p];
const lyHas = k => lyIds(k).some(id => TR[id]);
function lyKeyHere(k) { lyIds(k).forEach(id => setKey(id, TL.frame, lyVal(k, id.slice(-1)))); }
function layerKeyAuto(k) {                                                  // 这个图层已经在“动”：改位置 / 缩放时自动在当前帧记关键帧
  if (!lyHas(k)) return;
  lyKeyHere(k);
  requestAnimationFrame(() => { syncKfUI(); renderTicks(); });
}
$('lyKey').addEventListener('click', () => {
  const ids = lyIds(cur), f = TL.frame;
  if (TR[ids[0]] && TR[ids[0]].some(x => x.f === f)) ids.forEach(id => delKey(id, f)); else lyKeyHere(cur);
  syncKfUI(); syncTimelineUI(); pushHistory('Layer keyframe ' + cur);
});
$('lyHold').addEventListener('input', () => applyFrame(TL.frame));

function syncKfUI() {
  for (const id in kfBtns) {
    const a = TR[id], on = !!a, key = on && a.some(k => k.f === TL.frame), b = kfBtns[id];
    b.textContent = key ? '◆' : '◇';
    b.classList.toggle('anim', on); b.classList.toggle('key', key);
  }
  const lk = lyHas(cur), lkey = lk && TR[lyIds(cur)[0]].some(x => x.f === TL.frame);
  $('lyKey').textContent = lkey ? tr("◆ Remove this layer's key here", '◆ 删除这一帧的图层关键帧') : tr("◇ Key this layer's position & scale here", '◇ 在当前帧记录这个图层的位置和缩放');
  $('lyKey').classList.toggle('key', !!lkey);
  const nk = lk ? TR[lyIds(cur)[0]].length : 0;
  $('lyInfo').textContent = lk ? tr(`Layer ${cur}: ${nk} keyframe(s). Change position / scale on any frame to add one.`, `图层 ${cur}：已有 ${nk} 个关键帧。在任意一帧改位置或缩放，会自动在那一帧新记一个。`)
                               : tr('Not animated: position / scale are the same on every frame. Click the button on a frame to start.', '没有动：所有帧用同一个位置 / 缩放。在某一帧点上面的按钮就开始分组。');
  const n = trIds().length;
  $('kfInfo').textContent = n ? tr(`${n} animated parameter(s).`, `现在有 ${n} 个参数在动。`) : tr('Nothing is animated yet.', '还没有参数在动。');
}

// ---------- 时间线上的关键帧刻度 ----------
function keyFrames() {
  const s = new Set(); trIds().forEach(id => TR[id].forEach(k => s.add(k.f)));
  return [...s].sort((a, b) => a - b);
}
function renderTicks() {
  const box = $('tlTicks'), N = tlN(); box.innerHTML = '';
  keyFrames().forEach(f => {
    if (f >= N) return;
    const t = document.createElement('button');
    t.type = 'button'; t.className = 'tltick'; t.title = tr('Keyframe at frame ', '关键帧：第 ') + (f + 1);
    t.style.left = `calc(8px + (100% - 16px) * ${N > 1 ? f / (N - 1) : 0})`;
    t.onclick = () => { stopPlay(); applyFrame(f); };
    box.appendChild(t);
  });
}
function jumpKey(dir) {
  const ks = keyFrames().filter(f => f < tlN()), f = TL.frame;
  const t = dir < 0 ? ks.filter(x => x < f).pop() : ks.find(x => x > f);
  if (t !== undefined) { stopPlay(); applyFrame(t); }
}
$('tlPrevKey').onclick = () => jumpKey(-1);
$('tlNextKey').onclick = () => jumpKey(1);
$('kfClear').onclick = () => { trIds().forEach(id => delete TR[id]); syncKfUI(); syncTimelineUI(); pushHistory('Remove all keyframes'); };
$('tlEase').addEventListener('input', () => applyFrame(TL.frame));

// ---------- 撤销 / 恢复 ----------
const trackSnapshot = () => JSON.parse(JSON.stringify(TR));
function trackRestore(o) {
  trIds().forEach(id => delete TR[id]);
  for (const id in (o || {})) TR[id] = o[id].map(k => ({ f: k.f, v: k.v }));
  syncKfUI();
}
syncKfUI();
