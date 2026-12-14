// ===================== 手工编织模式 =====================
// 依赖 script.js / shuffle.js 里的全局：mulberry32, regionCanvas, shapes, hwPull ...，以及：$, T, layers, paintSource, PATTERNS, rnd, queueRender, pushHistory, exitTool, tool, MODE
// 做法：竖条（取自 A）和横条（取自 B）都是“一根一根”的多边形，各有宽度、弯曲、歪斜、长短；
//       按织法决定每个交叉点谁压在上面；再加投影、明暗差异和纸张颗粒。

function readHW() {
  const v = id => +$(id).value;
  const P = { nW: Math.round(v('hwNW')), nH: Math.round(v('hwNH')), draft: $('hwDraft').value,
    var: v('hwVar'), gap: v('hwGap'), wob: v('hwWob'), tilt: v('hwTilt'), margin: v('hwMargin'),
    rag: v('hwRag'), tone: v('hwTone'), shadow: v('hwShadow'), soft: v('hwSoft'), grain: v('hwGrain'),
    paper: $('hwPaper').value, edge: v('hwEdge'), paperClear: $('hwPaperClear').checked, seed: Math.round(v('hwSeed')) || 1,
    cAlgo: $('hwCAlgo').value, cThr: v('hwCThr'), cInv: $('hwCInv').checked,
    hsP: v('hsP'), hsAmt: v('hsAmt'), hsSwap: v('hsSwap'), hsSeed: Math.round(v('hsSeed')) || 1, follow: $('hwFollow').checked,
    slit: document.querySelector('input[name=slit]:checked').value, slitW: v('hwSlitW'), slitDir: $('hwSlitDir').value,
    outside: $('outside').value,
    fill: $('hwFill').value, palK: Math.round(v('hwPalK')), palText: $('hwPalText').value,
    ragV: $('hwRagV').value, ragH: $('hwRagH').value, join: $('hwJoin').checked,
    extV: { side: $('hwExtVSide').value, len: v('hwExtVLen') / 100 * (+$('H').value), rand: v('hwExtVRand') },   // 延伸长度 = 主体高度的 %
    extH: { side: $('hwExtHSide').value, len: v('hwExtHLen') / 100 * (+$('W').value), rand: v('hwExtHRand') },   // 延伸长度 = 主体宽度的 %
    rect: handRect(), layout: $('hwLayout').value,
    mergeV: Math.abs(v('hwMergeV')), mergeH: Math.abs($('hwMergeLink').checked ? v('hwMergeV') : v('hwMergeH')),
    mergeSign: $('hwMergeLink').checked ? Math.sign(v('hwMergeV')) : 0,
    kind: $('hwKind').value, style: $('hwStyle').value, stripDir: $('hwStripDir').value, stripSrc: $('hwStripSrc').value };
  if (P.style === 'flat') { P.tone = 0; P.shadow = 0; P.grain = 0; }   // 平面：无明暗差异、无投影、无颗粒
  return P;
}

// 生成一组条：vertical = true 为竖条（沿 y 方向），否则为横条（沿 x 方向）
// 和最早的版本一样：每根条各走各的（自己的弯曲和歪斜），所以相邻的条偶尔会互相碰到、穿过——这是接受的“手工感”。
// 条的布局有两种：P.layout = 'center'（左右对称，从中心往两边排）或 'left'（从左往右依次排）。
// 合并滑条：中间（或指定的那一根）越来越宽，其余越来越细，拉满时只剩一根占满。
// 左右对称：原样使用 12-13-d 的算法（和你那个 gif 一样）
function makeStrips1213(n, vertical, seed, P, W, H, pulls) {
  // 每根条的随机数只跟它“离中心第几根”有关（不是从左边数第几根），所以增减条数时，中间的条保持原样，新的条从中心往两边长出来
  const mk = (s, key) => { const r = mulberry32((Math.imul(s | 0, 2654435761) ^ (Math.imul(key, 40503) + Math.imul(key * key, 7919) + 12345)) | 0); r(); r(); r(); return r; };
  const R0 = P.rect, m = R0.m;                      // 编织区域（在实际画布里的位置）
  const u0 = vertical ? R0.x0 : R0.y0, u1 = vertical ? R0.x1 : R0.y1;      // 横跨方向的范围
  const v0 = vertical ? R0.y0 : R0.x0, v1 = vertical ? R0.y1 : R0.x1;      // 沿条方向的编织范围
  const keys = Array.from({ length: n }, (_, i) => 2 * i - (n - 1));       // 0 = 正中心那一根（奇数条）；偶数条时中心是两根之间的缝
  const Rs = keys.map(k => mk(seed, k));
  const ws = Rs.map(r => 1 + (r() - 0.5) * 2 * P.var);
  const mg = vertical ? P.mergeV : P.mergeH;                  // 合并：越大，离中心越远的条越窄（带一点随机），拉满时只剩中间一根
  if (mg > 0) keys.forEach((k, i) => { const j = (mk(seed + 999, k)() - 0.5) * 2; ws[i] *= Math.exp(-mg * 14 * Math.max(0, Math.abs(k) / 2 + j * 1.2) * 0.55); });
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const smEnd = ss(0.88, 1, mg), smTail = ss(0.7, 1, mg);       // 快拉满时：其余条缩到没有；缝隙、条头参差、延伸出去的部分也一起收掉，边缘不再留下另一张图
  if (smEnd > 0) { const im = ws.indexOf(Math.max(...ws)); ws.forEach((_, i) => { if (i !== im) ws[i] *= Math.max(1e-6, 1 - smEnd); }); }
  const gp = P.gap * (1 - smEnd), tailK = 1 - smTail;
  const wsSum = ws.reduce((a, b) => a + b, 0);
  const c = (u0 + u1) / 2, pitch = Math.max(1, (u1 - u0) - gp * (n - 1)) / n;
  const left0s = new Array(n), wd = new Array(n);
  const fillSide = (idxs, a, b) => {                // 在 [a, b] 里把这一侧的条排满（两侧各自铺满，所以整体始终以中心为轴）
    if (!idxs.length) return;
    const avail = Math.max(1, (b - a) - gp * (idxs.length - 1)), sum = idxs.reduce((s, i) => s + ws[i], 0);
    let u = a;
    for (const i of idxs) { wd[i] = avail * ws[i] / sum; left0s[i] = u; u += wd[i] + gp; }
  };
  const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);
  if (n % 2) {
    const mi = (n - 1) / 2, wc = (pitch * n) * ws[mi] / wsSum;   // 中间那根占的比例
    wd[mi] = wc; left0s[mi] = c - wc / 2;
    fillSide(range(0, mi), u0, c - wc / 2 - gp);
    fillSide(range(mi + 1, n), c + wc / 2 + gp, u1);
  } else {
    // 偶数条：中心是两根之间的缝。合并时缝按两侧权重和的比例挪开，这样最后总有一侧的那根占满整张
    const sL = ws.slice(0, n / 2).reduce((a, b) => a + b, 0), sR = wsSum - sL;
    const q = 1 + mg * 10, aL = Math.pow(sL, q), aR = Math.pow(sR, q);          // 指数让占优的一侧越来越占满
    const bnd = c + (u1 - u0) * (aL / (aL + aR) - 0.5) * Math.min(1, mg * 3);
    fillSide(range(0, n / 2), u0, bnd - gp / 2);
    fillSide(range(n / 2, n), bnd + gp / 2, u1);
  }
  const K = 14, vm = (v0 + v1) / 2;
  const S = [];
  for (let i = 0; i < n; i++) {
    const R = Rs[i], RE = mk(seed + 555, keys[i]), RS = mk(P.hsSeed * 977 + (vertical ? 1 : 2), keys[i]);
    const w = wd[i], left0 = left0s[i];
    const pull = pulls[i] || 0;      // 被抽拉出去 / 缩回的距离
    // 条头参差：可以选哪一端（默认两端）
    const rr1 = R(), rr2 = R();
    const E = vertical ? P.extV : P.extH, rs = vertical ? P.ragV : P.ragH, side = rs === 'ext' ? E.side : rs;
    const t1 = (side === 'start' || side === 'both') ? m * P.rag * Math.pow(rr1, 1.5) * tailK : 0;
    const t2 = (side === 'end' || side === 'both') ? m * P.rag * Math.pow(rr2, 1.5) * tailK : 0;
    // 延伸出去的一段：横竖各自设置哪一端、多长、长度随不随机（0 = 全部一样长）
    const e1 = RE(), e2 = RE();
    const x1 = (E.side === 'start' || E.side === 'both') ? E.len * (1 - E.rand * e1) * tailK : 0;
    const x2 = (E.side === 'end' || E.side === 'both') ? E.len * (1 - E.rand * e2) * tailK : 0;
    const vs = v0 - t1 - x1, ve = v1 + t2 + x2;
    const lam = 250 + R() * 300, ph = R() * T;
    const tilt = Math.tan((R() - 0.5) * 2 * P.tilt * Math.PI / 180) * tailK, wob = P.wob * (0.4 + R() * 0.6) * tailK;   // 拉满时占满的那一根变成笔直的方块
    const left = [], right = [];
    for (let k = 0; k <= K; k++) {
      const v = vs + (ve - vs) * k / K;
      const d = wob * Math.sin(T * v / lam + ph) + tilt * (v - vm);
      left.push([left0 + d, v + pull]); right.push([left0 + w + d, v + pull]);
    }
    // 内容打乱：沿着条滑动一段，或者换成旁边某根条的图像
    const r1 = RS(), r2 = RS(), r3 = RS(), r4 = RS();
    let along = P.follow ? pull : 0, across = 0;
    if (r1 < P.hsP) along += (r2 * 2 - 1) * P.hsAmt;
    if (r3 < P.hsSwap) across = (Math.floor(r4 * 7) - 3) * pitch;
    S.push({ thin: w < 0.6, left, right, tone: (R() - 0.5) * 2 * P.tone, idx: i, vertical, off: vertical ? [across, along] : [along, across] });
  }
  return S.map(st => ({ pts: st.left.concat(st.right.slice().reverse()).map(([a, b]) => vertical ? [a, b] : [b, a]),
                        tone: st.tone, idx: st.idx, vertical: st.vertical, off: st.off, thin: st.thin }));
}





// 左右对称（新）：12-13-d 的排法，合并时以中心为轴对称地收拢
function makeStripsSym(n, vertical, seed, P, W, H, pulls) {
  // 每根条的随机数只跟它“离中心第几根”有关（不是从左边数第几根），所以增减条数时，中间的条保持原样，新的条从中心往两边长出来
  const mk = (s, key) => { const r = mulberry32((Math.imul(s | 0, 2654435761) ^ (Math.imul(key, 40503) + Math.imul(key * key, 7919) + 12345)) | 0); r(); r(); r(); return r; };
  const R0 = P.rect, m = R0.m;                      // 编织区域（在实际画布里的位置）
  const u0 = vertical ? R0.x0 : R0.y0, u1 = vertical ? R0.x1 : R0.y1;      // 横跨方向的范围
  const v0 = vertical ? R0.y0 : R0.x0, v1 = vertical ? R0.y1 : R0.x1;      // 沿条方向的编织范围
  const keys = Array.from({ length: n }, (_, i) => 2 * i - (n - 1));       // 0 = 正中心那一根（奇数条）；偶数条时中心是两根之间的缝
  const Rs = keys.map(k => mk(seed, k));
  const ws = Rs.map(r => 1 + (r() - 0.5) * 2 * P.var);
  const mg = vertical ? P.mergeV : P.mergeH;                  // 合并：越大，离中心越远的条越窄（带一点随机），拉满时只剩中间一根
  // 合并：以中心为轴，左右完全对称。奇数条时，要么正中那根变宽，要么它两边的两根变宽、正中那根被挤成一条缝（由种子决定）；偶数条时，中间两根变宽，中间的缝越来越小
  const jit = k => (mk(seed + 999, k)() - 0.5) * 2;
  const odd = n % 2 === 1, mi = (n - 1) / 2;
  const pref = vertical ? P.symV : P.symH;
  const pairMode = !odd || (pref ? pref === 'p' : Math.max(0, jit(0) * 1.2) > (Math.max(0, 1 + jit(2) * 1.2) + Math.max(0, 1 + jit(-2) * 1.2)) / 2);
  const win = odd ? (pairMode ? [mi - 1, mi + 1].filter(i => i >= 0 && i < n) : [mi]) : [n / 2 - 1, n / 2];
  const dist = i => odd ? (pairMode ? (i === mi ? 1 : Math.abs(i - mi) - 1) : Math.abs(i - mi)) : (i < n / 2 ? n / 2 - 1 - i : i - n / 2);
  if (vertical) P.winV = win; else P.winH = win;
  if (mg > 0) {
    const base = ws.slice();
    for (let i = 0; i < n; i++) {
      const sym = (base[i] + base[n - 1 - i]) / 2;                   // 宽度逐渐变成左右对称
      ws[i] = base[i] + (sym - base[i]) * Math.min(1, mg * 2);
      if (win.includes(i)) continue;
      const js = (jit(keys[i]) + jit(-keys[i])) / 2;                // 左右一对用同一个随机，保持对称
      ws[i] *= Math.exp(-Math.pow(mg, 1.6) * 14 * Math.max(0.4, dist(i) + js * 0.5) * 0.55);   // 前面慢慢收，后面加快
    }
  }
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const smEnd = ss(0.88, 1, mg), smTail = ss(0.7, 1, mg);       // 快拉满时：其余条缩到没有；缝隙、条头参差、延伸出去的部分也一起收掉，边缘不再留下另一张图
  if (smEnd > 0) ws.forEach((_, i) => { if (!win.includes(i)) ws[i] *= Math.max(1e-6, 1 - smEnd); });
  const gp = P.gap * (1 - mg), tailK = 1 - smTail;                  // 缝隙随着合并慢慢变小
  const wsSum = ws.reduce((a, b) => a + b, 0);
  const c = (u0 + u1) / 2, pitch = Math.max(1, (u1 - u0) - gp * (n - 1)) / n;
  const left0s = new Array(n), wd = new Array(n);
  const fillSide = (idxs, a, b) => {                // 在 [a, b] 里把这一侧的条排满（两侧各自铺满，所以整体始终以中心为轴）
    if (!idxs.length) return;
    const avail = Math.max(1, (b - a) - gp * (idxs.length - 1)), sum = idxs.reduce((s, i) => s + ws[i], 0);
    let u = a;
    for (const i of idxs) { wd[i] = avail * ws[i] / sum; left0s[i] = u; u += wd[i] + gp; }
  };
  const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);
  if (n % 2) {
    const mi = (n - 1) / 2, wc = (pitch * n) * ws[mi] / wsSum;   // 中间那根占的比例
    wd[mi] = wc; left0s[mi] = c - wc / 2;
    fillSide(range(0, mi), u0, c - wc / 2 - gp);
    fillSide(range(mi + 1, n), c + wc / 2 + gp, u1);
  } else {
    // 偶数条：中心是两根之间的缝。合并时缝按两侧权重和的比例挪开，这样最后总有一侧的那根占满整张
    const sL = ws.slice(0, n / 2).reduce((a, b) => a + b, 0), sR = wsSum - sL;
    const q = 1 + mg * 10, aL = Math.pow(sL, q), aR = Math.pow(sR, q);          // 指数让占优的一侧越来越占满
    const bnd = c;                                                  // 对称：中线不动，两边的条往中间靠拢
    fillSide(range(0, n / 2), u0, bnd - gp / 2);
    fillSide(range(n / 2, n), bnd + gp / 2, u1);
  }
  const K = 14, vm = (v0 + v1) / 2;
  const S = [];
  for (let i = 0; i < n; i++) {
    const R = Rs[i], RE = mk(seed + 555, keys[i]), RS = mk(P.hsSeed * 977 + (vertical ? 1 : 2), keys[i]);
    const w = wd[i], left0 = left0s[i];
    const pull = pulls[i] || 0;      // 被抽拉出去 / 缩回的距离
    // 条头参差：可以选哪一端（默认两端）
    const rr1 = R(), rr2 = R();
    const E = vertical ? P.extV : P.extH, rs = vertical ? P.ragV : P.ragH, side = rs === 'ext' ? E.side : rs;
    const t1 = (side === 'start' || side === 'both') ? m * P.rag * Math.pow(rr1, 1.5) * tailK : 0;
    const t2 = (side === 'end' || side === 'both') ? m * P.rag * Math.pow(rr2, 1.5) * tailK : 0;
    // 延伸出去的一段：横竖各自设置哪一端、多长、长度随不随机（0 = 全部一样长）
    const e1 = RE(), e2 = RE();
    const x1 = (E.side === 'start' || E.side === 'both') ? E.len * (1 - E.rand * e1) * tailK : 0;
    const x2 = (E.side === 'end' || E.side === 'both') ? E.len * (1 - E.rand * e2) * tailK : 0;
    const vs = v0 - t1 - x1, ve = v1 + t2 + x2;
    const lam = 250 + R() * 300, ph = R() * T;
    const tilt = Math.tan((R() - 0.5) * 2 * P.tilt * Math.PI / 180) * tailK, wob = P.wob * (0.4 + R() * 0.6) * tailK;   // 拉满时占满的那一根变成笔直的方块
    const left = [], right = [];
    for (let k = 0; k <= K; k++) {
      const v = vs + (ve - vs) * k / K;
      const d = wob * Math.sin(T * v / lam + ph) + tilt * (v - vm);
      left.push([left0 + d, v + pull]); right.push([left0 + w + d, v + pull]);
    }
    // 内容打乱：沿着条滑动一段，或者换成旁边某根条的图像
    const r1 = RS(), r2 = RS(), r3 = RS(), r4 = RS();
    let along = P.follow ? pull : 0, across = 0;
    if (r1 < P.hsP) along += (r2 * 2 - 1) * P.hsAmt * tailK;
    if (r3 < P.hsSwap) across = (Math.floor(r4 * 7) - 3) * pitch * (tailK > 0.5 ? 1 : 0);
    S.push({ thin: w < 0.6, left, right, tone: (R() - 0.5) * 2 * P.tone, idx: i, vertical, off: vertical ? [across, along] : [along, across] });
  }
  return S.map(st => ({ pts: st.left.concat(st.right.slice().reverse()).map(([a, b]) => vertical ? [a, b] : [b, a]),
                        tone: st.tone, idx: st.idx, vertical: st.vertical, off: st.off, thin: st.thin }));
}




function makeStrips(n, vertical, seed, P, W, H, pulls) {
  const center = P.layout !== 'left';
  if (center) return makeStripsSym(n, vertical, seed, P, W, H, pulls);
  const mk = (s, key) => { const r = mulberry32((Math.imul(s | 0, 2654435761) ^ (Math.imul(key, 40503) + Math.imul(key * key, 7919) + 12345)) | 0); r(); r(); r(); return r; };
  const keys = Array.from({ length: n }, (_, i) => 2 * i - (n - 1));      // 离中心的位置：0 = 正中那根
  const R0 = P.rect, m = R0.m;
  const u0 = vertical ? R0.x0 : R0.y0, u1 = vertical ? R0.x1 : R0.y1;
  const v0 = vertical ? R0.y0 : R0.x0, v1 = vertical ? R0.y1 : R0.x1;
  // 随机数：对称排法按“离中心第几根”取；从左排法按“从左数第几根”依次取
  const Rl = mulberry32(seed), RSl = mulberry32(P.hsSeed * 977 + (vertical ? 1 : 2)), REl = mulberry32(seed + 555);
  const Rs = center ? keys.map(k => mk(seed, k)) : null;
  const ws = center ? Rs.map(r => 1 + (r() - 0.5) * 2 * P.var) : Array.from({ length: n }, () => 1 + (Rl() - 0.5) * 2 * P.var);
  const mg = vertical ? P.mergeV : P.mergeH, dom = vertical ? P.domI : P.domJ;
  let im = dom !== undefined ? dom : 0;
  if (mg > 0) {                                                 // 合并：每根条随机分到一个“名次”，名次最高的那根越来越宽，其余按名次差被压细。宽的条散在各处，不是固定在中间
    const sc = Array.from({ length: n }, (_, i) => mk(seed + 4242, keys[i])());
    if (dom !== undefined) sc[dom] = 2;
    const smax = Math.max(...sc), t = Math.pow(mg, 2.5) * 14;
    im = sc.indexOf(smax);
    for (let i = 0; i < n; i++) ws[i] *= (i === im) ? 1 : Math.exp(-t * (smax - sc[i]));
  }
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const smEnd = ss(0.88, 1, mg), smTail = ss(0.7, 1, mg);        // 快拉满时：其余条缩到没有，缝隙、条头参差、延伸也一起收掉
  if (vertical) P.survI = im; else P.survJ = im;                  // 拉满时留下的那根，给“正负决定留 A 还是 B”用
  if (smEnd > 0) { ws.forEach((_, i) => { if (i !== im) ws[i] *= Math.max(1e-6, 1 - smEnd); }); }
  const gp = P.gap * (1 - smEnd), tailK = 1 - smTail;
  const wsSum = ws.reduce((a, b) => a + b, 0) || 1, Ltot = u1 - u0, c = (u0 + u1) / 2;
  const avail = Math.max(1, Ltot - gp * (n - 1)), pitch = avail / n;
  const left0s = new Array(n), wd = new Array(n);
  if (!center) {
    let u = u0;
    for (let i = 0; i < n; i++) { wd[i] = avail * ws[i] / wsSum; left0s[i] = u; u += wd[i] + gp; }
  } else {
    const fillSide = (idxs, a, b) => {
      if (!idxs.length) return;
      const av = Math.max(1, (b - a) - gp * (idxs.length - 1)), sum = idxs.reduce((s, i) => s + ws[i], 0) || 1;
      let u = a;
      for (const i of idxs) { wd[i] = av * ws[i] / sum; left0s[i] = u; u += wd[i] + gp; }
    };
    const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);
    const odd = n % 2 === 1, mi = (n - 1) / 2;
    const L = odd ? range(0, mi) : range(0, n / 2), Rr = odd ? range(mi + 1, n) : range(n / 2, n);
    const sL = L.reduce((s, i) => s + ws[i], 0), sR = Rr.reduce((s, i) => s + ws[i], 0);
    const q = 1 + mg * 10, aL = Math.pow(sL, q), aR = Math.pow(sR, q);       // 合并时中线往占优的一侧挪，占优的那根才能占满
    let share = aL + aR > 1e-300 ? aL / (aL + aR) : 0.5;
    if (odd) share = 0.5 + (share - 0.5) * (sL + sR) / ((sL + sR + ws[mi]) || 1);      // 正中那根占优时，中线不动
    const bnd = c + Ltot * (share - 0.5) * (odd ? ss(0.8, 1, mg) : Math.min(1, mg * 3));      // 奇数条：只在快拉满时才挪中线（平时和 12-13-d 一样不动）
    if (odd) {
      const wc = avail * ws[mi] / wsSum;
      wd[mi] = wc; left0s[mi] = bnd - wc / 2;
      fillSide(L, u0, bnd - wc / 2 - gp); fillSide(Rr, bnd + wc / 2 + gp, u1);
    } else { fillSide(L, u0, bnd - gp / 2); fillSide(Rr, bnd + gp / 2, u1); }
  }
  const K = 14, vm = (v0 + v1) / 2;
  const S = [];
  for (let i = 0; i < n; i++) {
    const R = center ? Rs[i] : Rl, RE = center ? mk(seed + 555, keys[i]) : REl, RS = center ? mk(P.hsSeed * 977 + (vertical ? 1 : 2), keys[i]) : RSl;
    const w = wd[i], left0 = left0s[i];
    const pull = pulls[i] || 0;
    const rr1 = R(), rr2 = R();
    const E = vertical ? P.extV : P.extH, rs = vertical ? P.ragV : P.ragH, side = rs === 'ext' ? E.side : rs;
    const t1 = (side === 'start' || side === 'both') ? m * P.rag * Math.pow(rr1, 1.5) * tailK : 0;
    const t2 = (side === 'end' || side === 'both') ? m * P.rag * Math.pow(rr2, 1.5) * tailK : 0;
    const e1 = RE(), e2 = RE();
    const x1 = (E.side === 'start' || E.side === 'both') ? E.len * (1 - E.rand * e1) * tailK : 0;
    const x2 = (E.side === 'end' || E.side === 'both') ? E.len * (1 - E.rand * e2) * tailK : 0;
    const vs = v0 - t1 - x1, ve = v1 + t2 + x2;
    const lam = 250 + R() * 300, ph = R() * T;
    const tilt = Math.tan((R() - 0.5) * 2 * P.tilt * Math.PI / 180) * tailK, wob = P.wob * (0.4 + R() * 0.6) * tailK;
    const left = [], right = [];
    for (let k = 0; k <= K; k++) {
      const v = vs + (ve - vs) * k / K;
      const d = wob * Math.sin(T * v / lam + ph) + tilt * (v - vm);
      left.push([left0 + d, v + pull]); right.push([left0 + w + d, v + pull]);
    }
    const r1 = RS(), r2 = RS(), r3 = RS(), r4 = RS();
    let along = P.follow ? pull : 0, across = 0;
    if (r1 < P.hsP) along += (r2 * 2 - 1) * P.hsAmt;
    if (r3 < P.hsSwap) across = (Math.floor(r4 * 7) - 3) * pitch;
    S.push({ thin: w < 0.6, left, right, tone: (R() - 0.5) * 2 * P.tone, idx: i, vertical, off: vertical ? [across, along] : [along, across] });
  }
  return S.map(st => ({ pts: st.left.concat(st.right.slice().reverse()).map(([a, b]) => vertical ? [a, b] : [b, a]),
                        tone: st.tone, idx: st.idx, vertical: st.vertical, off: st.off, thin: st.thin }));
}

function polyPath(c, pts) {
  c.beginPath();
  pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
  c.closePath();
}

// 图像 C → 每个交叉点一个 0/1（1 = 竖条在上）。C 缩放到“条数 × 条数”的小网格，再用选定的方式转成黑白。
function sampleC(P, W, H) {
  const n = P.nW, r = P.nH, R0 = P.rect, ww = Math.max(1, R0.x1 - R0.x0), hh = Math.max(1, R0.y1 - R0.y0);
  const sm = document.createElement('canvas');
  sm.width = n; sm.height = r;
  const c = sm.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff'; c.fillRect(0, 0, n, r);
  c.imageSmoothingQuality = 'high';
  c.setTransform(n / ww, 0, 0, r / hh, -R0.x0 * n / ww, -R0.y0 * r / hh);   // 编织区域 → 小网格
  drawLayer(c, layers.C, W, H, 1);
  const d = c.getImageData(0, 0, n, r).data, g = new Float32Array(n * r);
  for (let i = 0; i < g.length; i++) g[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
  const shift = P.cThr - 0.5, alg = P.cAlgo, hx = Math.floor(n / 2), hy = Math.floor(r / 2);
  let res;
  if (DIFFUSE[alg]) res = diffuse(g, n, r, DIFFUSE[alg], shift);
  else {
    res = new Uint8Array(n * r);
    const bm = BAYER[alg];
    for (let j = 0; j < r; j++) for (let i = 0; i < n; i++) {
      const sh = g[j * n + i] + shift;
      res[j * n + i] = (alg === 'random' ? sh > rnd(i - hx, j - hy) : bm ? sh > bm[mod(j, bm.length)][mod(i, bm.length)] : sh > 0.5) ? 1 : 0;
    }
  }
  return res;
}

// ---- “连成整块”用到的辅助函数 ----
// 一根条的两条长边：a = 靠前（左 / 上）的那条，b = 靠后（右 / 下）的那条，都按沿条方向从小到大排列
function edgePts(st) { const n = st.pts.length / 2; return { a: st.pts.slice(0, n), b: st.pts.slice(n).reverse() }; }
// 两根相邻的条之间的缝所在的区域（两边各多盖进条里 1.2px，把切边线也盖住）
// 把从 first 到 last 的一排相邻的条当成一整条：前一根的前沿 + 后一根的后沿
// 同时把这一排条和旁边那根条（prev / next）之间的空隙也算进去：条各自会漂移，它们之间可能空出一小段，横缝在那里会露出底纸
function mergeStrips(first, last, prev, next) {
  const e1 = edgePts(first), e2 = edgePts(last);
  const polys = [e1.a.concat(e2.b.slice().reverse())];
  if (prev) polys.push(edgePts(prev).b.concat(e1.a.slice().reverse()));
  if (next) polys.push(e2.b.concat(edgePts(next).a.slice().reverse()));
  return { polys };
}
// 把几块多边形合成一个裁剪区域（统一方向，重叠的部分取并集）
function clipPolys(c, polys) {
  c.beginPath();
  for (const p of polys) {
    let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
    const pp = a < 0 ? p.slice().reverse() : p;
    pp.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath();
  }
  c.clip();
}
function bridgePoly(br) {
  const e1 = edgePts(br.S1), e2 = edgePts(br.S2), vert = br.vertical;
  const sh = (pts, du) => pts.map(p => vert ? [p[0] + du, p[1]] : [p[0], p[1] + du]);
  const avg = pts => pts.reduce((s, p) => s + (vert ? p[0] : p[1]), 0) / pts.length;
  br.umid = (avg(e1.b) + avg(e2.a)) / 2;                        // 缝的中线：上半用前一根的内容，下半用后一根的
  return sh(e1.b, -2.2).concat(sh(e2.a, 2.2).reverse());
}
function fillBridgeMask(c, br) {                                  // 在蒙版里把连接处涂上（限制在被压住的那根条的宽度内）
  const kk = c._k || 1;
  c.save();
  c.setTransform(kk, 0, 0, kk, 0, 0);
  clipPolys(c, br.clip.polys);
  c.beginPath(); br.poly.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath();
  c.fillStyle = '#000'; c.fill();
  c.restore();
}
function drawBridge(c, br, src) {                                  // 在图层里画上连接处的内容（图像或纯色）
  const k = c._k || 1;
  for (let half = 0; half < 2; half++) {
    const S = half === 0 ? br.S1 : br.S2, big = 1e6;
    c.save();
    c.setTransform(k, 0, 0, k, 0, 0);
    clipPolys(c, br.clip.polys);
    c.beginPath(); br.poly.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.clip();
    c.beginPath();
    const o1 = half === 0 ? 0.6 : -0.6;                           // 两半在中线处互相多盖 0.6px，避免中间出现抗锯齿的细线
    if (br.vertical) c.rect(half === 0 ? -big : br.umid - 0.6, -big, half === 0 ? br.umid + o1 + big : big, 2 * big);
    else c.rect(-big, half === 0 ? -big : br.umid - 0.6, 2 * big, half === 0 ? br.umid + o1 + big : big);
    c.clip();
    if (S.fill) { c.fillStyle = S.fill; c.fillRect(-big, -big, 2 * big, 2 * big); }
    else { c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(src, S.off[0] * k, S.off[1] * k); }
    c.restore();
  }
}

function composeHand(s) {
  const W = CW(), H = CH();
  const k = Math.min(s, Math.sqrt(25e6 / (W * H)));          // 内存保护：太大的导出自动降到约 2500 万像素
  const w = Math.round(W * k), h = Math.round(H * k);
  const P = readHW(), onlyStrips = P.kind === 'strips', vert = P.stripDir === 'v';
  const newCanvas = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const base = c => { c.setTransform(k, 0, 0, k, 0, 0); c._k = k; return c; };

  let topTab = null;                                                // 每个交叉点谁在上面（1 = 竖条 A 在上）
  if (!onlyStrips) {
    const useC = P.draft === 'imageC' && layers.C.img;           // 没导入 C 时先用平纹代替
    const cTop = useC ? sampleC(P, W, H) : null;
    const pat = (P.draft === 'random' || useC) ? null : (PATTERNS[P.draft] || PATTERNS.checker);
    const R = mulberry32(P.seed + 7);
    // 预设图案跟着 C 图层走：C 的位置 = 图案偏移，C 的缩放 = 图案缩放（和格子模式一致）
    const pitchX = Math.max(1, (P.rect.x1 - P.rect.x0) / P.nW), pitchY = Math.max(1, (P.rect.y1 - P.rect.y0) / P.nH);
    const sI = Math.round(layers.C.x / pitchX), sJ = Math.round(layers.C.y / pitchY), sc = Math.max(0.2, layers.C.scale);
    const hx = Math.floor(P.nW / 2), hy = Math.floor(P.nH / 2);
    topTab = new Uint8Array(P.nW * P.nH);
    for (let i = 0; i < P.nW; i++) for (let j = 0; j < P.nH; j++)
      topTab[j * P.nW + i] = ((cTop ? cTop[j * P.nW + i] === 1 : pat ? !!pat(Math.floor((i - hx - sI) / sc), Math.floor((j - hy - sJ) / sc)) : R() > 0.5) !== P.cInv) ? 1 : 0;   // 反相对所有织法都生效
    // 合并滑条的正负：正 = 最后只剩 B，负 = 最后只剩 A。找离中心最近、上下关系对得上的那一对条
    if (P.layout === 'left' && P.mergeSign && P.mergeV > 0 && P.nW > 0 && P.nH > 0) {
      const want = P.mergeSign > 0 ? 0 : 1, ci = (P.nW - 1) / 2, cj = (P.nH - 1) / 2;
      const cand = [];
      for (let i = 0; i < P.nW; i++) for (let j = 0; j < P.nH; j++) if (topTab[j * P.nW + i] === want) cand.push([i, j]);
      const best = cand.length ? cand[Math.floor(mulberry32(P.seed + 31337)() * cand.length)] : null;     // 在上下关系对得上的交叉点里，按种子随机挑一个
      if (best) { P.domI = best[0]; P.domJ = best[1]; }
    }
  }

  // 左右对称的合并：挑选中间变宽的是“正中一根”还是“两边两根”，让它们的交叉点本来就是要留下的那张图（正 = B，负 = A），这样合并时不用硬换上下
  P.symV = P.symH = undefined; P.symForce = false;
  if (!onlyStrips && P.layout !== 'left' && topTab && Math.max(P.mergeV, P.mergeH) > 0) {
    const winOf = (n, m) => n % 2 ? (m === 'c' ? [(n - 1) / 2] : [(n - 3) / 2, (n + 1) / 2].filter(i => i >= 0 && i < n)) : [n / 2 - 1, n / 2];
    const want = P.mergeSign > 0 ? 0 : P.mergeSign < 0 ? 1 : null;
    const opts = [];
    for (const mh of (P.nH % 2 ? ['p', 'c'] : ['p'])) for (const mv of (P.nW % 2 ? ['c', 'p'] : ['p'])) {      // 先试：横条两根、竖条正中一根（和 gif 一样）
      const cr = []; winOf(P.nW, mv).forEach(i => winOf(P.nH, mh).forEach(j => cr.push(topTab[j * P.nW + i])));
      const w = want === null ? cr[0] : want;
      if (cr.length && cr.every(x => x === w)) opts.push([mv, mh]);
    }
    if (opts.length) { P.symV = opts[0][0]; P.symH = opts[0][1]; } else P.symForce = true;
  }
  let warp, weft;                                                  // warp = 竖条，weft = 横条
  if (onlyStrips) {                                                // 只切条：只有一个方向
    const list = makeStrips(vert ? P.nW : P.nH, vert, P.seed, P, W, H, vert ? hwPull.v : hwPull.h);
    warp = vert ? list : []; weft = vert ? [] : list;
  } else {
    warp = makeStrips(P.nW, true, P.seed, P, W, H, hwPull.v);        // 竖条，来自 A
    weft = makeStrips(P.nH, false, P.seed + 101, P, W, H, hwPull.h); // 横条，来自 B
  }
  if (!onlyStrips && P.layout !== 'left' && P.winV && P.winH && Math.max(P.mergeV, P.mergeH) >= 0.9 && P.symForce) {   // 找不到合适的组合时，才在最后统一：中间留下的几个交叉点统一成同一张图（正 = B，负 = A），拉满时才只剩一张图
    const cr = []; P.winV.forEach(i => P.winH.forEach(j => cr.push(j * P.nW + i)));
    const want = P.mergeSign > 0 ? 0 : P.mergeSign < 0 ? 1 : topTab[cr[0]];
    cr.forEach(q => { topTab[q] = want; });
  }
  P.edgeK = 1 - Math.min(1, Math.max(0, (Math.max(P.mergeV, P.mergeH) - 0.88) / 0.12));
  hwGeom = { warp, weft };                                           // 给“抽拉”工具用
  // 每根条取自哪张图（只切条时可以 A、B 交替）
  const isA = st => onlyStrips ? (P.stripSrc === 'A' || (P.stripSrc === 'alt' && st.idx % 2 === 0)) : st.vertical;
  // 纯色模式：给每根条算出（或取手动设置的）颜色
  hwGeom.colors = P.fill === 'image' ? null : assignFills(warp, weft, P, W, H, isA);


  // ---- 编织：每个交叉点谁在上面 ----
  let mWarpAll = null, mWarp = null, mCross = null, topArr = null, bridges = null;
  if (!onlyStrips) {
    mWarpAll = newCanvas(); mCross = newCanvas(); topArr = topTab.slice();
    const ca = base(mWarpAll.getContext('2d')), cc = base(mCross.getContext('2d'));
    ca.fillStyle = '#000'; warp.forEach(st => { polyPath(ca, st.pts); ca.fill(); });
    cc.fillStyle = '#000';
    for (let i = 0; i < P.nW; i++) for (let j = 0; j < P.nH; j++) {
      const warpTop = !!topTab[j * P.nW + i];
      if (warpTop) continue;
      cc.save(); polyPath(cc, weft[j].pts); cc.clip(); polyPath(cc, warp[i].pts); cc.fill(); cc.restore();
    }
    // “连成整块”：同一根条在相邻两个交叉点都压在上面时，把它们之间的缝补上（块中间就没有细横线 / 细竖线了）
    if (P.join) {
      bridges = [];
      // 竖着：相邻两根横条（j、j+1）在连续的几根竖条上都是横条压上 → 补上这几根竖条（包括它们之间的竖缝）范围内的横缝
      for (let j = 0; j < P.nH - 1; j++) {
        let i = 0;
        while (i < P.nW) {
          const wt = ii => !topArr[j * P.nW + ii] && !topArr[(j + 1) * P.nW + ii];
          if (!wt(i)) { i++; continue; }
          let i1 = i; while (i1 + 1 < P.nW && wt(i1 + 1)) i1++;
          bridges.push({ kind: 'w', S1: weft[j], S2: weft[j + 1], clip: mergeStrips(warp[i], warp[i1], warp[i - 1], warp[i1 + 1]), vertical: false });
          i = i1 + 1;
        }
      }
      // 横着：相邻两根竖条（i、i+1）在连续的几根横条上都是竖条压上 → 补上它们之间的竖缝
      for (let i = 0; i < P.nW - 1; i++) {
        let j = 0;
        while (j < P.nH) {
          const vt = jj => topArr[jj * P.nW + i] && topArr[jj * P.nW + i + 1];
          if (!vt(j)) { j++; continue; }
          let j1 = j; while (j1 + 1 < P.nH && vt(j1 + 1)) j1++;
          bridges.push({ kind: 'v', S1: warp[i], S2: warp[i + 1], clip: mergeStrips(weft[j], weft[j1], weft[j - 1], weft[j1 + 1]), vertical: true });
          j = j1 + 1;
        }
      }
      for (const b of bridges) b.poly = bridgePoly(b);
      for (const b of bridges) if (b.kind === 'w') fillBridgeMask(cc, b);              // 横条压住的连接处：并入“横条压上”的蒙版
    }
    mWarp = newCanvas();                                          // 竖条可见部分 = 竖条 − 横条压住的交叉区域
    const mv = mWarp.getContext('2d');
    mv.drawImage(mWarpAll, 0, 0); mv.globalCompositeOperation = 'destination-out'; mv.drawImage(mCross, 0, 0);
    if (bridges) {
      mv.globalCompositeOperation = 'source-over'; mv._k = k;
      for (const b of bridges) if (b.kind === 'v') { fillBridgeMask(mv, b); fillBridgeMask(ca, b); }   // 竖条压住的连接处：并入“竖条可见”的蒙版
    }
  }

  hwGeom.top = topArr; hwGeom.nW = P.nW;                              // 点选条时判断“压在上面的是哪一根”

  // ---- 只看蒙版：黑 = A，灰 = B ----
  if ($('hwShowMask').checked) {
    const mo = newCanvas(), mc = mo.getContext('2d');
    mc.fillStyle = '#fff'; mc.fillRect(0, 0, w, h);
    base(mc);
    if (onlyStrips) {
      [...warp, ...weft].forEach(st => { polyPath(mc, st.pts); mc.fillStyle = isA(st) ? '#000' : '#cfcfcf'; mc.fill(); });
    } else {
      mc.fillStyle = '#cfcfcf'; weft.forEach(st => { polyPath(mc, st.pts); mc.fill(); });
      mc.setTransform(1, 0, 0, 1, 0, 0); mc.drawImage(mWarp, 0, 0);
    }
    return mo;
  }

  // ---- 把来源图按“每根条的形状”裁出来 ----
  const srcA = newCanvas(), srcB = newCanvas();
  paintSource(srcA.getContext('2d'), 'A', W, H, k);
  paintSource(srcB.getContext('2d'), 'B', W, H, k);
  const stripLayer = (strips, src) => {
    const L = newCanvas(), c = L.getContext('2d');
    c._k = k;
    for (const st of strips) {
      if (st.thin) continue;                                             // 合并到极端时宽度为 0 的条不画（连切边线也不画）
      c.save();
      base(c); polyPath(c, st.pts);
      if (st.fill) { c.fillStyle = st.fill; c.fill(); }                  // 纯色条
      c.clip();
      c.setTransform(1, 0, 0, 1, 0, 0);
      const ox = st.off[0] * k, oy = st.off[1] * k;
      if (st.fill) { /* 纯色：已经填好了 */ }
      else if (!ox && !oy) c.drawImage(src, 0, 0);
      else for (const wy of oy ? [-h, 0, h] : [0]) for (const wx of ox ? [-w, 0, w] : [0]) c.drawImage(src, ox + wx, oy + wy);   // 图像滑动（循环）
      if (st.tone) { c.fillStyle = st.tone > 0 ? `rgba(255,255,255,${st.tone})` : `rgba(0,0,0,${-st.tone})`; c.fillRect(0, 0, w, h); }
      c.restore();
      base(c); polyPath(c, st.pts);
      if (P.edge > 0) { c.lineWidth = P.style === 'flat' ? 1 : 1.2; c.strokeStyle = `rgba(0,0,0,${P.edge * (P.edgeK === undefined ? 1 : P.edgeK)})`; c.stroke(); }     // 很细的切边线（可以调到 0）
    }
    return L;
  };

  // ---- 底纸 / 背景底图 ----
  const bgc = newCanvas(), bg = bgc.getContext('2d');
  if (!P.paperClear) { bg.fillStyle = P.paper; bg.fillRect(0, 0, w, h); }
  paintSource(bg, 'D', W, H, k);                                 // 有背景底图就盖在底纸上（条与条的缝隙会透出它）
  const out = newCanvas(), o = out.getContext('2d');
  o.drawImage(bgc, 0, 0);

  // 投影：只落在“被压住的那一层”或底纸上，同一根条不会给自己投影（拟真风格才有）
  const shadowOnly = (img, a, exclude) => {
    const t = newCanvas(), g = t.getContext('2d');
    g.shadowColor = `rgba(25,18,8,${a})`; g.shadowBlur = P.soft * k;
    g.shadowOffsetX = P.soft * 0.35 * k; g.shadowOffsetY = P.soft * 0.5 * k;
    g.drawImage(img, 0, 0);
    g.shadowColor = 'transparent';
    g.globalCompositeOperation = 'destination-out';
    g.drawImage(img, 0, 0);                                      // 去掉条本身，只剩投影
    if (exclude) g.drawImage(exclude, 0, 0);                     // 再去掉不该有投影的地方
    return t;
  };
  const real = P.style === 'real' && P.shadow > 0;

  if (onlyStrips) {
    const L = newCanvas(), lg = L.getContext('2d');
    lg.drawImage(stripLayer([...warp, ...weft].filter(isA), srcA), 0, 0);
    lg.drawImage(stripLayer([...warp, ...weft].filter(st => !isA(st)), srcB), 0, 0);
    if (real) o.drawImage(shadowOnly(L, P.shadow * 0.8, null), 0, 0);
    o.drawImage(L, 0, 0);
  } else {
    const Lv = stripLayer(warp, srcA), Lw = stripLayer(weft, srcB);
    if (bridges && bridges.length) {                              // 在连接处补上内容（这一步会盖住缝和切边线）
      for (const b of bridges) {
        if (b.kind === 'w') drawBridge(Lw.getContext('2d'), b, srcB); else drawBridge(Lv.getContext('2d'), b, srcA);
      }
    }
    const lv = Lv.getContext('2d');
    lv.globalCompositeOperation = 'destination-in'; lv.drawImage(mWarp, 0, 0);          // 只留下竖条压在上面的部分
    const lwTop = newCanvas(), lt = lwTop.getContext('2d');
    lt.drawImage(Lw, 0, 0); lt.globalCompositeOperation = 'destination-in'; lt.drawImage(mCross, 0, 0);   // 横条压在上面的交叉块
    if (real) o.drawImage(shadowOnly(Lw, P.shadow * 0.8, null), 0, 0);                  // 横条落在底纸上的投影
    o.drawImage(Lw, 0, 0);
    if (real) o.drawImage(shadowOnly(Lv, P.shadow, mWarpAll), 0, 0);                    // 竖条的投影：落在横条和底纸上，不落在竖条自己身上
    o.drawImage(Lv, 0, 0);
    if (real) o.drawImage(shadowOnly(lwTop, P.shadow, Lw), 0, 0);                       // 横条压住竖条的投影：只落在竖条和底纸上
    o.drawImage(lwTop, 0, 0);
  }

  // 纸张颗粒（拟真风格才有）
  if (P.grain > 0) {
    const nc = document.createElement('canvas'); nc.width = nc.height = 256;
    const nx = nc.getContext('2d'), id = nx.createImageData(256, 256), G = mulberry32(P.seed + 13);
    for (let i = 0; i < 256 * 256; i++) {
      const v = 255 - Math.floor(G() * P.grain * 120);
      id.data.set([v, v, v, 255], i * 4);
    }
    nx.putImageData(id, 0, 0);
    const gt = newCanvas(), gx = gt.getContext('2d');             // 颗粒先画在副本上，再按原来的透明度裁切，透明的地方不会出现灰点
    gx.drawImage(out, 0, 0);
    gx.save(); gx.globalCompositeOperation = 'multiply'; gx.scale(k, k);
    gx.fillStyle = gx.createPattern(nc, 'repeat'); gx.fillRect(0, 0, W, H); gx.restore();
    gx.globalCompositeOperation = 'destination-in'; gx.drawImage(out, 0, 0);
    o.save(); o.globalCompositeOperation = 'copy'; o.drawImage(gt, 0, 0); o.restore();
  }

  // ---- 蒙版区域：只有区域里是编织，区域之外是一张完整的图（可以保留细切缝）----
  if (!($('limit').checked && shapes.length)) return out;
  const rc = regionCanvas(W, H, k);
  const full = newCanvas(), fg = full.getContext('2d');
  fg.drawImage(bgc, 0, 0);                                       // 先铺底纸 / 背景
  if (P.outside !== 'D') {                                       // 区域之外显示 A 或 B 整张图；选“背景”就只露出背景
    const outer = newCanvas(), og = outer.getContext('2d');
    paintSource(og, P.outside, W, H, k);
    if (P.slit === 'keep' && P.slitW > 0) {                      // 沿着条与条之间的缝把整张图“切开”，露出下面的背景 / 底纸
      const sl = newCanvas(), sg = base(sl.getContext('2d'));
      sg.lineJoin = 'round'; sg.lineCap = 'butt'; sg.strokeStyle = '#000'; sg.lineWidth = P.slitW;
      const sets = onlyStrips ? [warp, weft] : P.slitDir === 'h' ? [weft] : P.slitDir === 'v' ? [warp] : [weft, warp];
      for (const strips of sets) strips.forEach((st, i) => {
        const n = st.pts.length / 2, edges = [st.pts.slice(0, n)];   // 每根条的一侧边缘 = 条与条之间的缝
        if (i === strips.length - 1) edges.push(st.pts.slice(n));
        edges.forEach(l => { sg.beginPath(); l.forEach(([x, y], q) => q ? sg.lineTo(x, y) : sg.moveTo(x, y)); sg.stroke(); });
      });
      og.globalCompositeOperation = 'destination-out'; og.setTransform(1, 0, 0, 1, 0, 0); og.drawImage(sl, 0, 0);
    }
    fg.drawImage(outer, 0, 0);
  }
  const wc = out.getContext('2d');
  wc.globalCompositeOperation = 'destination-in'; wc.drawImage(rc, 0, 0);
  fg.drawImage(out, 0, 0);
  return full;
}

// ---------- 抽拉：在画布上竖着拖竖条、横着拖横条 ----------
let hwGeom = null, hwDrag = null;
function inPoly(pts, p) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function stripAt(strips, p, vertical) {
  let i = strips.findIndex(st => inPoly(st.pts, p));
  if (i >= 0) return i;
  let best = 0, bd = Infinity;                       // 没点在条里面：取横跨方向上最近的一根
  strips.forEach((st, k) => {
    const c = st.pts.reduce((a, q) => a + q[vertical ? 0 : 1], 0) / st.pts.length, d = Math.abs(c - p[vertical ? 0 : 1]);
    if (d < bd) { bd = d; best = k; }
  });
  return best;
}
function hwDown(p) { if (hwGeom) hwDrag = { start: p, axis: null, idx: null, base: 0 }; }
function hwMove(p) {
  const d = hwDrag;
  if (!d) return;
  const dx = p[0] - d.start[0], dy = p[1] - d.start[1];
  if (!d.axis) {
    if (Math.hypot(dx, dy) < 5 * dpx()) return;
    d.axis = Math.abs(dy) > Math.abs(dx) ? 'v' : 'h';             // 竖着拖 = 拉竖条
    if (!(d.axis === 'v' ? hwGeom.warp : hwGeom.weft).length) { d.axis = null; return; }   // 只切条时，另一个方向没有条
    d.idx = stripAt(d.axis === 'v' ? hwGeom.warp : hwGeom.weft, d.start, d.axis === 'v');
    d.base = hwPull[d.axis][d.idx] || 0;
  }
  hwPull[d.axis][d.idx] = d.base + (d.axis === 'v' ? dy : dx);
  queueRender();
}
function hwUp() {
  const d = hwDrag; hwDrag = null;
  if (d && d.idx !== null) pushHistory('Pull strip');
}
function drawPullOverlay(k) {
  if (!hwDrag || hwDrag.idx === null || !hwGeom) return;
  const st = (hwDrag.axis === 'v' ? hwGeom.warp : hwGeom.weft)[hwDrag.idx];
  if (!st) return;
  ctx.save(); ctx.lineWidth = Math.max(2, 2 * k); ctx.strokeStyle = '#e0245e'; ctx.setLineDash([6 * k, 4 * k]);
  ctx.beginPath(); st.pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.stroke();
  ctx.restore();
}
$('hwPullReset').addEventListener('click', () => { hwPull = { v: {}, h: {} }; queueRender(); pushHistory('Reset pulls'); });
$('hsRoll').addEventListener('click', () => { $('hsSeed').value = 1 + Math.floor(Math.random() * 99999); queueRender(); pushHistory('Reroll content shuffle'); });

// ---------- 模式切换 ----------
function syncHW() {
  const weave = $('hwKind').value === 'weave';
  $('hwWeaveBox').hidden = !weave;
  $('hwStripBox').hidden = weave;
  $('hwCBox').hidden = !(weave && $('hwDraft').value === 'imageC');
  $('hwRealBox').hidden = $('hwStyle').value !== 'real';       // 投影、颗粒、明暗差异只有“拟真”风格才用得上
  $('hwColorBox').hidden = $('hwFill').value === 'image';      // 纯色条的颜色设置
  $('hwPalRow').hidden = $('hwFill').value !== 'palette';
  $('hwPalWrap').hidden = $('hwFill').value !== 'custom';
}
$('hwDraft').addEventListener('change', () => {                   // 长条棋盘本来就该是整块的长条
  if ($('hwDraft').value === 'patBars' && !$('hwJoin').checked) { $('hwJoin').checked = true; queueRender(); pushHistory('Join blocks'); }
});
['hwDraft', 'hwKind', 'hwStyle', 'hwFill'].forEach(id => $(id).addEventListener('change', () => { syncHW(); syncTile(); }));
function setMode(m) {
  MODE = m;
  const r = document.querySelector(`input[name=mode][value=${m}]`);
  if (r) r.checked = true;
  document.querySelectorAll('[data-modes]').forEach(el => { el.hidden = el.dataset.modes !== m; });
  syncHW(); syncTile();
  if (typeof syncToolUI === 'function') syncToolUI();
  queueRender();
}
document.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', () => {
  setMode(r.value); pushHistory(r.value === 'hand' ? 'Mode: hand weave' : 'Mode: grid mask');
}));
$('hwShuffle').addEventListener('click', () => {
  $('hwSeed').value = 1 + Math.floor(Math.random() * 99999);
  queueRender(); pushHistory('Reshuffle');
});
