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

  // Pillow BILINEAR 축소 (안티에일리어스 삼각 필터)와 같은 방식
  function coeffs(inSize, outSize) {
    const scale = inSize / outSize, fs = Math.max(scale, 1), support = fs, out = [];
    for (let i = 0; i < outSize; i++) {
      const center = (i + 0.5) * scale;
      const xmin = Math.max(0, Math.trunc(center - support + 0.5));
      const xmax = Math.min(inSize, Math.trunc(center + support + 0.5));
      const w = []; let sum = 0;
      for (let x = xmin; x < xmax; x++) { const t = Math.abs((x - center + 0.5) / fs); const v = t < 1 ? 1 - t : 0; w.push(v); sum += v; }
      out.push([xmin, w.map(v => v / (sum || 1))]);
    }
    return out;
  }
  function resizeBand(ch, w, h, nw, nh) {      // ch: [R,G,B] Float32Array(w*h)
    const cx = coeffs(w, nw), cy = coeffs(h, nh);
    return ch.map(src => {
      const mid = new Float32Array(nw * h);
      for (let y = 0; y < h; y++) for (let i = 0; i < nw; i++) {
        const [x0, ws] = cx[i]; let s = 0;
        for (let k = 0; k < ws.length; k++) s += src[y * w + x0 + k] * ws[k];
        mid[y * nw + i] = Math.min(255, Math.max(0, Math.round(s)));
      }
      const out = new Float32Array(nw * nh);
      for (let j = 0; j < nh; j++) {
        const [y0, ws] = cy[j];
        for (let i = 0; i < nw; i++) {
          let s = 0;
          for (let k = 0; k < ws.length; k++) s += mid[(y0 + k) * nw + i] * ws[k];
          out[j * nw + i] = Math.min(255, Math.max(0, Math.round(s)));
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
      const nw = Math.round(w * sc), nh = Math.round(h * sc);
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
      for (const b of c) { b.digits = Math.max(1, Math.round((b.e - b.s + 1) / (0.8 * hmed))); ndig += b.digits; }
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

  // 똑바로 선 사진 view 에서 날짜를 찾아 {rot, pos} 또는 null
  function find(view) {
    const rots = view.W >= view.H ? [0] : [90, 270];   // 거꾸로(180도) 스캔은 보지 않음
    let best = null;
    for (const r of rots) {
      const res = findIn(DS.rotView(view, r));
      if (res && (!best || res.score > best.score)) { res.rot = r; best = res; }
    }
    if (!best) return null;
    const fr = DS.rotView(view, best.rot), W = fr.W, H = fr.H, c = best.color;
    return {
      rot: best.rot,
      pos: {
        x1: best.x1 / W, top: best.top / H, h: best.h / Math.min(W, H), angle: best.angle,
        // 데이터백 글꼴 두 가지: F3식(빨강, 각진) / F5식(주황, 둥근 획). 찾은 날짜 색으로 가름
        style: c[1] / Math.max(c[0], 1) < 0.62 ? "f3" : "seg",
      },
    };
  }

  // 못 찾은 사진에 쓸 묶음 자리: 찾은 자리들의 중앙값, 없으면 바디별 보통 자리
  function batch(hits, body) {
    let pos;
    if (hits.length) {
      pos = {};
      for (const key of Object.keys(GENERIC)) pos[key] = median(hits.map(h => h.pos[key]));
      const st = hits.map(h => h.pos.style);
      pos.style = st.filter(s => s === "f3").length >= st.filter(s => s === "seg").length ? "f3" : "seg";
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
