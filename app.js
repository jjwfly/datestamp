"use strict";
{
  const $ = id => document.getElementById(id);
  const MENU_LIST = [
    ["d1", "1", "날짜", "<b>'26 12 20</b> 날짜만"],
    ["d2", "2", "바디+날짜", "윗줄 <b>D3S</b>, 아랫줄 날짜"],
    ["d3", "3", "셔속F+날짜", "윗줄 <b>1/200 F1.8</b>, 아랫줄 날짜"],
    ["d4", "4", "초점거리+셔속F+날짜", "윗줄 <b>35MM 1/200 F1.8</b>, 아랫줄 날짜"],
    ["d5", "5", "바디+셔속F+날짜", "맨 윗줄 <b>D3S</b>, 둘째 줄 <b>1/200 F1.8</b>, 아랫줄 날짜"],
    ["d6", "6", "자동 바디+렌즈+초점거리+셔속F+날짜", "사진마다 렌즈를 보고 자동으로 고릅니다. 단렌즈면 맨 윗줄 <b>D3S</b>, 줌렌즈면 <b>D3S 24-70MM</b>. 둘째 줄 <b>35MM 1/200 F1.8</b>, 아랫줄 날짜. 렌즈 정보가 없으면 단렌즈 모양으로 찍습니다."],
  ];
  const BODIES = ["F3", "F5", "F-801s"];
  const NOBODY = "-";   // 섞인 사진의 필름: 바디 없이 날짜만 (필름 1 모양)
  const DEMO_EX = { make: "NIKON CORPORATION", model: "NIKON D3S", exposure: 1 / 200, fnumber: 5.6, focal: 35, lensSpec: [24, 70, 2.8, 2.8], lensModel: "" };

  // ---------------------------------------------------------- 설정 (이 기기에만 기억)
  const KEY = "film-datestamp-web";
  let S = { menu: "d1", body: "F3", bodyCustom: "", copyOn: false, copyName: "jjwfly", portraitFilm: false, mono: "auto" };
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { /* 저장 안 되는 환경 */ }
  if (S.menu === "d7") S.menu = "d6";   // 예전 7번(줌렌즈)은 6 자동에 합쳐짐
  if (S.menu[0] === "f") S.menu = "d1"; // 예전 필름 메뉴는 없어짐: 필름 스캔은 자동으로 알아봄
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* 무시 */ } };

  // ---------------------------------------------------------- 화면 만들기
  const chip = (name, value, num, label) =>
    `<label class="chip"><input type="radio" name="${name}" id="${name}-${value}" value="${value}"><i>${num}</i><span>${label}</span></label>`;
  $("dMenus").innerHTML = MENU_LIST.filter(m => m[0][0] === "d").map(m => chip("menu", m[0], m[1], m[2])).join("");
  $("bodies").innerHTML = BODIES.map(b => chip("body", b, "", b)).join("") + chip("body", NOBODY, "", "날짜만 (바디 이름 없이)");
  $("monoModes").innerHTML = [["auto", "자동"], ["orange", "항상 주황"], ["grey", "항상 회색"]].map(m => chip("mono", m[0], "", m[1])).join("");

  function syncForm() {
    const m = document.querySelector(`input[name=menu][value="${S.menu}"]`) || document.querySelector("input[name=menu]");
    m.checked = true;
    const b = document.querySelector(`input[name=body][value="${S.body}"]`);
    document.querySelectorAll("input[name=body]").forEach(x => { x.checked = x === b && !S.bodyCustom; });
    $("bodyCustom").value = S.bodyCustom;
    $("copyOn").checked = S.copyOn; $("copyName").value = S.copyName; $("copyName").hidden = !S.copyOn;
    $("portraitFilm").checked = S.portraitFilm;
    $("allFilm").checked = !!S.allFilm;
    const mo = document.querySelector(`input[name=mono][value="${S.mono}"]`) || document.querySelector("input[name=mono]");
    mo.checked = true;
    updateFilmBox();
    $("menuDesc").innerHTML = (MENU_LIST.find(x => x[0] === S.menu) || [])[3] || "";
    updateDateBox();
  }

  // ---------------------------------------------------------- 고른 사진
  let items = [];     // {file, bytes, info, url}
  let current = 0;

  const fmt = d => d ? `'${String(d.getFullYear() % 100).padStart(2, "0")} ${d.getMonth() + 1} ${d.getDate()}` : "날짜 없음";

  function manualDate() {
    const v = $("manualDate").value;
    if (!v) return null;
    const [y, m, d] = v.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  // 필름 방식은 라이트룸이 스캔/가져온 날을 촬영일로 넣으므로 항상 직접 고른 날짜를 쓴다 (Mac 과 같음)
  // 디지털 메뉴인데 필름 스캔으로 보이는 사진 (사진기 노출 정보가 없음). 판단 규칙은 Mac 버전과 같게.
  const looksFilm = info => !(info.ex && (info.ex.exposure || info.ex.fnumber));
  const asFilm = it => !!it && (!!S.allFilm || it.film);
  const filmItems = () => items.filter(it => asFilm(it) && !it.info.stamped);
  const skipAll = () => !!S.filmSkip && !S.allFilm;          // 자동으로 필름이라 본 사진 건너뛰기
  const skipped = it => asFilm(it) && skipAll();
  // 필름은 라이트룸이 스캔/가져온 날을 촬영일로 넣으므로 항상 직접 고른 날짜를 쓴다 (Mac 과 같음)
  const dateOf = it => asFilm(it) ? manualDate() : ((it && it.info.date) || manualDate());
  const bodyName = () => S.bodyCustom.trim() || (S.body === NOBODY ? "" : S.body);
  // 이 사진에 쓸 메뉴: 섞인 필름 사진은 바디가 있으면 필름 2, 없으면 필름 1 모양
  const menuFor = it => asFilm(it) ? (bodyName() ? "f2" : "f1") : S.menu;
  // 필름 사진: "databack" = 스캔에 찍힌 데이터백 날짜 위에 바디 이름만 / "stamp" = 바디와 날짜를 새로 찍기
  const dbMode = () => S.filmMode === "databack";
  const dbItem = it => asFilm(it) && dbMode();
  const dbHits = () => filmItems().filter(it => it.db).map(it => it.db);
  const copyrightFor = d => S.copyOn ? DS.copyrightText(S.copyName.trim() || "jjwfly", d.getFullYear()) : "";

  function renderThumbs() {
    const t = $("thumbs");
    t.textContent = "";
    items.forEach((it, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-current", i === current);
      const img = document.createElement("img");
      img.src = it.url; img.alt = "";
      const s = document.createElement("span");
      const film = asFilm(it);
      s.textContent = it.info.stamped ? "이미 찍힘" : film ? (skipAll() ? "건너뜀" : "필름") : fmt(it.info.date);
      if (!it.info.date || it.info.stamped || film) s.className = "miss";
      b.append(img, s);
      b.addEventListener("click", () => { current = i; renderThumbs(); preview(); });
      t.append(b);
    });
    $("clear").hidden = !items.length;
    updateFilmBox();
  }

  function updateFilmBox() {
    const fi = filmItems();
    $("filmBox").hidden = !fi.length;
    $("filmSkip").checked = !!S.filmSkip;
    $("filmSkip").closest("label").hidden = !!S.allFilm;
    if (fi.length) {
      const names = fi.slice(0, 4).map(it => it.file.name).join(", ") + (fi.length > 4 ? ` 외 ${fi.length - 4}장` : "");
      $("filmMsg").textContent = S.allFilm
        ? `모든 사진(${fi.length}장)을 필름으로 찍습니다. 데이터백 날짜가 이미 찍혀 있는지 고르고, 필름 바디를 고르십시오.`
        : fi.length === items.filter(it => !it.info.stamped).length
          ? `고른 사진 ${fi.length}장이 모두 필름 스캔으로 보입니다 (셔터속도, F값 정보가 없는 사진). 데이터백 날짜가 이미 찍혀 있는지 고르고, 필름 바디를 고르십시오.`
          : `필름 스캔으로 보이는 사진이 ${fi.length}장 있습니다 (셔터속도, F값 정보가 없는 사진): ${names}. 이 사진들만 아래에서 따로 찍고, 나머지는 위 방식으로 찍습니다.`;
      const done = fi.filter(it => it.db !== undefined).length, found = dbHits().length;
      $("dbMsg").textContent = done < fi.length
        ? `데이터백 날짜를 찾는 중… (${done}/${fi.length})`
        : `${fi.length}장 중 ${found}장에서 스캔에 찍힌 데이터백 날짜를 찾았습니다.` + (dbMode() && found < fi.length ? ` 못 찾은 사진은 ${found ? "찾은 사진의 자리" : "바디별 보통 자리"}에 넣습니다.` : "");
    }
    document.querySelectorAll("input[name=filmMode]").forEach(x => { x.checked = x.value === (S.filmMode || "stamp"); });
    $("filmModes").hidden = skipAll();
    $("bodyBox").hidden = !(fi.length && !skipAll());
    // 데이터백 모드는 바디 이름만 넣으므로 '날짜만'은 없음
    document.getElementById("body-" + NOBODY).closest("label").hidden = dbMode();
    updateDateBox();
  }

  function updateDateBox() {
    const missing = items.filter(it => !it.info.date && !asFilm(it)).length;
    const film = filmItems().length && !skipAll() && !dbMode();
    $("dateBox").hidden = !(missing || film);
    $("dateMsg").textContent = film
      ? "필름 스캔은 사진 안의 날짜가 스캔하거나 가져온 날일 수 있어서, 찍을 날짜를 직접 고르십시오. 고른 날짜가 필름 사진에 모두 찍힙니다."
      : (missing ? `${missing}장은 사진 안에 촬영 날짜가 없습니다. 찍을 날짜를 고르십시오.` : "");
    updateGo();
  }

  function updateGo() {
    const go = $("go");
    const todo = items.filter(it => !it.info.stamped && !skipped(it));
    if (!items.length) { go.disabled = true; go.textContent = "사진을 먼저 고르십시오"; return; }
    if (todo.some(dbItem) && !bodyName()) { go.disabled = true; go.textContent = "필름 바디를 고르십시오"; return; }
    if (filmItems().some(it => it.db === undefined) && todo.some(asFilm)) { go.disabled = true; go.textContent = "데이터백 날짜를 찾는 중…"; return; }
    if (todo.some(it => (asFilm(it) && !dbItem(it)) || (!asFilm(it) && !it.info.date)) && !manualDate()) { go.disabled = true; go.textContent = "촬영 날짜를 고르십시오"; return; }
    if (!todo.length) { go.disabled = true; go.textContent = "이미 날짜가 찍힌 사진입니다"; return; }
    go.disabled = false;
    go.textContent = `${todo.length}장 날짜 찍기`;
  }

  // ---------------------------------------------------------- 미리보기
  const loadImg = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
  const imgCache = new Map();

  function demoScene(ctx, w, h) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#6f8fae"); g.addColorStop(0.55, "#d9c3a5"); g.addColorStop(0.56, "#3b3a33"); g.addColorStop(1, "#1d1c19");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#2a2925";
    for (let i = 0; i < 9; i++) { const x = i * w / 8 - 30, bh = h * (0.12 + 0.1 * ((i * 37) % 5) / 5); ctx.fillRect(x, h * 0.56 - bh, w / 10, bh); }
    ctx.fillStyle = "#f4e2c4"; ctx.beginPath(); ctx.arc(w * 0.72, h * 0.3, h * 0.07, 0, 7); ctx.fill();
  }

  let pvToken = 0;
  async function preview() {
    const token = ++pvToken;
    const cv = $("pv"), ctx = cv.getContext("2d", { willReadFrequently: true });
    const it = items[current];
    let w, h, ex, date;
    if (!it) {
      w = 900; h = 600; cv.width = w; cv.height = h;
      demoScene(ctx, w, h);
      ex = DEMO_EX; date = new Date();
      $("pvNote").textContent = "예시 화면입니다. 사진을 고르면 그 사진으로 미리 보여 드립니다.";
    } else {
      let img = imgCache.get(it.url);
      if (!img) { try { img = await loadImg(it.url); imgCache.set(it.url, img); } catch (e) { $("pvNote").textContent = "이 사진은 미리 볼 수 없습니다."; return; } }
      if (token !== pvToken) return;
      const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
      w = Math.round(img.naturalWidth * k); h = Math.round(img.naturalHeight * k);
      cv.width = w; cv.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      ex = it.info.ex; date = dateOf(it) || new Date();
      $("pvNote").textContent = it.info.stamped
        ? "이 사진은 이미 날짜가 찍혀 있어 건너뜁니다."
        : skipped(it) ? "필름으로 보이는 사진이라 건너뜁니다 (찍지 않기를 끄면 찍습니다)."
        : (dateOf(it) ? `${it.file.name} · 미리보기 (실제 파일은 원래 해상도로 찍습니다)` : `${it.file.name} · 날짜를 아직 고르지 않아 오늘 날짜로 미리 보여 드립니다`);
    }
    $("frame").classList.toggle("tall", h > w);
    const data = ctx.getImageData(0, 0, w, h);
    const view = DS.makeView(data.data, w, h, 1, S.portraitFilm);
    const dc = DS.dateColors(view, S.mono);
    if (it && dbItem(it)) putDataback(it, view);
    else if (!it || !skipped(it)) DS.stamp(view, DS.buildLines(ex, date, it ? menuFor(it) : S.menu, bodyName()), copyrightFor(date), dc);
    ctx.putImageData(data, 0, 0);
    $("monoMsg").textContent = S.mono !== "auto" ? "" : (dc.mono ? "이 사진은 흑백으로 인식해서 날짜를 흰빛 회색으로 찍습니다." : "이 사진은 컬러로 인식해서 날짜를 주황색으로 찍습니다.");
  }

  // ---------------------------------------------------------- 데이터백 날짜 찾기 (필름 사진)
  function putDataback(it, view) {
    if (!bodyName()) return;
    const b = DB.batch(dbHits(), bodyName());
    const hit = it.db || { rot: view.W >= view.H ? 0 : b.rot, pos: b.pos };
    DB.putBody(view, bodyName(), hit.pos, hit.rot);
  }

  let detecting = false, modeChosen = false;
  async function detectFilm() {
    if (detecting) return;
    detecting = true;
    try {
      for (;;) {
        const it = filmItems().find(x => x.db === undefined);
        if (!it) break;
        updateFilmBox();
        await tick();
        try {
          // 브라우저로 푼 픽셀 (회전 적용, 맥의 Pillow 와 거의 같은 값)
          const img = imgCache.get(it.url) || await loadImg(it.url);
          imgCache.set(it.url, img);
          let w = img.naturalWidth, h = img.naturalHeight;
          const k = Math.min(1, Math.sqrt(16000000 / (w * h)));
          w = Math.floor(w * k); h = Math.floor(h * k);
          const c = document.createElement("canvas"); c.width = w; c.height = h;
          const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0, w, h);
          const d = ctx.getImageData(0, 0, w, h);
          c.width = c.height = 1;
          it.db = DB.find(DS.makeView(d.data, w, h, 1, false)) || null;
        } catch (e) { it.db = null; }
      }
      const fi = filmItems();
      if (!modeChosen && fi.length) {        // 찾은 장수가 절반 이상이면 '이미 찍혀 있음'을 미리 고름 (Mac 과 같음)
        S.filmMode = dbHits().length * 2 >= fi.length && dbHits().length ? "databack" : "stamp";
      }
    } finally { detecting = false; }
    updateFilmBox(); preview();
  }

  // ---------------------------------------------------------- 실제 찍기 (원래 해상도)
  const tick = () => new Promise(r => setTimeout(r, 30));

  async function pixelsFromCanvas(it) {
    // JPEG 가 아닌 사진: 브라우저로 풀어서 (회전 적용된 상태) 픽셀을 얻는다
    const img = imgCache.get(it.url) || await loadImg(it.url);
    const MAX = 16000000;     // 아이폰 캔버스 한도
    let w = img.naturalWidth, h = img.naturalHeight;
    const k = Math.min(1, Math.sqrt(MAX / (w * h)));
    w = Math.floor(w * k); h = Math.floor(h * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    c.width = c.height = 1;
    return { data: d.data, width: w, height: h, orientation: 1 };
  }

  async function stampOne(it) {
    const info = it.info, date = dateOf(it);
    let px;
    if (info.isJpeg) {
      const dec = window["jpeg-js"].decode(it.bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 2048, maxResolutionInMP: 120 });
      px = { data: dec.data, width: dec.width, height: dec.height, orientation: info.orientation };
    } else {
      px = await pixelsFromCanvas(it);
    }
    if (dbItem(it)) putDataback(it, DS.makeView(px.data, px.width, px.height, px.orientation, false));
    else {
      const view = DS.makeView(px.data, px.width, px.height, px.orientation, S.portraitFilm);
      DS.stamp(view, DS.buildLines(info.ex, date, menuFor(it), bodyName()), copyrightFor(date), DS.dateColors(view, S.mono));
    }
    await tick();
    const enc = window["jpeg-js"].encode({ data: px.data, width: px.width, height: px.height }, 95).data;
    px = null;
    return new Blob([JM.assemble(enc, info.isJpeg ? info : { app1: null, app2: [] })], { type: "image/jpeg" });
  }

  let downloads = null;
  const results = [];

  function addResult(name, blob) {
    const url = URL.createObjectURL(blob);
    results.push({ name, blob });
    const card = document.createElement("div");
    card.className = "card";
    const img = document.createElement("img");
    img.src = url; img.alt = name;
    const bar = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = `${name} · ${(blob.size / 1048576).toFixed(1)}MB`;
    bar.append(label);
    {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn sub"; b.textContent = "저장";
      b.addEventListener("click", () => saveFile({ name, blob }, b));
      bar.append(b);
    }
    card.append(img, bar);
    $("grid").prepend(card);
    $("results").hidden = false;
  }

  // Claude 밖(일반 사파리, GitHub Pages)에서는 아이폰 공유 창 또는 다운로드로 저장
  function canShare(blob, name) {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File([blob], name, { type: "image/jpeg" })] })); }
    catch (e) { return false; }
  }
  async function saveFile(r, btn) {
    if (!downloads) {
      const file = new File([r.blob], r.name, { type: "image/jpeg" });
      if (canShare(r.blob, r.name)) {
        try { await navigator.share({ files: [file] }); if (btn) btn.textContent = "저장됨"; return true; }
        catch (e) { return false; }
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(r.blob); a.download = r.name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      if (btn) btn.textContent = "저장됨";
      return true;
    }
    try {
      await downloads.save({ filename: r.name, data: r.blob });
      if (btn) btn.textContent = "저장됨";
      return true;
    } catch (e) {
      const code = e && e.code;
      if (code === "declined") return false;
      $("status").textContent = code === "rate_limited" ? "잠시 후 다시 누르십시오." : "이 화면에서는 저장할 수 없습니다. 사진을 길게 눌러 저장하십시오.";
      return false;
    }
  }

  async function run(e) {
    e.preventDefault();
    const todo = items.filter(it => !it.info.stamped && !skipped(it));
    if (!todo.length) return;
    $("go").disabled = true;
    let done = 0, fail = 0;
    for (const it of todo) {
      $("status").textContent = `${todo.length}장 중 ${done + fail + 1}번째 찍는 중… (큰 사진은 몇 초 걸립니다)`;
      await tick();
      try {
        const blob = await stampOne(it);
        const base = it.file.name.replace(/\.[^.]+$/, "");
        addResult(`${base}_날짜.jpg`, blob);
        done++;
      } catch (err) {
        fail++;
        console.error(err);
      }
    }
    $("status").textContent = `${done}장 완료` + (fail ? `, ${fail}장 실패 (사진이 너무 크거나 읽을 수 없는 형식입니다)` : "") + ".";
    $("saveAll").hidden = results.length < 2;
    updateGo();
    $("results").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---------------------------------------------------------- 이벤트
  $("files").addEventListener("change", async e => {
    const files = [...e.target.files];
    if (!files.length) return;
    $("status").textContent = "사진 정보를 읽는 중…";
    for (const f of files) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      let info;
      try { info = JM.read(bytes); } catch (err) { info = { isJpeg: false, ex: {}, app2: [] }; }
      items.push({ file: f, bytes, info, url: URL.createObjectURL(f), film: looksFilm(info) });
    }
    e.target.value = "";
    S.filmSkip = false; modeChosen = false;
    current = items.length - files.length;
    $("status").textContent = "";
    renderThumbs(); preview(); detectFilm();
  });

  $("clear").addEventListener("click", () => {
    items.forEach(it => URL.revokeObjectURL(it.url));
    items = []; imgCache.clear(); current = 0;
    renderThumbs(); preview();
  });

  $("form").addEventListener("change", e => {
    const t = e.target;
    if (t.name === "menu") S.menu = t.value;
    else if (t.name === "body") { S.body = t.value; S.bodyCustom = ""; }
    else if (t.id === "copyOn") S.copyOn = t.checked;
    else if (t.id === "portraitFilm") S.portraitFilm = t.checked;
    else if (t.name === "mono") S.mono = t.value;
    else if (t.id === "filmSkip") { S.filmSkip = t.checked; renderThumbs(); }
    else if (t.id === "allFilm") { S.allFilm = t.checked; modeChosen = false; renderThumbs(); detectFilm(); }
    else if (t.name === "filmMode") { S.filmMode = t.value; modeChosen = true; }
    else if (t.id === "manualDate") updateGo();
    save(); syncForm(); preview();
  });
  $("form").addEventListener("input", e => {
    const t = e.target;
    if (t.id === "bodyCustom") {
      S.bodyCustom = t.value;
      document.querySelectorAll("input[name=body]").forEach(x => { x.checked = !S.bodyCustom && x.value === S.body; });
    } else if (t.id === "copyName") S.copyName = t.value;
    else return;
    save(); preview();
  });
  $("form").addEventListener("submit", run);

  // 미리보기를 누르면 날짜가 찍힌 구석을 크게 보여 준다
  $("frame").addEventListener("click", () => {
    const f = $("frame"), on = !f.classList.contains("zoom");
    const cv = $("pv");
    const side = S.portraitFilm && cv.height > cv.width ? "92% 8%" : "92% 92%";
    cv.style.transformOrigin = side;
    f.classList.toggle("zoom", on);
    $("zoomTag").textContent = on ? "다시 누르면 전체" : "눌러서 확대";
  });

  $("saveAll").addEventListener("click", async () => {
    if (!downloads && navigator.canShare) {
      const files = results.map(r => new File([r.blob], r.name, { type: "image/jpeg" }));
      try { if (navigator.canShare({ files })) { await navigator.share({ files }); return; } } catch (e) { return; }
    }
    for (const r of results) if (!(await saveFile(r))) break;
  });

  syncForm();
  preview();

  // 저장 버튼 (Claude 앱/웹에서 열었을 때)
  (async () => {
    try { downloads = window.claude && window.claude.use ? await window.claude.use("downloads") : null; } catch (e) { downloads = null; }
    if (downloads) $("saveHelp").textContent = "\"저장\"을 누르면 공유 창이 열립니다. \"이미지 저장\"을 누르면 사진 앱에 들어갑니다. 사진을 길게 눌러 저장해도 됩니다.";
  })();
}
