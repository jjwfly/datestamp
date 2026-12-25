/* 필름 날짜 스탬프 (웹) — Mac용 datestamp.py 를 그대로 옮긴 그리기 코드.
   글자 모양, 위치, 색, 번짐 계산은 datestamp.py 와 같은 수치를 쓴다. */
"use strict";

const DS = (() => {
  // 7세그먼트: a(위) b(오른위) c(오른아래) d(아래) e(왼아래) f(왼위) g(가운데)
  const DIGITS = {
    "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
    "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg",
    "-": "g",
  };
  // 영문 14세그먼트 (p/q 가운데 절반, i/l 가운데 세로, h/j/k/m 대각선)
  const LETTERS = {
    "A": "abcefpq", "B": "abcdqil", "C": "adef", "D": "bcdeg", "E": "adefg",
    "F": "aefg", "G": "acdefq", "H": "bcefpq", "I": "adil", "J": "bcde",
    "K": "efpjm", "L": "def", "M": "bcefhj", "N": "bcefhm", "O": "abcdef",
    "P": "abefpq", "Q": "abcdefm", "R": "abefpqm", "S": "acdfpq", "T": "ail",
    "U": "bcdef", "Ð": "abcdef", "V": "efkj", "W": "bcdefl", "X": "hjkm", "Y": "hjl", "Z": "adjk",
  };
  const OK = new Set([...Object.keys(DIGITS), ...Object.keys(LETTERS), " ", ".", "/"]);
  const keep = s => s.split("").filter(c => OK.has(c)).join("").split(/\s+/).filter(Boolean).join(" ");

  // ------------------------------------------------------------ 기본값 (datestamp.py 와 같음)
  const DEF = {
    size: 0.031, color: [0xFF, 0x8A, 0x3A], core: [0xFF, 0xC8, 0x90],
    dateStrength: 1.0, dateDense: 0.25, dateWeight: 1.0, glow: 1.0,
    slant: 0.09, rotate: 1.0, right: 0.100, bottom: 0.079,
    infoSize: 0.5, infoColor: [0xB4, 0xB4, 0xB4], infoStrength: 0.55, infoGlow: 0.3,
    copyrightSize: 0.5,
  };

  // ------------------------------------------------------------ 글자 만들기
  const num = v => (v == null || !isFinite(v)) ? null : v.toFixed(1).replace(/0$/, "").replace(/\.$/, "");

  function modelText(ex, custom) {
    let raw;
    if (custom) raw = custom;
    else {
      const make = (ex.make || "").trim();
      raw = (ex.model || "").trim();
      if (!raw) return "";
      const first = make ? make.split(/\s+/)[0] : "";
      if (first && raw.toUpperCase().startsWith(first.toUpperCase())) raw = raw.slice(first.length);
    }
    raw = raw.toUpperCase().replace(/_2/g, "II").replace(/_3/g, "III").replace(/_4/g, "IV").replace(/_/g, " ");
    return keep(raw);
  }

  function exposureText(ex) {
    const t = ex.exposure, f = ex.fnumber, parts = [];
    if (t) parts.push(t < 0.75 ? `1/${Math.round(1 / t)}` : `${+t.toPrecision(6)}S`);
    if (f) parts.push("F" + num(f));
    return parts.join("#");
  }

  function lensText(ex, style) {
    let raw = "";
    if (style === "focal") raw = ex.focal ? num(ex.focal) + "MM" : "";
    else {
      const spec = ex.lensSpec;
      if (spec && spec.length >= 3 && spec[0]) {
        const lo = num(spec[0]), hi = num(spec[1]), fa = num(spec[2]);
        raw = (lo === hi || !hi ? lo : `${lo}-${hi}`) + "MM" + (fa ? ` F${fa}` : "");
      } else if (ex.lensModel) {
        const m = ex.lensModel.match(/(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*mm/i);
        const f = ex.lensModel.match(/f\s*\/?\s*(\d+(?:\.\d+)?)/i);
        if (m) {
          const lo = num(+m[1]), hi = m[2] ? num(+m[2]) : null;
          raw = (hi && hi !== lo ? `${lo}-${hi}` : lo) + "MM" + (f ? ` F${num(+f[1])}` : "");
        }
      }
      if (style === "short") raw = raw.split(" ")[0];
    }
    return keep(raw.toUpperCase());
  }

  // 한 자리 월/일은 앞 칸을 비운다 ('_' = 빈 숫자 칸), '~' = 년 뒤 조금 넓은 칸
  function dateText(d) {
    const y = String(d.getFullYear() % 100).padStart(2, "0");
    const m = String(d.getMonth() + 1).padStart(2, "_");
    const dd = String(d.getDate()).padStart(2, "_");
    return `'${y}~${m} ${dd}`;
  }

  // 메뉴 = Mac 버전의 "날짜스탬프 디지털 N / 필름 N"
  const MENUS = {
    d1: {}, d2: { model: 1 }, d3: { exposure: 1 }, d4: { focal: 1, exposure: 1 },
    d5: { model: 1, exposure: 1, twoLine: 1 },
    // 디지털 6 자동: 줌렌즈면 렌즈 이름(24-70MM)을 바디 옆에 넣고, 단렌즈나 렌즈 정보가 없으면 뺀다
    d6: { model: 1, lens: "auto", focal: 1, exposure: 1, twoLine: 1 },
    d7: { model: 1, lens: "auto", focal: 1, exposure: 1, twoLine: 1 },   // 예전 7번 = 6 자동
    f1: {}, f2: { film: 1 },
  };

  // 줌렌즈 판단: EXIF LensSpecification 최단/최장 초점거리가 다르거나, 렌즈 이름에 24-70mm 처럼 범위가 있으면 줌
  function isZoom(ex) {
    const s = ex.lensSpec;
    if (s && s.length >= 2 && s[0] && s[1]) return Math.abs(s[1] - s[0]) > 0.05;
    const m = (ex.lensModel || "").match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*mm/i);
    return !!(m && +m[1] !== +m[2]);
  }

  function buildLines(ex, date, menu, body) {
    const o = MENUS[menu] || {};
    const text = dateText(date);
    const model = o.film ? modelText({}, body) : (o.model ? modelText(ex, "") : "");
    const info = model ? [model.replace(/ /g, ",")] : [];
    if (o.lens === 1 || (o.lens === "auto" && isZoom(ex))) { const l = lensText(ex, "short"); if (l) info.push(l); }
    const expo = o.exposure ? exposureText(ex) : "";
    if (o.twoLine) {
      const shot = [o.focal ? lensText(ex, "focal") : "", expo].filter(Boolean).join("#");
      return [text, ...[shot, info.join("#")].filter(Boolean)];
    }
    const focal = o.focal ? lensText(ex, "focal") : "";
    return [text, [...info, ...[focal, expo].filter(Boolean)].join("#")];
  }

  function copyrightText(name, year) {
    if (!name) return "";
    return ("© " + year + " " + name).toUpperCase().replace(/D/g, "Ð").split(/\s+/).filter(Boolean).join("_");
  }

  // ------------------------------------------------------------ 세그먼트 그리기
  // 글꼴: "cap" = 기본(둥근 짧은 획), "f3" = F3 데이터백 글꼴 (각진 모서리, 획이 모서리까지). datestamp.py SEG_STYLE
  let SEG = "cap";
  function segLinesF3(x, y, w, h, t) {
    const l = x + t / 2, r = x + w - t / 2;
    const top = y + t / 2, mid = y + h / 2, bot = y + h - t / 2;
    const e = t * 0.35, cxm = x + w / 2;
    return {
      p: [[l + e, mid], [cxm - e, mid]], q: [[cxm + e, mid], [r - e, mid]],
      i: [[cxm, top + e], [cxm, mid - e]], l: [[cxm, mid + e], [cxm, bot - e]],
      h: [[l + e, top + e], [cxm - e, mid - e]], j: [[r - e, top + e], [cxm + e, mid - e]],
      k: [[l + e, bot - e], [cxm - e, mid + e]], m: [[r - e, bot - e], [cxm + e, mid + e]],
      a: [[l + e, top], [r - e, top]], g: [[l + e, mid], [r - e, mid]], d: [[l + e, bot], [r - e, bot]],
      f: [[l, top + e], [l, mid - e]], b: [[r, top + e], [r, mid - e]],
      e: [[l, mid + e], [l, bot - e]], c: [[r, mid + e], [r, bot - e]],
    };
  }
  function segLines(x, y, w, h, t) {
    if (SEG === "f3") return segLinesF3(x, y, w, h, t);
    const l = x + t / 2, r = x + w - t / 2;
    const top = y + t / 2, mid = y + h / 2, bot = y + h - t / 2;
    const hx0 = l + w * 0.22, hx1 = r - w * 0.22, vy = h * 0.11, cxm = x + w / 2;
    const dx = w * 0.10, dy = h * 0.06;
    return {
      p: [[hx0, mid], [cxm - t * 0.6, mid]], q: [[cxm + t * 0.6, mid], [hx1, mid]],
      i: [[cxm, top + vy], [cxm, mid - vy]], l: [[cxm, mid + vy], [cxm, bot - vy]],
      h: [[l + dx, top + dy], [cxm - dx * 0.6, mid - dy]],
      j: [[r - dx, top + dy], [cxm + dx * 0.6, mid - dy]],
      k: [[l + dx, bot - dy], [cxm - dx * 0.6, mid + dy]],
      m: [[r - dx, bot - dy], [cxm + dx * 0.6, mid + dy]],
      a: [[hx0, top], [hx1, top]], g: [[hx0, mid], [hx1, mid]], d: [[hx0, bot], [hx1, bot]],
      f: [[l, top + vy], [l, mid - vy]], b: [[r, top + vy], [r, mid - vy]],
      e: [[l, mid + vy], [l, bot - vy]], c: [[r, mid + vy], [r, bot - vy]],
    };
  }

  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0);
    return c;
  }

  function capsule(ctx, p0, p1, t) {
    if (SEG === "f3") {        // 각진 끝 (둥근 머리 없음)
      const [x0, y0] = p0, [x1, y1] = p1;
      // PIL rectangle 은 끝 픽셀까지 칠하므로 +1
      if (y0 === y1 && Math.abs(x1 - x0) >= Math.abs(y1 - y0)) { ctx.fillRect(Math.min(x0, x1) - t / 2, y0 - t / 2, Math.abs(x1 - x0) + t + 1, t + 1); return; }
      if (x0 === x1) { ctx.fillRect(x0 - t / 2, Math.min(y0, y1) - t / 2, t + 1, Math.abs(y1 - y0) + t + 1); return; }
      ctx.lineWidth = Math.max(1, Math.round(t));
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      return;
    }
    ctx.lineWidth = Math.max(1, Math.round(t));
    ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
    for (const [px, py] of [p0, p1]) { ctx.beginPath(); ctx.arc(px, py, t / 2, 0, Math.PI * 2); ctx.fill(); }
  }

  function dot(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

  function drawFieldImg(field, h, w, t, gap, tick) {
    const adv = { ",": h * 0.15, ".": h * 0.30, "'": tick };
    let width = w;
    for (const ch of field) width += (ch in adv) ? adv[ch] : w + gap;
    const c = canvas(Math.floor(width), Math.floor(h + t * 2));
    const ctx = c.getContext("2d");
    ctx.fillStyle = ctx.strokeStyle = "#fff"; ctx.lineCap = "butt";
    let cx = t; const y0 = t;
    for (const ch of field) {
      if (ch === ",") cx += adv[ch];
      else if (ch === ".") {
        const p = [cx - gap * 0.35, y0 + h - t / 2];
        capsule(ctx, p, p, t * 1.1); cx += adv[ch];
      } else if (ch === "/") {
        capsule(ctx, [cx + w * 0.75, y0 + h * 0.12], [cx + w * 0.25, y0 + h * 0.88], t); cx += w + gap;
      } else if (ch === "©") {
        const d = h * 0.86, bx0 = cx, by0 = y0 + (h - d) / 2;
        let lw = Math.max(1, Math.floor(t * 0.85));
        ctx.lineWidth = lw;
        for (const a0 of [7, 97, 187, 277]) {      // 네 조각으로 끊긴 동그라미
          ctx.beginPath();
          ctx.arc(bx0 + d / 2, by0 + d / 2, d / 2 - lw / 2, a0 * Math.PI / 180, (a0 + 76) * Math.PI / 180);
          ctx.stroke();
        }
        const r2 = d * 0.24, mx = bx0 + d / 2, my = by0 + d / 2;
        lw = Math.max(1, Math.floor(t * 0.9)); ctx.lineWidth = lw;
        ctx.beginPath(); ctx.arc(mx, my, r2 - lw / 2, 40 * Math.PI / 180, 320 * Math.PI / 180); ctx.stroke();
        cx += d + gap;
      } else if (ch === "'") {
        // 스캔 데이터백의 ’ 모양: 둥근 머리 + 짧고 가늘어지는 꼬리
        const r = t * 0.80, hx = cx + r * 1.1, hy = y0 + r;
        dot(ctx, hx, hy, r);
        const L = h * 0.25 - r, n = 32;
        for (let k = 1; k <= n; k++) {
          const u = k / n;
          const px = hx + r * 0.35 * Math.sin(u * Math.PI * 0.9) - r * 0.9 * u * u;
          const py = hy + L * u;
          dot(ctx, px, py, Math.max(r * 0.22, r * (1 - u)));
        }
        cx += tick;
      } else {
        const lines = segLines(ch === "1" ? cx - (w - t) / 2 : cx, y0, w, h, t);
        for (const sg of (DIGITS[ch] || LETTERS[ch] || "")) capsule(ctx, lines[sg][0], lines[sg][1], t);
        cx += w + gap;
      }
    }
    return c;
  }

  function inkX(c) {   // 잉크가 있는 가로 범위
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, x1 = -1;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++)
        if (d[(y * c.width + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    return x1 < 0 ? null : [x0, x1 + 1];
  }

  function drawField(field, h, w, t, gap, tick, fixed) {
    const img = drawFieldImg(field, h, w, t, gap, tick);
    // 날짜 칸은 자리 고정: 모든 숫자 칸을 '8'로 채운 모양의 범위로 자른다
    const ref = (fixed && field && /^[0-9_']+$/.test(field))
      ? drawFieldImg(field.replace(/[0-9_]/g, "8"), h, w, t, gap, tick) : img;
    const bb = inkX(ref);
    if (!bb) return null;
    const out = canvas(bb[1] - bb[0], img.height);
    out.getContext("2d").drawImage(img, -bb[0], 0);
    return out;
  }

  // 글자 마스크를 4배로 그린 뒤 줄인다. 돌려주는 것: {w, h, a(Uint8 0~255), pad}
  function renderMask(text, H, slant, rotate, weight, fixed) {
    const S = 4, h = H * S, w = h * 0.58, t = h * 0.105 * weight;
    const gap = h * 0.33, tick = h * 0.30, fieldGap = h * 1.25, groupGap = h * 1.85, pad = h * 0.9;
    const fields = [], gaps = [];
    for (const p of text.split(/([ ~#])/)) {
      if (p === " " || p === "~" || p === "#") {
        if (fields.length) gaps.push(p === "#" ? groupGap : fieldGap);
      } else if (p) {
        const f = drawField(p, h, w, t, gap, tick, fixed);
        if (f) {
          if (gaps.length < fields.length) gaps.push(fieldGap);
          fields.push(f);
        }
      }
    }
    gaps.length = Math.max(0, Math.min(gaps.length, fields.length - 1));
    const total = fields.reduce((s, f) => s + f.width, 0) + gaps.reduce((s, g) => s + g, 0);
    const W = Math.floor(total + 2 * pad + h * slant), Hc = Math.floor(h + 2 * pad);
    const flat = canvas(W, Hc), fctx = flat.getContext("2d");
    let cx = pad;
    fields.forEach((f, i) => { fctx.drawImage(f, Math.floor(cx), Math.floor(pad - t)); cx += f.width + (gaps[i] || 0); });
    // 기울이기(이탤릭) + 줄 전체 아주 살짝 회전 (+ = 오른쪽이 위로)
    const big = canvas(W, Hc), bctx = big.getContext("2d");
    bctx.imageSmoothingQuality = "high";
    bctx.translate(W / 2, Hc / 2); bctx.rotate(-rotate * Math.PI / 180); bctx.translate(-W / 2, -Hc / 2);
    bctx.transform(1, 0, -slant, 1, slant * Hc, 0);
    bctx.drawImage(flat, 0, 0);
    // 반씩 두 번 줄이기 (부드럽게)
    let cur = big;
    const tw = Math.max(1, Math.floor(W / S)), th = Math.max(1, Math.floor(Hc / S));
    for (const [sw, sh] of [[Math.floor(W / 2), Math.floor(Hc / 2)], [tw, th]]) {
      const n = canvas(sw, sh), nctx = n.getContext("2d");
      nctx.imageSmoothingEnabled = true; nctx.imageSmoothingQuality = "high";
      nctx.drawImage(cur, 0, 0, sw, sh); cur = n;
    }
    const d = cur.getContext("2d").getImageData(0, 0, tw, th).data;
    const a = new Uint8Array(tw * th);
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
    return { w: tw, h: th, a, pad: pad / S };
  }

  // ------------------------------------------------------------ 빛 (번짐 + 색)
  function boxesForGauss(sigma, n) {
    const wIdeal = Math.sqrt((12 * sigma * sigma / n) + 1);
    let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
    const wu = wl + 2;
    const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
    const m = Math.round(mIdeal);
    return Array.from({ length: n }, (_, i) => i < m ? wl : wu);
  }
  function boxH(src, dst, w, h, r) {
    const iarr = 1 / (r + r + 1);
    for (let y = 0; y < h; y++) {
      const row = y * w, fv = src[row], lv = src[row + w - 1];
      let val = (r + 1) * fv;
      for (let j = 0; j < r; j++) val += src[row + Math.min(j, w - 1)];
      for (let x = 0; x < w; x++) {
        val += src[row + Math.min(x + r, w - 1)] - (x - r - 1 >= 0 ? src[row + x - r - 1] : fv);
        dst[row + x] = val * iarr;
      }
      void lv;
    }
  }
  function boxV(src, dst, w, h, r) {
    const iarr = 1 / (r + r + 1);
    for (let x = 0; x < w; x++) {
      const fv = src[x];
      let val = (r + 1) * fv;
      for (let j = 0; j < r; j++) val += src[Math.min(j, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        val += src[Math.min(y + r, h - 1) * w + x] - (y - r - 1 >= 0 ? src[(y - r - 1) * w + x] : fv);
        dst[y * w + x] = val * iarr;
      }
    }
  }
  function blur(m, w, h, sigma) {
    let a = Float32Array.from(m), b = new Float32Array(a.length);
    if (sigma > 0.3) for (const bs of boxesForGauss(sigma, 3)) {
      const r = (bs - 1) / 2;
      if (r < 1) continue;
      boxH(a, b, w, h, r); boxV(b, a, w, h, r);
    }
    const out = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = Math.min(255, Math.max(0, Math.round(a[i])));
    return out;
  }

  const scr = (a, b) => 255 - Math.floor((255 - a) * (255 - b) / 255);
  const tnt = (v, c, g) => Math.min(255, Math.floor(v * c / 255 * g));

  // region: RGB Uint8 (w*h*3)
  function light(region, mask, w, h, color, core, glow, s, digitH, dense) {
    const soft = blur(mask, w, h, digitH * 0.03);
    const halo1 = blur(mask, w, h, digitH * 0.10);
    const halo2 = blur(mask, w, h, digitH * 0.35);
    const gCore = 0.6 * s * s * (1 - dense), g1 = 0.55 * glow * s, g2 = 0.25 * glow * s;
    const dk = Math.min(0.9, 0.25 * s + dense);
    for (let i = 0; i < w * h; i++) {
      const sv = soft[i], h1 = halo1[i], h2 = halo2[i];
      if (!sv && !h1 && !h2) continue;
      const hot = Math.min(255, Math.max(0, sv - 120) * 2);
      const darken = 255 - Math.floor(sv * dk);
      for (let c = 0; c < 3; c++) {
        let L = tnt(sv, color[c], s);
        L = scr(L, tnt(hot, core[c], gCore));
        L = scr(L, tnt(h1, color[c], g1));
        L = scr(L, tnt(h2, color[c], g2));
        const j = i * 3 + c;
        const base = Math.round(region[j] * darken / 255);
        region[j] = scr(base, L);
      }
    }
  }

  // ------------------------------------------------------------ 흑백 판단 (datestamp.py mono_score 와 같은 기준)
  // 긴 변 256px 로 줄인 뒤 픽셀마다 R-G, B-G 를 구하고, 밝기 구간(16칸)마다 평균을 뺀 나머지의
  // 표준편차를 본다. 둘 다 3.0 미만이면 흑백. 스플릿 토닝, 세피아를 입힌 흑백도 흑백으로 잡힌다.
  const MONO = { size: 256, bins: 16, sd: 3.0, color: [0xE6, 0xE6, 0xE6], core: [0xFF, 0xFF, 0xFF] };
  function monoScore(view) {
    const { W, H } = view, k = Math.max(1, Math.max(W, H) / MONO.size);
    const gw = Math.max(1, Math.round(W / k)), gh = Math.max(1, Math.round(H / k));
    const S = Array.from({ length: MONO.bins }, () => [0, 0, 0, 0, 0]);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const xa = Math.floor(gx * W / gw), xb = Math.max(xa + 1, Math.floor((gx + 1) * W / gw));
      const ya = Math.floor(gy * H / gh), yb = Math.max(ya + 1, Math.floor((gy + 1) * H / gh));
      const sx = Math.max(1, Math.floor((xb - xa) / 6)), sy = Math.max(1, Math.floor((yb - ya) / 6));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = ya; y < yb; y += sy) for (let x = xa; x < xb; x += sx) {
        const i = view.idx(x, y); r += view.data[i]; g += view.data[i + 1]; b += view.data[i + 2]; n++;
      }
      r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
      const s = S[Math.floor((r + g + b) * MONO.bins / 768)], x1 = r - g, y1 = b - g;
      s[0]++; s[1] += x1; s[2] += x1 * x1; s[3] += y1; s[4] += y1 * y1;
    }
    let nAll = 0, vx = 0, vy = 0;
    for (const s of S) if (s[0]) { nAll += s[0]; vx += s[2] - s[1] * s[1] / s[0]; vy += s[4] - s[3] * s[3] / s[0]; }
    nAll = nAll || 1;
    return [Math.sqrt(Math.max(0, vx) / nAll), Math.sqrt(Math.max(0, vy) / nAll)];
  }
  function isMono(view) { const [a, b] = monoScore(view); return a < MONO.sd && b < MONO.sd; }
  // mode: auto | orange | grey -> 날짜 색 설정
  function dateColors(view, mode) {
    const grey = mode === "grey" || (mode === "auto" && isMono(view));
    return grey ? { color: MONO.color, core: MONO.core, mono: true } : { mono: false };
  }

  // ------------------------------------------------------------ 찍기
  // view: {W, H, idx(x, y) -> 픽셀 RGBA 버퍼 위치, data}
  function stamp(view, lines, copyright, p) {
    p = Object.assign({}, DEF, p || {});
    const { W, H } = view;
    const short = Math.min(W, H);
    const digitH = Math.max(10, Math.floor(short * p.size));
    const rightX = W - W * p.right, baseY = H - short * p.bottom;   // 아래 여백은 짧은 변 기준
    const placed = [];
    const m = renderMask(lines[0], digitH, p.slant, p.rotate, p.dateWeight, true);
    const dx = Math.floor(rightX - (m.w - m.pad)), dy = Math.floor(baseY - (m.h - m.pad));
    placed.push([m, dx, dy]);
    let extra = [];
    if (copyright) {
      const ch = Math.max(6, Math.floor(digitH * p.copyrightSize));
      const m3 = renderMask(copyright, ch, p.slant, p.rotate, 1.45, false);
      extra = [[m3, Math.floor(rightX - (m3.w - m3.pad)), Math.floor(baseY + digitH * 0.42 - m3.pad)]];
    }
    const sh = Math.max(6, Math.floor(digitH * p.infoSize));
    let lineBottom = baseY - digitH - digitH * 0.42;
    for (const text of lines.slice(1)) {
      if (!text) continue;
      const m2 = renderMask(text, sh, p.slant, p.rotate, 1.45, false);
      placed.push([m2, Math.floor(rightX - (m2.w - m2.pad)), Math.floor(lineBottom - (m2.h - m2.pad))]);
      lineBottom -= sh * 1.6;
    }
    placed.push(...extra);
    const x0 = Math.max(0, Math.min(...placed.map(q => q[1])));
    const y0 = Math.max(0, Math.min(...placed.map(q => q[2])));
    const x1 = Math.min(W, Math.max(...placed.map(q => q[1] + q[0].w)));
    const y1 = Math.min(H, Math.max(...placed.map(q => q[2] + q[0].h)));
    const bw = x1 - x0, bh = y1 - y0;
    if (bw <= 0 || bh <= 0) return;
    const masks = [placed.slice(0, 1), placed.slice(1)].map(group => {
      const mk = new Uint8Array(bw * bh);
      for (const [mm, x, y] of group)
        for (let yy = 0; yy < mm.h; yy++) {
          const ry = y + yy - y0; if (ry < 0 || ry >= bh) continue;
          for (let xx = 0; xx < mm.w; xx++) {
            const rx = x + xx - x0; if (rx < 0 || rx >= bw) continue;
            const v = mm.a[yy * mm.w + xx], k = ry * bw + rx;
            if (v > mk[k]) mk[k] = v;
          }
        }
      return mk;
    });
    const region = new Uint8Array(bw * bh * 3);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const s = view.idx(x0 + x, y0 + y), k = (y * bw + x) * 3;
      region[k] = view.data[s]; region[k + 1] = view.data[s + 1]; region[k + 2] = view.data[s + 2];
    }
    light(region, masks[0], bw, bh, p.color, p.core, p.glow, p.dateStrength, digitH, p.dateDense);
    if (placed.length > 1)
      light(region, masks[1], bw, bh, p.infoColor, p.core, p.infoGlow, p.infoStrength, digitH, 0);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const s = view.idx(x0 + x, y0 + y), k = (y * bw + x) * 3;
      view.data[s] = region[k]; view.data[s + 1] = region[k + 1]; view.data[s + 2] = region[k + 2];
    }
  }

  // 버퍼(raw, EXIF 회전 전) 위에 "똑바로 선" 사진 좌표계를 만든다. filmPortrait 면 시계방향 90° 돌린 좌표계.
  function makeView(data, rw, rh, orientation, filmPortrait) {
    const swap = orientation >= 5 && orientation <= 8;
    const W = swap ? rh : rw, H = swap ? rw : rh;
    const raw = [
      null,
      (x, y) => [x, y], (x, y) => [W - 1 - x, y], (x, y) => [W - 1 - x, H - 1 - y], (x, y) => [x, H - 1 - y],
      (x, y) => [y, x], (x, y) => [y, W - 1 - x], (x, y) => [H - 1 - y, W - 1 - x], (x, y) => [H - 1 - y, x],
    ][orientation] || ((x, y) => [x, y]);
    let up = (x, y) => { const [a, b] = raw(x, y); return (b * rw + a) * 4; };
    let vw = W, vh = H;
    if (filmPortrait && H > W) {          // 필름카메라를 세로로 든 것처럼 옆으로 누운 날짜
      const u = up;
      up = (x, y) => u(y, H - 1 - x);
      vw = H; vh = W;
    }
    return { W: vw, H: vh, idx: up, data, uprightW: W, uprightH: H };
  }

  // PIL img.rotate(r, expand=True) 와 같은 좌표계 (r = 90: 반시계, 270: 시계)
  function rotView(v, r) {
    const { W, H, idx } = v;
    if (r === 90) return Object.assign({}, v, { W: H, H: W, idx: (x, y) => idx(W - 1 - y, x) });
    if (r === 270) return Object.assign({}, v, { W: H, H: W, idx: (x, y) => idx(y, H - 1 - x) });
    if (r === 180) return Object.assign({}, v, { idx: (x, y) => idx(W - 1 - x, H - 1 - y) });
    return v;
  }
  const setSeg = s => { SEG = s; };

  return { setSeg, rotView, renderMask, light, DEF, MONO, isMono, monoScore, isZoom, dateColors, MENUS, buildLines, copyrightText, dateText, stamp, makeView, modelText, lensText, exposureText };
})();
