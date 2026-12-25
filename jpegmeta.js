/* JPEG 머리말(EXIF, 색 프로파일) 읽고 다시 붙이기 */
"use strict";

const JM = (() => {
  const MARK = "FILM-DATESTAMP";

  function segments(b) {
    const out = [];
    if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xFF) break;
      const mk = b[i + 1];
      if (mk === 0xFF) { i++; continue; }
      if (mk === 0xDA || mk === 0xD9) break;           // 영상 데이터 시작
      const len = (b[i + 2] << 8) | b[i + 3];
      out.push({ marker: mk, start: i, end: i + 2 + len });
      i += 2 + len;
    }
    return out;
  }

  const ascii = (b, s, e) => { let r = ""; for (let i = s; i < e; i++) r += String.fromCharCode(b[i]); return r; };

  function readTiff(b, base) {
    const le = b[base] === 0x49;
    const u16 = o => le ? b[base + o] | (b[base + o + 1] << 8) : (b[base + o] << 8) | b[base + o + 1];
    const u32 = o => le
      ? (b[base + o] | (b[base + o + 1] << 8) | (b[base + o + 2] << 16) | (b[base + o + 3] << 24)) >>> 0
      : ((b[base + o] << 24) | (b[base + o + 1] << 16) | (b[base + o + 2] << 8) | b[base + o + 3]) >>> 0;
    const s32 = o => u32(o) | 0;
    const SZ = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 12: 8 };
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    function ifd(off) {
      const tags = {};
      const n = u16(off);
      for (let k = 0; k < n; k++) {
        const e = off + 2 + k * 12;
        const tag = u16(e), type = u16(e + 2), cnt = u32(e + 4);
        const size = (SZ[type] || 1) * cnt;
        const vo = size <= 4 ? e + 8 : u32(e + 8);
        if (base + vo + size > b.length) continue;
        let v;
        if (type === 2) v = ascii(b, base + vo, base + vo + cnt).replace(/\0.*$/s, "").trim();
        else if (type === 3) v = Array.from({ length: cnt }, (_, i) => u16(vo + i * 2));
        else if (type === 4) v = Array.from({ length: cnt }, (_, i) => u32(vo + i * 4));
        else if (type === 5) v = Array.from({ length: cnt }, (_, i) => { const d = u32(vo + i * 8 + 4); return d ? u32(vo + i * 8) / d : null; });
        else if (type === 10) v = Array.from({ length: cnt }, (_, i) => { const d = s32(vo + i * 8 + 4); return d ? s32(vo + i * 8) / d : null; });
        else if (type === 11) v = Array.from({ length: cnt }, (_, i) => dv.getFloat32(base + vo + i * 4, le));
        else if (type === 12) v = Array.from({ length: cnt }, (_, i) => dv.getFloat64(base + vo + i * 8, le));
        else v = b.subarray(base + vo, base + vo + cnt);
        tags[tag] = v;
      }
      return tags;
    }
    if (u16(2) !== 42) return null;
    const ifd0 = ifd(u32(4));
    const sub = ifd0[0x8769] ? ifd(ifd0[0x8769][0]) : {};
    return { ifd0, sub };
  }

  function parseDate(s) {
    const m = /^(\d{4}):(\d\d):(\d\d)/.exec(s || "");
    if (!m || m[1] === "0000") return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d) ? null : d;
  }

  // 사진 파일 바이트 -> 필요한 정보
  function read(bytes) {
    const segs = segments(bytes);
    const info = { isJpeg: !!segs, orientation: 1, date: null, stamped: false, app1: null, app2: [], ex: {} };
    if (!segs) return info;
    for (const s of segs) {
      const body = bytes.subarray(s.start + 4, s.end);
      if (s.marker === 0xE1 && ascii(body, 0, 4) === "Exif" && !info.app1) {
        info.app1 = bytes.subarray(s.start, s.end);
        let t = null;
        try { t = readTiff(bytes, s.start + 10); } catch (e) { t = null; }
        if (t) {
          const { ifd0, sub } = t;
          info.orientation = (ifd0[274] && ifd0[274][0]) || 1;
          // 306(수정한 날짜)는 라이트룸 편집 날짜라서 쓰지 않는다
          info.date = parseDate(sub[36867]) || parseDate(sub[36868]);
          const uc = sub[37510];
          if (uc && ascii(uc, 0, uc.length).includes(MARK)) info.stamped = true;
          const r = v => Array.isArray(v) ? v[0] : null;
          info.ex = {
            make: typeof ifd0[271] === "string" ? ifd0[271] : "",
            model: typeof ifd0[272] === "string" ? ifd0[272] : "",
            exposure: r(sub[33434]), fnumber: r(sub[33437]), focal: r(sub[0x920A]),
            lensSpec: Array.isArray(sub[0xA432]) ? sub[0xA432] : null,
            lensModel: typeof sub[0xA434] === "string" ? sub[0xA434] : "",
          };
        }
      } else if (s.marker === 0xE2 && ascii(body, 0, 11) === "ICC_PROFILE") {
        info.app2.push(bytes.subarray(s.start, s.end));
      } else if (s.marker === 0xFE && ascii(body, 0, body.length).includes(MARK)) {
        info.stamped = true;
      }
    }
    return info;
  }

  // 새로 인코딩한 JPEG 에서 JFIF 머리말을 빼고, 원본 EXIF + 색 프로파일 + 표시(COM)를 넣는다
  function assemble(encoded, info) {
    const segs = segments(encoded) || [];
    let rest = 2;
    for (const s of segs) if (s.marker === 0xE0 || s.marker === 0xFE) rest = s.end; else break;
    const com = new TextEncoder().encode(MARK);
    const comSeg = new Uint8Array(4 + com.length);
    comSeg.set([0xFF, 0xFE, (com.length + 2) >> 8, (com.length + 2) & 255]); comSeg.set(com, 4);
    const parts = [new Uint8Array([0xFF, 0xD8])];
    if (info.app1) parts.push(info.app1);
    parts.push(...info.app2, comSeg, encoded.subarray(rest));
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  return { read, assemble };
})();
