/* 스캔에 이미 찍힌 데이터백 날짜를 찾아, 그 바로 위에 바디 이름만 넣기.
   datestamp.py 의 _find_in / find_databack / databack_scan / put_body 를 그대로 옮김. */
"use strict";

const DB = (() => {
  // 사용자 스캔에서 잰 자리 (가로 프레임 기준 비율: x1 = 날짜 오른쪽 끝, top = 날짜 윗선, h = 숫자 높이/짧은 변)
  const DEFAULT = { F3: { x1: 0.893, top: 0.862, h: 0.028, angle: 0 }, F5: { x1: 0.901, top: 0.890, h: 0.031, angle: 0 } };
  const GENERIC = { x1: 0.901, top: 0.890, h: 0.031, angle: 0 };

  const median = arr => {
    const s = [...arr].sort((a, b) => a - b), n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  };

  // Python round (반올림이 .5 이면 짝수 쪽)
  const pyRound = x => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };
  const f32 = Math.fround;

  // Pillow BILINEAR resize 와 똑같이 (고정소수점 계수, 가로 먼저 8비트로 저장 후 세로)
  const PB = 22, ONE = 2 ** PB;
  function coeffs(inSize, outSize) {
    const scale = inSize / outSize, fs = Math.max(scale, 1), support = fs, ss = 1 / fs, out = [];
    for (let i = 0; i < outSize; i++) {
      const center = (i + 0.5) * scale;
      let xmin = Math.trunc(center - support + 0.5); if (xmin < 0) xmin = 0;
      let xmax = Math.trunc(center + support + 0.5); if (xmax > inSize) xmax = inSize;
      const n = xmax - xmin, w = []; let ww = 0;
      for (let x = 0; x < n; x++) { let t = Math.abs((x + xmin - center + 0.5) * ss); const v = t < 1 ? 1 - t : 0; w.push(v); ww += v; }
      out.push([xmin, w.map(v => { const k = ww ? v / ww : v; return k < 0 ? Math.trunc(-0.5 + k * ONE) : Math.trunc(0.5 + k * ONE); })]);
    }
    return out;
  }
  const clip8 = v => v >= ONE * 256 ? 255 : v <= 0 ? 0 : Math.floor(v / ONE);
  function resizeBand(ch, w, h, nw, nh) {      // ch: [R,G,B] Float32Array(w*h), 값은 0~255 정수
    const cx = coeffs(w, nw), cy = coeffs(h, nh);
    return ch.map(src => {
      const mid = new Uint8Array(nw * h);
      for (let y = 0; y < h; y++) for (let i = 0; i < nw; i++) {
        const [x0, ks] = cx[i]; let ss = ONE / 2;
        for (let k = 0; k < ks.length; k++) ss += src[y * w + x0 + k] * ks[k];
        mid[y * nw + i] = clip8(ss);
      }
      const out = new Float32Array(nw * nh);
      for (let j = 0; j < nh; j++) {
        const [y0, ks] = cy[j];
        for (let i = 0; i < nw; i++) {
          let ss = ONE / 2;
          for (let k = 0; k < ks.length; k++) ss += mid[(y0 + k) * nw + i] * ks[k];
          out[j * nw + i] = clip8(ss);
        }
      }
      return out;
    });
  }

  // (2r+1) 창의 최소/최대를 한 줄씩 (van Herk / Gil-Werman, 창 크기와 상관없이 빠름). 가장자리는 끝 픽셀 반복
  function line1d(src, off, step, n, r, isMin, out, buf) {
    const L = 2 * r + 1, m = n + 2 * r;
    const ext = buf.ext, g = buf.g, hh = buf.h;
    for (let i = 0; i < m; i++) ext[i] = src[off + Math.min(n - 1, Math.max(0, i - r)) * step];
    for (let i = 0; i < m; i++) {
      if (i % L === 0) g[i] = ext[i];
      else g[i] = isMin ? (ext[i] < g[i - 1] ? ext[i] : g[i - 1]) : (ext[i] > g[i - 1] ? ext[i] : g[i - 1]);
    }
    for (let i = m - 1; i >= 0; i--) {
      if (i === m - 1 || (i + 1) % L === 0) hh[i] = ext[i];
      else hh[i] = isMin ? (ext[i] < hh[i + 1] ? ext[i] : hh[i + 1]) : (ext[i] > hh[i + 1] ? ext[i] : hh[i + 1]);
    }
    for (let i = 0; i < n; i++) {
      const a = hh[i], b = g[i + 2 * r];
      out[off + i * step] = isMin ? (a < b ? a : b) : (a > b ? a : b);
    }
  }
  function minmax(src, w, h, r, isMin) {
    const n = Math.max(w, h) + 2 * r;
    const buf = { ext: new Float32Array(n), g: new Float32Array(n), h: new Float32Array(n) };
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) line1d(src, y * w, 1, w, r, isMin, tmp, buf);
    for (let x = 0; x < w; x++) line1d(tmp, x, w, h, r, isMin, out, buf);
    return out;
  }
  function tophat(a, w, h, k) {
    const c = a.map(v => Math.trunc(Math.min(255, Math.max(0, v))));
    const r = Math.floor(k / 2);
    const op = minmax(minmax(c, w, h, r, true), w, h, r, false);
    return a.map((v, i) => v - op[i]);
  }

  function runs(flags, maxGap) {
    const out = []; let s = -1, p = -1;
    for (let i = 0; i < flags.length; i++) {
      if (!flags[i]) continue;
      if (s < 0) { s = p = i; continue; }
      if (i - p > maxGap + 1) { out.push([s, p]); s = i; }
      p = i;
    }
    if (s >= 0) out.push([s, p]);
    return out;
  }

  // 마스크의 rows y0..y1 띠 안의 세로 덩어리들
  function blobs(M, w, y0, y1, ch, hexp) {
    const cols = new Uint8Array(w);
    for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) if (M[y * w + x]) cols[x] = 1;
    const out = [];
    for (const [s, e] of runs(cols, Math.max(1, Math.trunc(hexp * 0.18)))) {
      let n = 0, sy = 0, sx = 0, gr = 0, yt = -1, yb = -1;
      for (let y = y0; y < y1; y++) for (let x = s; x <= e; x++) {
        const i = y * w + x;
        if (!M[i]) continue;
        n++; sy += y - y0; sx += x - s;
        gr += ch[1][i] / Math.max(ch[0][i], 1);
        if (yt < 0) yt = y; yb = y;
      }
      if (!n) continue;
      const hb = yb - yt + 1;
      if (n < hexp * 0.6 || hb < hexp * 0.45) continue;   // 점 같은 잡티
      out.push({ s, e, t: yt, b: yb, h: hb, n, cy: y0 + sy / n, cx: s + sx / n, gr: gr / n });
    }
    return out;
  }

  function chain(bl, hmed) {
    const chains = []; let cur = [bl[0]];
    for (const b of bl.slice(1)) {
      if (b.s - cur[cur.length - 1].e <= 5.5 * hmed) cur.push(b);
      else { chains.push(cur); cur = [b]; }
    }
    chains.push(cur);
    let best = chains[0], bs = -1;
    for (const c of chains) { const s = c.reduce((t, x) => t + x.n, 0); if (s > bs) { bs = s; best = c; } }
    return best;
  }

  // 가로 프레임(W >= H) view 의 오른쪽 아래 띠에서 날짜 줄 찾기
  function findIn(view) {
    const W0 = view.W, H0 = view.H, sc = Math.min(1, 1400 / H0);
    const bx0 = Math.trunc(W0 * 0.45), by0 = Math.trunc(H0 * 0.76);
    const bx1 = Math.trunc(W0 * 0.995), by1 = Math.trunc(H0 * 0.99);
    let w = bx1 - bx0, h = by1 - by0;
    let ch = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = view.idx(bx0 + x, by0 + y), k = y * w + x;
      ch[0][k] = view.data[i]; ch[1][k] = view.data[i + 1]; ch[2][k] = view.data[i + 2];
    }
    if (sc < 1) {
      const nw = pyRound(w * sc), nh = pyRound(h * sc);
      ch = resizeBand(ch, w, h, nw, nh); w = nw; h = nh;
    }
    const [R, G, B] = ch, N = w * h, short = H0 * sc;
    const k = Math.max(5, Math.trunc(short * 0.014) | 1);
    const rc = new Float32Array(N);
    for (let i = 0; i < N; i++) rc[i] = R[i] - (G[i] + B[i]) / 2;
    const tC = tophat(rc, w, h, k), tR = tophat(R, w, h, k);
    const D = new Uint8Array(N), D2 = new Uint8Array(N);
    let dsum = 0;
    for (let i = 0; i < N; i++) {
      const warm = R[i] > G[i] && R[i] > B[i] + 15;
      const strong = tC[i] > 14 && (tR[i] > 12 || R[i] > 200);
      D[i] = warm && strong ? 1 : 0; dsum += D[i];
      D2[i] = warm && (strong || (tR[i] > 26 && tC[i] > 2)) ? 1 : 0;
    }
    if (dsum < 20) return null;
    const hexp = short * 0.031;
    const prof = new Float32Array(h);
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) s += D[y * w + x]; prof[y] = s; }
    const win = Math.max(3, Math.trunc(hexp));
    const sm = new Float32Array(h);
    for (let i = 0; i < h; i++) {
      let s = 0;
      for (let j = i - Math.floor(win / 2); j <= i + Math.floor((win - 1) / 2); j++) if (j >= 0 && j < h) s += prof[j];
      sm[i] = s;
    }
    const okB = (b, hmed) => 0.6 * hmed <= b.h && b.h <= 1.45 * hmed && (b.e - b.s) <= 3.2 * hmed;
    let best = null;
    for (let it = 0; it < 6; it++) {
      let yc = 0;
      for (let i = 1; i < h; i++) if (sm[i] > sm[yc]) yc = i;
      if (sm[yc] <= 0) break;
      const y0 = Math.max(0, yc - win), y1 = Math.min(h, yc + win);
      sm.fill(0, Math.max(0, yc - 2 * win), Math.min(h, yc + 2 * win));
      let bl = blobs(D, w, y0, y1, ch, hexp);
      if (bl.length < 2) continue;
      const hmed = median(bl.map(b => b.h));
      bl = bl.filter(b => okB(b, hmed));
      if (bl.length >= 2) {   // 색과 높이가 다른 덩어리는 버림 (노란 건물, 나뭇잎 등)
        const grm = median(bl.map(b => b.gr)), tm = median(bl.map(b => b.t)), bm = median(bl.map(b => b.b));
        bl = bl.filter(b => Math.abs(b.gr - grm) < 0.25 && Math.abs(b.t - tm) < 0.3 * hmed && Math.abs(b.b - bm) < 0.3 * hmed);
      }
      if (bl.length < 2) continue;
      const c = chain(bl, hmed);
      if (!(0.021 * short <= hmed && hmed <= 0.040 * short)) continue;   // 숫자 높이는 짧은 변의 2~4%
      const t0 = Math.trunc(Math.max(0, Math.min(...c.map(b => b.t)) - 0.25 * hmed));
      const t1 = Math.min(h, Math.trunc(Math.max(...c.map(b => b.b)) + 0.25 * hmed) + 1);
      const tm = median(c.map(b => b.t)), bm = median(c.map(b => b.b));
      const extra = blobs(D2, w, t0, t1, ch, hexp).filter(b => okB(b, hmed) && Math.abs(b.t - tm) < 0.3 * hmed && Math.abs(b.b - bm) < 0.3 * hmed);
      const left = extra.filter(b => b.e < c[0].s), right = extra.filter(b => b.s > c[c.length - 1].e);
      for (const b of left.reverse()) { if (c[0].s - b.e <= 5.5 * hmed) c.unshift(b); else break; }
      for (const b of right) { if (b.s - c[c.length - 1].e <= 5.5 * hmed) c.push(b); else break; }
      let ndig = 0;
      for (const b of c) { b.digits = Math.max(1, pyRound((b.e - b.s + 1) / (0.8 * hmed))); ndig += b.digits; }
      if (ndig < 3 || c.length < 2) continue;
      if (bx0 + c[c.length - 1].e / sc < W0 * 0.75) continue;     // 날짜 오른쪽 끝은 늘 프레임 오른쪽 1/4 안
      const length = c[c.length - 1].e - c[0].s;
      if (!(2.5 * hmed <= length && length <= 16 * hmed)) continue;
      const hs = c.map(b => b.h), mean = hs.reduce((a, b) => a + b, 0) / hs.length;
      const cv = Math.sqrt(hs.reduce((a, b) => a + (b - mean) ** 2, 0) / hs.length) / mean;
      const xs = c.map(b => b.cx), ys = c.map(b => b.cy), n = xs.length;
      const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
      let sxy = 0, sxx = 0;
      for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
      const slope = sxx ? sxy / sxx : 0, icpt = my - slope * mx;
      const resid = Math.max(...xs.map((x, i) => Math.abs(ys[i] - (slope * x + icpt))));
      if (Math.abs(slope) > 0.06 || resid > 0.35 * hmed || cv > 0.3) continue;
      const score = Math.min(ndig, 7) + 2 * (1 - cv) - resid / hmed * 2;
      const col = [0, 0, 0]; let cn = 0;
      const mark = new Uint8Array(N);
      for (const b of c) for (let y = t0; y < t1; y++) for (let x = b.s; x <= b.e; x++) { const i = y * w + x; if (D2[i]) mark[i] = 1; }
      for (let i = 0; i < N; i++) if (mark[i]) { col[0] += R[i]; col[1] += G[i]; col[2] += B[i]; cn++; }
      const cand = {
        x0: c[0].s, x1: c[c.length - 1].e, top: Math.min(...c.map(b => b.t)), bottom: Math.max(...c.map(b => b.b)),
        h: hmed, slope, n: ndig, score, color: col.map(v => Math.trunc(v / (cn || 1))),
      };
      if (!best || cand.score > best.score) best = cand;
    }
    if (!best) return null;
    const k1 = 1 / sc;
    best.x0 = bx0 + best.x0 * k1; best.x1 = bx0 + best.x1 * k1;
    best.top = by0 + best.top * k1; best.bottom = by0 + best.bottom * k1;
    best.h *= k1;
    best.angle = -Math.atan(best.slope) * 180 / Math.PI;   // + = 오른쪽이 위로
    return best;
  }

  // ================================================================ 새 방법 (datestamp.py _find_in2)
  // 짧고 곧은 붉은 획(7세그 막대)을 찾아 숫자로 묶고, 한 줄로 늘어선 것을 날짜로 본다. 작은 사진도 키워서 본다.
  // numpy float32 계산 순서를 그대로 따라 맥과 같은 값을 낸다.
  const DB_SHORT = 1400;

  function median32(arr) {
    const s = Float32Array.from(arr).sort(), n = s.length;
    return n % 2 ? s[(n - 1) / 2] : f32(f32(s[n / 2 - 1] + s[n / 2]) / 2);
  }

  // h x w 평균 (가운데 기준, 가장자리 반복). numpy 의 float32 cumsum 을 그대로 흉내
  function box(a, H, W, h, w) {
    const Hp = H + 2 * h, Wp = W + 2 * w, CW = Wp + 1;
    const c = new Float32Array((Hp + 1) * CW);
    for (let j = 0; j < Wp; j++) {
      const sx = Math.min(W - 1, Math.max(0, j - w));
      let run = 0;
      for (let i = 0; i < Hp; i++) { const sy = Math.min(H - 1, Math.max(0, i - h)); run = f32(run + a[sy * W + sx]); c[(i + 1) * CW + j + 1] = run; }
    }
    for (let i = 1; i <= Hp; i++) { let run = 0; for (let j = 1; j <= Wp; j++) { run = f32(run + c[i * CW + j]); c[i * CW + j] = run; } }
    const out = new Float32Array(H * W), hw = h * w, oy = h - Math.floor(h / 2), ox = w - Math.floor(w / 2);
    for (let y = 0; y < H; y++) {
      const Y0 = y + oy, Y1 = Y0 + h;
      for (let x = 0; x < W; x++) {
        const X0 = x + ox, X1 = X0 + w;
        let v = f32(c[Y1 * CW + X1] - c[Y0 * CW + X1]);
        v = f32(v - c[Y1 * CW + X0]); v = f32(v + c[Y0 * CW + X0]);
        out[y * W + x] = f32(v / hw);
      }
    }
    return out;
  }

  // 가늘고 곧은 가로/세로 획에 크게 반응 (np.roll 은 끝에서 감아 돌림)
  function ridge(f, H, W, L, t) {
    const hb = box(f, H, W, t, L), vb = box(f, H, W, L, t);
    const o = pyRound(1.5 * t) + 1, out = new Float32Array(H * W);
    const md = (v, n) => ((v % n) + n) % n;
    for (let y = 0; y < H; y++) {
      const ya = md(y - o, H), yb = md(y + o, H);
      for (let x = 0; x < W; x++) {
        const xa = md(x - o, W), xb = md(x + o, W), i = y * W + x;
        const hr = f32(hb[i] - f32(0.5 * f32(hb[ya * W + x] + hb[yb * W + x])));
        const vr = f32(vb[i] - f32(0.5 * f32(vb[y * W + xa] + vb[y * W + xb])));
        out[i] = hr > vr ? hr : vr;
      }
    }
    return out;
  }

  // PIL Image("F").rotate(angle, BILINEAR, expand=True, fillcolor)
  function rotateF(src, W, H, angle, fill) {
    const r = -angle * Math.PI / 180;
    const m = [Math.cos(r), Math.sin(r), 0, -Math.sin(r), Math.cos(r), 0];
    const tr = (x, y) => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
    [m[2], m[5]] = tr(-W / 2, -H / 2); m[2] += W / 2; m[5] += H / 2;
    const xs = [], ys = [];
    for (const [x, y] of [[0, 0], [W, 0], [W, H], [0, H]]) { const [a, b] = tr(x, y); xs.push(a); ys.push(b); }
    const nw = Math.ceil(Math.max(...xs)) - Math.floor(Math.min(...xs));
    const nh = Math.ceil(Math.max(...ys)) - Math.floor(Math.min(...ys));
    [m[2], m[5]] = tr(-(nw - W) / 2, -(nh - H) / 2);
    const out = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let xin = m[0] * (x + 0.5) + m[1] * (y + 0.5) + m[2];
      let yin = m[3] * (x + 0.5) + m[4] * (y + 0.5) + m[5];
      if (xin < 0 || xin >= W || yin < 0 || yin >= H) { out[y * nw + x] = fill; continue; }
      xin -= 0.5; yin -= 0.5;
      const xi = Math.floor(xin), yi = Math.floor(yin), dx = xin - xi, dy = yin - yi;
      const x0 = Math.min(W - 1, Math.max(0, xi)), x1 = Math.min(W - 1, Math.max(0, xi + 1));
      const yc = Math.min(H - 1, Math.max(0, yi));
      const a0 = src[yc * W + x0], a1 = src[yc * W + x1];
      let v1 = a0 + (a1 - a0) * dx, v2 = v1;
      if (yi + 1 >= 0 && yi + 1 < H) { const b0 = src[(yi + 1) * W + x0], b1 = src[(yi + 1) * W + x1]; v2 = b0 + (b1 - b0) * dx; }
      out[y * nw + x] = v1 + (v2 - v1) * dy;
    }
    return { d: out, W: nw, H: nh };
  }

  // 여러 방향의 긴 선 반응 (숫자보다 훨씬 긴 윤곽선 지우기용)
  function longLines(f, H, W, L, t) {
    const out = ridge(f, H, W, L, t);
    const fill = median32(f);
    for (const ang of [30, 60]) for (const sgn of [1, -1]) {
      const rim = rotateF(f, W, H, sgn * ang, fill);
      const rr = ridge(rim.d, rim.H, rim.W, L, t);
      const back = rotateF(rr, rim.W, rim.H, -sgn * ang, 0);
      const x0 = Math.floor((back.W - W) / 2), y0 = Math.floor((back.H - H) / 2);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const v = back.d[(y + y0) * back.W + x + x0];
        if (v > out[y * W + x]) out[y * W + x] = v;
      }
    }
    return out;
  }

  function dilate(m, H, W, rv, rh) {
    const out = Uint8Array.from(m);
    for (let d = 1; d <= rv; d++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (y >= d && m[(y - d) * W + x]) out[y * W + x] = 1;
      if (y + d < H && m[(y + d) * W + x]) out[y * W + x] = 1;
    }
    const m2 = Uint8Array.from(out);
    for (let d = 1; d <= rh; d++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x >= d && m2[y * W + x - d]) out[y * W + x] = 1;
      if (x + d < W && m2[y * W + x + d]) out[y * W + x] = 1;
    }
    return out;
  }

  // 이어진 덩어리들 (대각선 포함). boxes = [[x0, x1, y0, y1, 픽셀수]], lab = 덩어리 번호 지도
  function components(m, H, W, wantLab) {
    const sy = [], sx = [], ex = [], rowstart = new Int32Array(H + 1);
    for (let y = 0; y < H; y++) {
      rowstart[y] = sy.length;
      for (let x = 0; x < W; x++) {
        if (m[y * W + x] && (x === 0 || !m[y * W + x - 1])) {
          let e = x; while (e < W && m[y * W + e]) e++;
          sy.push(y); sx.push(x); ex.push(e); x = e;
        }
      }
    }
    rowstart[H] = sy.length;
    const n = sy.length;
    if (!n) return { boxes: [], lab: wantLab ? new Int32Array(H * W).fill(-1) : null };
    const par = Array.from({ length: n }, (_, i) => i);
    const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    for (let y = 1; y < H; y++) {
      const a1 = rowstart[y], b1 = rowstart[y + 1];
      let i = rowstart[y - 1], j = rowstart[y];
      while (i < a1 && j < b1) {
        if (sx[j] <= ex[i] && ex[j] >= sx[i]) { const ri = find(i), rj = find(j); if (ri !== rj) par[rj] = ri; }
        if (ex[i] < ex[j]) i++; else j++;
      }
    }
    const roots = Array.from({ length: n }, (_, i) => find(i));
    const u = [...new Set(roots)].sort((a, b) => a - b), rank = new Map(u.map((r, k) => [r, k]));
    const boxes = u.map(() => [1 << 30, 0, 1 << 30, 0, 0]);
    const lab = wantLab ? new Int32Array(H * W).fill(-1) : null;
    for (let i = 0; i < n; i++) {
      const k = rank.get(roots[i]), b = boxes[k];
      if (sx[i] < b[0]) b[0] = sx[i]; if (ex[i] - 1 > b[1]) b[1] = ex[i] - 1;
      if (sy[i] < b[2]) b[2] = sy[i]; if (sy[i] > b[3]) b[3] = sy[i];
      b[4] += ex[i] - sx[i];
      if (lab) for (let x = sx[i]; x < ex[i]; x++) lab[sy[i] * W + x] = k;
    }
    return { boxes, lab };
  }

  function findIn2(view) {
    const W0 = view.W, H0 = view.H, sc = DB_SHORT / H0;
    const bx0 = Math.trunc(W0 * 0.45), by0 = Math.trunc(H0 * 0.76);
    const bx1 = Math.trunc(W0 * 0.995), by1 = Math.trunc(H0 * 0.99);
    let w = bx1 - bx0, h = by1 - by0;
    let ch = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = view.idx(bx0 + x, by0 + y), k = y * w + x;
      ch[0][k] = view.data[i]; ch[1][k] = view.data[i + 1]; ch[2][k] = view.data[i + 2];
    }
    const nw = pyRound(w * sc), nh = pyRound(h * sc);
    ch = resizeBand(ch, w, h, nw, nh); w = nw; h = nh;
    const [R, G, B] = ch, N = w * h;
    const hexp = DB_SHORT * 0.031;
    const L = Math.trunc(0.35 * hexp), t = Math.max(2, pyRound(0.07 * hexp));
    const fr = new Float32Array(N);
    for (let i = 0; i < N; i++) fr[i] = f32(R[i] + f32(R[i] - f32(f32(G[i] + B[i]) / 2)));
    const r = ridge(fr, h, w, L, t);
    const absr = new Float32Array(N); for (let i = 0; i < N; i++) absr[i] = Math.abs(r[i]);
    const noise = Math.max(1.0, 1.48 * median32(absr));
    const rl = longLines(fr, h, w, Math.trunc(2 * hexp), t);
    const m = new Uint8Array(N); let msum = 0;
    for (let i = 0; i < N; i++) {
      const warm = R[i] > G[i] && R[i] > B[i] + 8;
      if (r[i] > 5 * noise && warm && rl[i] < f32(0.7 * r[i])) { m[i] = 1; msum++; }
    }
    if (msum < 30) return null;
    const rd = Math.max(1, pyRound(0.035 * hexp)), rv = rd;
    const md = dilate(m, h, w, rv, rd);
    const hmin = 0.021 * DB_SHORT, hmax = 0.040 * DB_SHORT;
    const { boxes, lab } = components(md, h, w, true);

    function digit(x0, x1, y0, y1, inSub, ref, loose) {
      const hh = y1 - y0 + 1, ww = x1 - x0 + 1;
      if (ref) {
        const rh = ref[1] - ref[0] + 1, e0 = Math.abs(y0 - ref[0]) / rh, e1 = Math.abs(y1 - ref[1]) / rh;
        if (loose) { if (Math.min(e0, e1) > 0.2 || Math.max(e0, e1) > 0.4) return null; }
        else if (e0 > 0.2 || e1 > 0.2) return null;
      } else if (!(hmin * 0.85 <= hh && hh <= hmax * 1.1)) return null;
      if (ww > 2.4 * hh || ww < 0.08 * hh) return null;
      let n = 0, gr = 0; const col = [0, 0, 0];
      const rowMax = new Int32Array(hh), colMax = new Int32Array(ww);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (!inSub(x, y)) continue;
        const i = y * w + x;
        n++; rowMax[y - y0]++; colMax[x - x0]++;
        gr += G[i] / Math.max(R[i], 1); col[0] += R[i]; col[1] += G[i]; col[2] += B[i];
      }
      if (n < (loose ? 0.25 : 0.6) * hh) return null;
      // 7세그 숫자는 가로 막대나 세로 막대가 뚜렷함. 비스듬한 윤곽선은 둘 다 없음
      const st = Math.max(Math.max(...rowMax) / ww, Math.max(...colMax) / hh);
      if (st < (loose ? 0.3 : 0.4)) return null;
      return { dg: Math.max(1, pyRound(ww / (0.75 * hh))), s: x0, e: x1, t: y0, b: y1, h: hh, n,
        cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, gr: gr / n, col: col.map(v => v / n) };
    }

    const seeds = [];
    boxes.forEach((bx, i) => {
      let [x0, x1, y0, y1] = bx;
      x0 = x0 > 0 ? Math.min(x0 + rd, w - 1) : x0;
      x1 = Math.max(x1 - rd, x0);
      y0 = y0 > 0 ? y0 + rd : y0;
      y1 = Math.max(y1 - rd, y0);
      const d = digit(x0, x1, y0, y1, (x, y) => m[y * w + x] && lab[y * w + x] === i);
      if (d) seeds.push(d);
    });

    function lineDigits(sd) {
      const g = Math.trunc(0.35 * sd.h) + rd;
      const Y0 = Math.max(0, sd.t - g), Y1 = Math.min(h, sd.b + g + 1);
      const out = [];
      const { boxes: bs } = components(md.subarray(Y0 * w, Y1 * w), Y1 - Y0, w, false);
      for (let [x0, x1, ya, yb] of bs) {
        ya += Y0; yb += Y0;
        x0 = x0 > 0 ? Math.min(x0 + rd, w - 1) : x0;
        x1 = Math.max(x1 - rd, x0);
        ya = ya > Y0 ? ya + rd : ya;
        yb = Math.max(yb - rd, ya);
        const d = digit(x0, x1, ya, yb, (x, y) => m[y * w + x], [sd.t, sd.b]);
        if (d) out.push(d);
      }
      return out;
    }

    function extend(chn, hmed) {
      const grm = median(chn.map(c => c.gr));
      const tm = median(chn.map(c => c.t)), bmed = median(chn.map(c => c.b));
      const Y0 = Math.max(0, Math.trunc(tm - 0.3 * hmed) - rd), Y1 = Math.min(h, Math.trunc(bmed + 0.3 * hmed) + rd + 1);
      const keep = new Set();
      boxes.forEach((bx, i) => { if (bx[2] >= Y0 && bx[3] < Y1) keep.add(i); });
      const inBm = (x, y) => y >= Y0 && y < Y1 && m[y * w + x] && keep.has(lab[y * w + x]);
      const idx = [];
      for (let x = 0; x < w; x++) { for (let y = Y0; y < Y1; y++) if (inBm(x, y)) { idx.push(x); break; } }
      if (!idx.length) return chn;
      const gap = Math.max(1, Math.trunc(0.12 * hmed));
      const rns = []; let st0 = idx[0], pv = idx[0];
      for (const x of idx.slice(1)) { if (x - pv > gap + 1) { rns.push([st0, pv]); st0 = x; } pv = x; }
      rns.push([st0, pv]);
      const extra = [];
      for (const [xa, xb] of rns) {
        let ta = -1, tb = -1;
        for (let y = Y0; y < Y1; y++) { let any = false; for (let x = xa; x <= xb; x++) if (inBm(x, y)) { any = true; break; } if (any) { if (ta < 0) ta = y; tb = y; } }
        const d = digit(xa, xb, ta, tb, inBm, [tm, bmed], true);
        if (d && Math.abs(d.gr - grm) < 0.2) extra.push(d);
      }
      const c = [...chn];
      for (const d of extra.filter(d => d.s > c[c.length - 1].e).sort((p, q) => p.s - q.s)) {
        if (d.s - c[c.length - 1].e <= 5.5 * hmed) c.push(d); else break;
      }
      for (const d of extra.filter(d => d.e < c[0].s).sort((p, q) => q.e - p.e)) {
        if (c[0].s - d.e <= 5.5 * hmed) c.unshift(d); else break;
      }
      return c;
    }

    let comps = [];
    const done = [];
    for (const sd of [...seeds].sort((p, q) => q.n - p.n)) {
      if (done.some(([t0, b0]) => Math.abs(sd.t - t0) < 0.15 * sd.h && Math.abs(sd.b - b0) < 0.15 * sd.h)) continue;
      done.push([sd.t, sd.b]);
      comps.push(...lineDigits(sd));
    }
    const uniq = new Map();      // 같은 덩어리가 여러 줄에서 나올 수 있음 (첫 자리 유지, 값은 나중 것)
    for (const c of comps) uniq.set([c.s, c.e, c.t, c.b].join(","), c);
    comps = [...uniq.values()];
    if (comps.length < 2) return null;
    comps.sort((p, q) => p.s - q.s);
    let best = null;
    for (const seed of comps) {
      const hs = seed.h;
      const line = comps.filter(c => Math.abs(c.b - seed.b) < 0.25 * hs && Math.abs(c.t - seed.t) < 0.25 * hs && Math.abs(c.gr - seed.gr) < 0.25);
      if (line.length < 2) continue;
      const chains = []; let cur = [line[0]];
      for (const c of line.slice(1)) {
        const last = cur[cur.length - 1];
        if (c.s - last.e <= 5.5 * hs && c.s > last.e - 0.2 * hs) cur.push(c);
        else if (c.s > last.e - 0.2 * hs) { chains.push(cur); cur = [c]; }
      }
      chains.push(cur);
      for (let chn of chains) {
        if (chn.length < 2) continue;
        const hmed = median(chn.map(c => c.h));
        if (!(hmin <= hmed && hmed <= hmax)) continue;
        chn = extend(chn, hmed);
        const nd = chn.reduce((s, c) => s + c.dg, 0);
        if (nd < 3) continue;
        if (bx0 + chn[chn.length - 1].e / sc < W0 * 0.75) continue;
        const length = chn[chn.length - 1].e - chn[0].s;
        if (!(2.5 * hmed <= length && length <= 16 * hmed)) continue;
        const hh = chn.map(c => c.h), mean = hh.reduce((a, b) => a + b, 0) / hh.length;
        const cv = Math.sqrt(hh.reduce((a, b) => a + (b - mean) ** 2, 0) / hh.length) / mean;
        const xs = chn.map(c => c.cx), ys = chn.map(c => c.cy), k = xs.length;
        const mx = xs.reduce((a, b) => a + b, 0) / k, my = ys.reduce((a, b) => a + b, 0) / k;
        let sxy = 0, sxx = 0;
        for (let i = 0; i < k; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
        const slope = sxx ? sxy / sxx : 0, icpt = my - slope * mx;
        const resid = Math.max(...xs.map((x, i) => Math.abs(ys[i] - (slope * x + icpt))));
        if (Math.abs(slope) > 0.06 || resid > 0.3 * hmed || cv > 0.25) continue;
        // 줄 위아래가 조용해야 함 (건물 창, 나뭇잎 결 같은 반복 무늬 거르기)
        const top = Math.min(...chn.map(c => c.t)), bot = Math.max(...chn.map(c => c.b));
        if (top <= 1 || bot >= h - 2) continue;      // 찾는 띠 가장자리에 걸려 잘린 것 (물체 윤곽 등)
        const xs0 = chn[0].s, xs1 = chn[chn.length - 1].e + 1;
        const meanM = (ya, yb) => { ya = Math.max(0, ya); yb = Math.min(h, yb); if (yb <= ya || xs1 <= xs0) return null; let s = 0; for (let y = ya; y < yb; y++) for (let x = xs0; x < xs1; x++) s += m[y * w + x]; return s / ((yb - ya) * (xs1 - xs0)); };
        const inside = meanM(top, bot + 1) || 0;
        const g = Math.trunc(0.7 * hmed);
        const around = Math.max(meanM(top - g, top) || 0, meanM(bot + 1, bot + 1 + g) || 0);
        if (around > 0.6 * inside) continue;
        let score = Math.min(nd, 7) + 2 * (1 - cv) - 2 * resid / hmed - 3 * around / Math.max(inside, 1e-6);
        // 숫자 간격이 F3식이나 F5식 데이터백 칸에 맞으면 날짜일 가능성이 훨씬 큼 (이불 결, 줄무늬 같은 것과 가름)
        const rel = chn.map(c => (c.e - chn[chn.length - 1].e) / sc / H0);
        if (chn.length >= 2 && Object.keys(SLOTS).some(k => slotOffsets(rel, k).length)) score += 3;
        // 숫자 하나가 몇 조각인지: F5식은 막대가 떨어진 캡슐 (조각 많음), F3식은 모서리가 붙은 각진 막대 (조각 적음)
        const pieces = median(chn.map(c => {
          const sw = c.e - c.s + 1, shh = c.b - c.t + 1, sub = new Uint8Array(sw * shh);
          for (let y = 0; y < shh; y++) for (let x = 0; x < sw; x++) sub[y * sw + x] = m[(c.t + y) * w + c.s + x];
          return components(sub, shh, sw, false).boxes.filter(b => b[4] >= 3).length / c.dg;
        }));
        const wsum = chn.reduce((s, c) => s + c.n, 0);
        const col = [0, 1, 2].map(j => chn.reduce((s, c) => s + c.col[j] * c.n, 0) / wsum);
        const cand = { x0: xs0, x1: xs1 - 1, top, bottom: bot, h: hmed, slope, n: nd, score, color: col.map(v => Math.trunc(v)),
          digs: chn.map(c => [c.s, c.e, c.dg]), pieces };
        if (!best || cand.score > best.score) best = cand;
      }
    }
    if (!best) return null;
    const k1 = 1 / sc;
    best.x0 = bx0 + best.x0 * k1; best.x1 = bx0 + best.x1 * k1;
    best.top = by0 + best.top * k1; best.bottom = by0 + best.bottom * k1;
    best.h *= k1;
    best.digs = best.digs.map(([s0, e0, dg]) => [bx0 + s0 * k1, bx0 + e0 * k1, dg]);
    best.angle = -Math.atan(best.slope) * 180 / Math.PI;
    return best;
  }

  // 데이터백 칸 자리 (짧은 변 대비): 칸 사이 간격 G (연 끝 -> 월 끝 -> 일 끝), 같은 칸 안 숫자 간격 p.
  // 사용자 스캔에서 잼: F3식 연->월->일 0.121씩, F5식 0.068씩. 숫자 간격은 둘 다 약 0.028.
  const SLOTS = { f3: [0.121, 0.028], seg: [0.068, 0.028] };

  // ends = 찾은 숫자 끝들 (마지막 끝 기준, 짧은 변 대비). 데이터백 칸에 다 맞는 '날짜 끝까지 더할 거리' 목록
  function slotOffsets(ends, style) {
    const [G, p] = SLOTS[style];
    const slots = [0, -p, -G, -G - p, -2 * G, -2 * G - p];   // 일 끝을 0으로 둔 각 칸의 끝
    const out = [];
    for (let k = 0; k < 5; k++) {                          // 찾은 마지막 숫자가 어느 칸인지
      const off = -slots[k], used = new Set();
      let ok = true;
      for (const e of ends) {
        const rel = e - off;
        let j = 0;
        for (let i = 1; i < 6; i++) if (Math.abs(slots[i] - rel) < Math.abs(slots[j] - rel)) j = i;
        if (Math.abs(slots[j] - rel) > 0.009 + 0.04 * Math.abs(slots[j]) || used.has(j)) { ok = false; break; }
        used.add(j);
      }
      if (ok) out.push(off);
    }
    return out;
  }

  // 찾은 숫자들이 데이터백 칸에 맞으면 날짜 끝(일 칸 끝) 후보들. 일이 안 보이고 연, 월만 찾아도 칸 간격으로 구함
  function dateEndOptions(d, W, S, style) {
    const ends = (d.digs || []).map(([s0, e0]) => (e0 - d.x1) / S);
    if (ends.length < 2) return [];
    return slotOffsets(ends, style).map(off => d.x1 + off * S).filter(x => x <= W * 0.995);
  }

  // 똑바로 선 사진 view 에서 날짜를 찾아 {rot, pos} 또는 null
  function find(view) {
    const rots = view.W >= view.H ? [0] : [90, 270];   // 거꾸로(180도) 스캔은 보지 않음
    let best = null;
    // 새 방법을 먼저. 못 찾았고 사진이 크면(짧은 변 1300px 이상) 예전 방법도 봄
    for (const finder of [findIn2, findIn]) {
      if (finder === findIn && Math.min(view.W, view.H) < 1300) break;
      for (const r of rots) {
        const res = finder(DS.rotView(view, r));
        if (res && (!best || res.score > best.score)) { res.rot = r; best = res; }
      }
      if (best) break;
    }
    if (!best) return null;
    const fr = DS.rotView(view, best.rot), W = fr.W, H = fr.H;
    // 데이터백 글꼴은 두 가지: F3식(각지고 가는 막대) / F5식(떨어진 캡슐 막대). 고른 바디와 상관없이 날짜 모양을 따른다.
    // 1) 숫자 간격이 한쪽 데이터백 칸에만 맞으면 그쪽 (가장 확실)
    // 2) 아니면 숫자 하나의 조각 수 (F5식은 막대가 떨어져 조각이 많음). 색은 바탕에 섞여 바래므로 쓰지 않음
    const S = Math.min(W, H);
    const fit = { f3: dateEndOptions(best, W, S, "f3"), seg: dateEndOptions(best, W, S, "seg") };
    const sure = !!fit.f3.length !== !!fit.seg.length;
    const style = sure ? (fit.f3.length ? "f3" : "seg") : ((best.pieces || 3) <= 2 ? "f3" : "seg");
    const opts = (fit[style].length ? fit[style] : [best.x1]).map(x => x / W);
    return {
      rot: best.rot,
      // style0 = 이 사진만 보고 정한 글꼴, opts = 날짜 끝 후보 (둘 이상이면 batch 에서 묶음을 보고 고름)
      pos: { x1: opts[0], top: best.top / H, h: best.h / S, angle: best.angle, style, style0: style, sure, opts },
    };
  }

  const majority = list => {      // 많은 쪽 (같으면 f3)
    const nf = list.filter(s => s === "f3").length;
    return nf >= list.length - nf ? "f3" : "seg";
  };

  // 못 찾은 사진에 쓸 묶음 자리: 찾은 자리들의 중앙값, 없으면 바디별 보통 자리
  function batch(hits, body) {
    // 글꼴이 확실하지 않은 사진은 같이 넣은 사진 중 확실한 것들을 따름 (한 롤 = 한 카메라)
    const sureSt = hits.filter(q => q.pos.sure).map(q => q.pos.style0);
    const maj = sureSt.length ? majority(sureSt) : null;
    for (const q of hits) q.pos.style = q.pos.sure || !maj ? (q.pos.style0 || q.pos.style) : maj;
    // 두 가지로 읽히는 사진 (연, 월만 보이는 등): 확실히 찾은 날짜 끝의 중앙값에 가까운 쪽, 없으면 바디별 보통 자리에 가까운 쪽
    const single = hits.filter(q => !q.pos.opts || q.pos.opts.length < 2);
    for (const q of hits) if (q.pos.opts && q.pos.opts.length > 1) {
      const ref = single.length ? median(single.map(s => s.pos.x1)) : DEFAULT[q.pos.style === "f3" ? "F3" : "F5"].x1;
      let bx = q.pos.opts[0];
      for (const x of q.pos.opts) if (Math.abs(x - ref) < Math.abs(bx - ref)) bx = x;
      q.pos.x1 = bx;
    }
    let pos;
    if (hits.length) {
      pos = {};
      for (const key of Object.keys(GENERIC)) pos[key] = median(hits.map(h => h.pos[key]));
      pos.style = majority(hits.map(h => h.pos.style));
    } else pos = Object.assign({}, DEFAULT[DS.modelText({}, body)] || GENERIC);
    const pr = hits.map(h => h.rot).filter(r => r === 90 || r === 270);
    const rot = pr.length ? (pr.filter(r => r === 90).length > pr.filter(r => r === 270).length ? 90 : 270) : 270;
    return { pos, rot, found: hits.length > 0 };
  }

  // pos 자리(데이터백 날짜) 바로 위에 바디 이름을 윗줄과 같은 회색으로. 오른쪽 끝을 날짜 끝에 맞춘다.
  function putBody(view, body, pos, rot) {
    const p = DS.DEF;
    const text = DS.modelText({}, body).replace(/ /g, ",");
    const fr = DS.rotView(view, rot), W = fr.W, H = fr.H;
    const h = pos.h * Math.min(W, H), x1 = pos.x1 * W, top = pos.top * H;
    const sh = Math.max(6, Math.floor(h * p.infoSize));
    const f3 = (pos.style || (text.replace(/,/g, " ").trim() === "F3" ? "f3" : "seg")) === "f3";
    let m;
    DS.setSeg(f3 ? "f3" : "cap");    // F3 데이터백 날짜는 각지고 똑바른 글꼴이라 바디 이름도 맞춘다
    try { m = DS.renderMask(text, sh, f3 ? 0 : p.slant, pos.angle, f3 ? 0.8 : 1.45, false); }
    finally { DS.setSeg("cap"); }
    let bx0 = m.w, by0 = m.h, bx1 = 0, by1 = 0;
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.a[y * m.w + x]) {
      if (x < bx0) bx0 = x; if (y < by0) by0 = y; if (x + 1 > bx1) bx1 = x + 1; if (y + 1 > by1) by1 = y + 1;
    }
    if (!bx1) { bx1 = m.w; by1 = m.h; }
    const ox = Math.trunc(x1 - bx1), oy = Math.trunc(top - h * 0.42 - by1);   // 윗줄 간격과 같게
    const X0 = Math.max(0, ox), Y0 = Math.max(0, oy), X1 = Math.min(W, ox + m.w), Y1 = Math.min(H, oy + m.h);
    const bw = X1 - X0, bh = Y1 - Y0;
    if (bw <= 0 || bh <= 0) return;
    const mk = new Uint8Array(bw * bh), region = new Uint8Array(bw * bh * 3);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const mx = X0 + x - ox, my = Y0 + y - oy;
      mk[y * bw + x] = m.a[my * m.w + mx];
      const s = fr.idx(X0 + x, Y0 + y), k = (y * bw + x) * 3;
      region[k] = fr.data[s]; region[k + 1] = fr.data[s + 1]; region[k + 2] = fr.data[s + 2];
    }
    DS.light(region, mk, bw, bh, p.infoColor, p.core, p.infoGlow, p.infoStrength, h, 0);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const s = fr.idx(X0 + x, Y0 + y), k = (y * bw + x) * 3;
      fr.data[s] = region[k]; fr.data[s + 1] = region[k + 1]; fr.data[s + 2] = region[k + 2];
    }
  }

  return { find, batch, putBody };
})();
