// ===================== 图像调整：黑白 / 反相 / 双色调 =====================
// 每个图层（A、B、C）各自有一组调整参数（layers[k].adj）。
// 处理后的图像存在 layers[k].proc，drawLayer 会优先使用它，所以格子模式和手工模式都自动生效。

const ADJ_MAX = 4096;                   // 处理时图像最长边的上限（太大的图会先缩小，避免卡顿）

function adjIsIdentity(a) { return !a.gray && !a.inv && !a.duo; }
const hexRGB = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

function adjustLayer(k) {
  const L = layers[k], a = L.adj;
  if (!L.img || adjIsIdentity(a)) { L.proc = null; return; }
  const im = L.img, sc = Math.min(1, ADJ_MAX / Math.max(im.width, im.height));
  const w = Math.max(1, Math.round(im.width * sc)), h = Math.max(1, Math.round(im.height * sc));
  const c = L.proc && L.proc.width === w && L.proc.height === h ? L.proc : document.createElement('canvas');   // 尺寸没变就复用，播放序列时少分配内存
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, w, h);
  g.drawImage(im, 0, 0, w, h);
  const id = g.getImageData(0, 0, w, h), d = id.data;
  const d1 = hexRGB(a.d1), d2 = hexRGB(a.d2);
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], gg = d[i + 1], b = d[i + 2];
    if (a.gray) { r = gg = b = 0.299 * r + 0.587 * gg + 0.114 * b; }                  // 黑白
    if (a.inv) { r = 255 - r; gg = 255 - gg; b = 255 - b; }                           // 反相
    if (a.duo) {                                                                       // 双色调：按明度在两种颜色之间过渡
      const l = (0.299 * r + 0.587 * gg + 0.114 * b) / 255;
      r = d1[0] + (d2[0] - d1[0]) * l; gg = d1[1] + (d2[1] - d1[1]) * l; b = d1[2] + (d2[2] - d1[2]) * l;
    }
    d[i] = r; d[i + 1] = gg; d[i + 2] = b;
  }
  g.putImageData(id, 0, 0);
  L.proc = c;
}

// ---------- 界面 ----------
const adjInputs = [...document.querySelectorAll('[data-adj]')];
function syncAdjUI() {
  const a = layers[cur].adj;
  adjInputs.forEach(el => {
    const v = a[el.dataset.adj];
    if (el.type === 'checkbox') el.checked = !!v; else if (v !== undefined) el.value = v;
  });
}
adjInputs.forEach(el => {
  const key = el.dataset.adj;
  el.addEventListener('input', () => {
    layers[cur].adj[key] = el.type === 'checkbox' ? el.checked : el.type === 'color' ? el.value : +el.value;
    adjustLayer(cur); queueRender();
  });
  el.addEventListener('change', () => pushHistory('Adjust ' + cur + ': ' + key));
});
$('adjReset').addEventListener('click', () => {
  layers[cur].adj = DEF_ADJ(); syncAdjUI(); adjustLayer(cur); queueRender(); pushHistory('Reset adjustments ' + cur);
});
document.querySelectorAll('input[name=layer]').forEach(r => r.addEventListener('change', syncAdjUI));
