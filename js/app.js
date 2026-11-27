/* ================================================================
 * 마카오·홍콩 여행 가이드 앱
 * 데이터는 data/*.js 에 있고, 이 파일은 화면만 그려요.
 * ================================================================ */
// 잠금 화면(js/gate.js)이 비밀번호를 확인한 뒤에 시작해요.
window.startApp = () => {
  "use strict";

  const T = window.TRIP;
  const ZONES = window.ZONES;
  const BASE_PLACES = window.PLACES;

  const CATS = {
    all:       { label: "전체", icon: "✨" },
    food:      { label: "맛집", icon: "🍜", color: "var(--c-food)" },
    dessert:   { label: "디저트·카페", icon: "🍮", color: "var(--c-dessert)" },
    sight:     { label: "구경", icon: "🏛️", color: "var(--c-sight)" },
    night:     { label: "야경", icon: "🌃", color: "var(--c-night)" },
    shop:      { label: "쇼핑", icon: "🛍️", color: "var(--c-shop)" },
    rest:      { label: "쉼터", icon: "🪑", color: "var(--c-rest)" },
    breakfast: { label: "조식", icon: "🍳" },
    fav:       { label: "찜", icon: "⭐" },
  };
  const CAT_ORDER = ["all", "food", "dessert", "sight", "night", "shop", "rest", "breakfast", "fav"];
  const DISTS = [
    { v: 0, label: "거리 전체" },
    { v: 500, label: "500m 이내" },
    { v: 1000, label: "1km 이내" },
    { v: 2000, label: "2km 이내" },
  ];
  const TERRAIN = {
    flat: { label: "평지", cls: "t-flat", icon: "🟢", factor: 1 },
    some: { label: "계단·경사 조금", cls: "t-some", icon: "🟡", factor: 1.2 },
    hill: { label: "오르막 많음", cls: "t-hill", icon: "🔴", factor: 1.5 },
  };
  const WALK_M_PER_MIN = 60;    // 천천히 걷는 속도
  const ROUTE_FACTOR = 1.3;     // 직선거리 → 실제 길 보정
  const TAXI_OVER_M = 1500;     // 이 이상이면 택시 추천
  const NEAR_ZONE_M = 25000;    // 내 위치가 이 안이면 '내 위치 기준'
  const TZ = "Asia/Hong_Kong";
  const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  /* ---------------- 저장소 ---------------- */
  const STORE_KEY = "hkmo-guide-v1";
  const store = Object.assign({ fav: {}, visited: {}, memo: {}, lastDay: null }, safeParse(localStorage.getItem(STORE_KEY)));
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(store)); }
  function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }

  /* ---------------- 상태 ---------------- */
  const state = {
    dayIdx: 0,
    zone: null,
    cat: "all",
    dist: 0,
    me: null,          // {lat, lng, acc}
    view: "map",
    selected: null,
    expanded: false,
  };

  /* ---------------- 시간 (홍콩·마카오 시간 기준) ---------------- */
  function nowParts() {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
    const hour = Number(p.hour) % 24;
    return { date: `${p.year}-${p.month}-${p.day}`, hour, min: Number(p.minute), mins: hour * 60 + Number(p.minute) };
  }
  function toMins(hhmm) { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; }
  function dateLabel(d) {
    const [y, m, dd] = d.split("-").map(Number);
    const w = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
    return `${m}/${dd} (${WEEK[w]})`;
  }

  /* ---------------- 호텔·기준점 ---------------- */
  function hotelOfNight(date) {
    const s = T.STAYS.find(s => s.checkIn <= date && date < s.checkOut);
    return s ? { key: s.hotel, ...T.HOTELS[s.hotel], stay: s } : null;
  }
  function hotelOfMorning(date) {
    const s = T.STAYS.find(s => s.checkOut === date);
    return s ? { key: s.hotel, ...T.HOTELS[s.hotel], stay: s } : null;
  }
  function hotelOfDay(date) { return hotelOfNight(date) || hotelOfMorning(date); }
  function hotelsTouching(date) {
    return T.STAYS.filter(s => s.checkIn <= date && date <= s.checkOut).map(s => s.hotel);
  }

  /* ---------------- 장소 모으기 (호텔 시설 포함) ---------------- */
  function hotelFacilities() {
    const out = [];
    for (const [key, h] of Object.entries(T.HOTELS)) {
      for (const f of h.facilities || []) {
        out.push({ ...f, zone: f.zone || h.zone || "cotai", hotelKey: key, hotelName: h.name, wiki: f.wiki || h.wiki });
      }
    }
    return out;
  }
  const ALL_PLACES = [...BASE_PLACES, ...hotelFacilities()];
  const PLACE_BY_ID = Object.fromEntries(ALL_PLACES.map(p => [p.id, p]));

  function placesFor(day, zone) {
    const hotels = hotelsTouching(day.date);
    return ALL_PLACES.filter(p => p.zone === zone && (!p.hotelKey || hotels.includes(p.hotelKey)));
  }

  /* ---------------- 거리 ---------------- */
  function haversine(a, b) {
    const R = 6371000, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  function walkInfo(meters, terrain) {
    const f = (TERRAIN[terrain] || TERRAIN.flat).factor;
    const mins = Math.max(1, Math.round(meters * ROUTE_FACTOR / WALK_M_PER_MIN * f));
    const taxi = meters > TAXI_OVER_M;
    return { mins, taxi, km: (meters / 1000).toFixed(1) };
  }
  function distText(meters, terrain) {
    const w = walkInfo(meters, terrain);
    return w.taxi ? `택시 추천 ${w.km}km` : `도보 ${w.mins}분`;
  }

  function origin(day, zone) {
    const z = ZONES[zone];
    if (state.me) {
      const d = haversine(state.me, { lat: z.center[0], lng: z.center[1] });
      if (d < NEAR_ZONE_M) return { ...state.me, label: "📍 내 위치 기준", isMe: true };
    }
    if (z.anchor === "hotel") {
      const h = hotelOfDay(day.date);
      if (h) return { lat: h.lat, lng: h.lng, label: `🏨 ${h.name} 기준` };
    } else if (z.anchor) {
      return { lat: z.anchor.lat, lng: z.anchor.lng, label: `📌 ${z.anchor.name} 기준` };
    }
    return { lat: z.center[0], lng: z.center[1], label: `🗺️ ${z.name} 중심 기준` };  }

  /* ---------------- 영업시간 ---------------- */
  function openStatus(p) {
    if (!p.hours) return null;
    const [o, c] = p.hours.split("-");
    const n = nowParts().mins;
    let open = toMins(o), close = toMins(c);
    if (close === 0) close = 24 * 60;
    const isOpen = close > open ? (n >= open && n < close) : (n >= open || n < close);
    return { isOpen, text: p.hours.replace("-", "~") };
  }

  /* ---------------- 유틸 ---------------- */
  const $ = (s, el = document) => el.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function toast(msg, ms = 2200) {
    const t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
  }
  function catColor(p) { return (CATS[p.cat] && CATS[p.cat].color) || "var(--green)"; }
  const icon = (id, cls = "") => `<svg class="${cls}"><use href="#${id}"/></svg>`;
  function thumbImg(p) {
    const url = p.wiki && Photos.thumb(p.wiki);
    return url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">${catIcon(p)}` : catIcon(p);
  }
  function gmapsPhotosUrl(p) {
    const city = ZONES[p.zone] ? ZONES[p.zone].city : "";
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.zh.split(/[\s(]/)[0]} ${city === "홍콩" ? "香港" : "澳門"}`)}`;
  }
  function catIcon(p) { return p.hotelKey && p.cat === "rest" ? "🏊" : (CATS[p.cat] ? CATS[p.cat].icon : "📍"); }
  function gmapsUrl(p) {
    return `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=walking`;
  }

  /* ================================================================
   * 지도
   * ================================================================ */
  let map, layer, meMarker;
  function initMap() {
    if (!window.L) { $("#map").innerHTML = '<div class="empty">지도를 불러오지 못했어요.<br>인터넷 연결을 확인해 주세요.<br>아래 목록은 그대로 쓸 수 있어요.</div>'; return; }
    map = L.map("map", { zoomControl: false, attributionControl: true }).setView([22.15, 113.56], 14);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }

  function pinIcon(p, dim, sel) {
    return L.divIcon({
      className: "", iconSize: [40, 40], iconAnchor: [20, 47],
      html: `<div class="pin${dim ? " dim" : ""}${sel ? " sel" : ""}" style="background:${catColor(p)}"><span>${catIcon(p)}</span></div>`,
    });
  }

  function renderMap(day, list, shown, org) {
    if (!map) return;
    layer.clearLayers();
    const bounds = [];
    for (const p of list) {
      const dim = !shown.has(p.id);
      const m = L.marker([p.lat, p.lng], { icon: pinIcon(p, dim, state.selected === p.id), zIndexOffset: dim ? 0 : 500 });
      m.on("click", () => openPlace(p.id));
      m.addTo(layer);
      if (!dim) bounds.push([p.lat, p.lng]);
    }
    // 호텔 / 거점
    const hotels = hotelsTouching(day.date).map(k => T.HOTELS[k]);
    for (const h of hotels) {
      L.marker([h.lat, h.lng], { icon: L.divIcon({ className: "", iconSize: [44, 44], iconAnchor: [22, 22], html: '<div class="pin-hub">🏨</div>' }), zIndexOffset: 800 })
        .bindTooltip(h.name, { direction: "top", offset: [0, -20] }).addTo(layer);
    }
    for (const hub of Object.values(T.HUBS)) {
      L.marker([hub.lat, hub.lng], { icon: L.divIcon({ className: "", iconSize: [44, 44], iconAnchor: [22, 22], html: `<div class="pin-hub">${hub.icon}</div>` }), zIndexOffset: 700 })
        .bindTooltip(hub.name, { direction: "top", offset: [0, -20] }).addTo(layer);
    }
    if (org.isMe) bounds.push([org.lat, org.lng]);
    updateMeMarker();
    if (renderMap._fitKey !== `${state.dayIdx}|${state.zone}|${state.cat}|${state.dist}`) {
      renderMap._fitKey = `${state.dayIdx}|${state.zone}|${state.cat}|${state.dist}`;
      if (bounds.length >= 2) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 17 });
      else { const z = ZONES[state.zone]; map.setView(bounds[0] || z.center, z.zoom); }
    }
  }

  function updateMeMarker() {
    if (!map) return;
    if (!state.me) { if (meMarker) { meMarker.remove(); meMarker = null; } return; }
    const ll = [state.me.lat, state.me.lng];
    if (!meMarker) meMarker = L.marker(ll, { icon: L.divIcon({ className: "", iconSize: [22, 22], iconAnchor: [11, 11], html: '<div class="me-dot"></div>' }), zIndexOffset: 1000, interactive: false }).addTo(map);
    else meMarker.setLatLng(ll);
  }

  /* ================================================================
   * 위치
   * ================================================================ */
  let watchId = null;
  function startLocation(userAsked) {
    if (!("geolocation" in navigator)) { if (userAsked) toast("이 폰에서는 위치를 쓸 수 없어요."); return; }
    if (watchId !== null) {
      if (userAsked && state.me && map) { map.setView([state.me.lat, state.me.lng], 17); $("#btnLocate").classList.add("on"); }
      if (userAsked && !state.me) toast("위치를 찾는 중이에요…");
      return;
    }
    if (userAsked) toast("위치를 찾는 중이에요…");
    watchId = navigator.geolocation.watchPosition(pos => {
      const next = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy };
      const moved = !state.me || haversine(state.me, next) > 25;
      const first = !state.me;
      state.me = next;
      if (moved) render();
      if (first && userAsked && map) map.setView([next.lat, next.lng], 17);
    }, err => {
      watchId = null;
      if (userAsked || err.code === 1) toast(err.code === 1 ? "위치 권한이 꺼져 있어요. 숙소 기준으로 보여드릴게요." : "위치를 찾지 못했어요.");
    }, { enableHighAccuracy: true, maximumAge: 20000, timeout: 20000 });
  }

  /* ================================================================
   * 탐색 화면
   * ================================================================ */
  function currentDay() { return T.DAYS[state.dayIdx]; }

  function renderTopbar() {
    const d = currentDay();
    $("#dayTitle").innerHTML = `${state.dayIdx + 1}일차 ${dateLabel(d.date)}<i class="caret"></i><small>${esc(d.title)}</small>`;
    $("#dayPrev").disabled = state.dayIdx === 0;
    $("#dayNext").disabled = state.dayIdx === T.DAYS.length - 1;
  }

  function renderBanners(day) {
    const out = [];
    const now = nowParts();
    const isToday = now.date === day.date;

    // 카운트다운
    if (day.deadline) {
      const dl = day.deadline, hub = T.HUBS[dl.hub];
      const verify = dl.verified ? "" : '<span class="tag-verify">시간 확인 필요</span>';
      let sub = "";
      if (hub && state.me && haversine(state.me, hub) < 60000) {
        sub = `여기서 ${hub.name}까지 ${distText(haversine(state.me, hub), "flat")}`;
      } else if (hub) sub = `${hub.name}`;
      if (isToday) {
        const left = toMins(dl.time) - now.mins;
        const cls = left < 60 ? "danger" : left < 150 ? "warn" : "";
        const leftTxt = left <= 0 ? "시간이 지났어요" : `${Math.floor(left / 60)}시간 ${left % 60}분 남음`;
        out.push(`<div class="banner ${cls}"><div class="b-icon">${hub ? hub.icon : "⏰"}</div><div class="b-text"><div class="b-main">${esc(dl.label)} ${dl.time} <span class="b-left">${leftTxt}</span>${verify}</div><div class="b-sub">${esc(sub)}</div></div></div>`);
      } else {
        out.push(`<div class="banner"><div class="b-icon">${hub ? hub.icon : "⏰"}</div><div class="b-text"><div class="b-main">${esc(dl.label)} ${dl.time}${verify}</div><div class="b-sub">당일에는 남은 시간을 알려드려요</div></div></div>`);
      }
    }

    // 시간대 추천
    const h = now.hour;
    let reco = null;
    if (h >= 6 && h < 10) reco = { icon: "🍳", text: "아침이에요. 조식 먹을 곳을 볼까요?", cat: "breakfast" };
    else if (h >= 14 && h < 17) reco = { icon: "🍮", text: "출출한 오후! 디저트·카페 어때요?", cat: "dessert" };
    else if (h >= 18 && h < 23) reco = { icon: "🌃", text: "해가 졌어요. 야경 명소를 볼까요?", cat: "night" };
    if (reco && state.cat !== reco.cat) {
      out.push(`<div class="banner"><div class="b-icon">${reco.icon}</div><div class="b-text"><div class="b-main">${reco.text}</div></div><button data-reco="${reco.cat}">보기</button></div>`);
    }
    $("#banners").innerHTML = out.join("");
    $("#banners").querySelectorAll("[data-reco]").forEach(b => b.onclick = () => { state.cat = b.dataset.reco; render(); });
  }

  function renderZoneTabs(day) {
    const el = $("#zoneTabs");
    if (day.zones.length <= 1) { el.innerHTML = ""; el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = day.zones.map(z => `<button data-zone="${z}" class="${z === state.zone ? "active" : ""}">${esc(ZONES[z].name)}</button>`).join("");
    el.querySelectorAll("button").forEach(b => b.onclick = () => { state.zone = b.dataset.zone; state.cat = "all"; render(); });
  }

  function renderChips(list) {
    const hasBreakfast = list.some(p => p.breakfast);
    const cats = CAT_ORDER.filter(c => c === "all" || c === "fav" || (c === "breakfast" ? hasBreakfast : list.some(p => p.cat === c || (c === "night" && p.night))));
    if (!cats.includes(state.cat)) state.cat = "all";
    $("#catChips").innerHTML = cats.map(c => `<button class="chip ${state.cat === c ? "active" : ""}" data-cat="${c}">${CATS[c].icon} ${CATS[c].label}</button>`).join("");
    $("#catChips").querySelectorAll(".chip").forEach(b => b.onclick = () => { state.cat = b.dataset.cat; render(); });
    $("#distChips").innerHTML = DISTS.map(d => `<button class="chip ${state.dist === d.v ? "active" : ""}" data-d="${d.v}">${d.label}</button>`).join("");
    $("#distChips").querySelectorAll(".chip").forEach(b => b.onclick = () => { state.dist = Number(b.dataset.d); render(); });
  }

  function matchCat(p) {
    switch (state.cat) {
      case "all": return true;
      case "night": return p.cat === "night" || !!p.night;
      case "breakfast": return !!p.breakfast;
      case "fav": return !!store.fav[p.id];
      default: return p.cat === state.cat;
    }
  }

  function renderList(day) {
    const list = placesFor(day, state.zone);
    renderChips(list);
    const org = origin(day, state.zone);
    $("#originNote").textContent = org.label;

    const rows = list.map(p => ({ p, d: haversine(org, p) }))
      .filter(r => matchCat(r.p))
      .filter(r => !state.dist || r.d <= state.dist)
      .sort((a, b) => a.d - b.d);
    const shown = new Set(rows.map(r => r.p.id));

    $("#listHead").innerHTML = `<span><b>${rows.length}곳</b> 가까운 순</span><span>${esc(ZONES[state.zone].name)}</span>`;
    const ul = $("#placeList");
    if (!rows.length) {
      ul.innerHTML = `<li class="empty">조건에 맞는 곳이 없어요.<br><button id="resetFilter">전체 보기</button></li>`;
      $("#resetFilter").onclick = () => { state.cat = "all"; state.dist = 0; render(); };
    } else {
      ul.innerHTML = rows.map(({ p, d }) => {
        const w = walkInfo(d, p.terrain);
        const t = TERRAIN[p.terrain] || TERRAIN.flat;
        const os = openStatus(p);
        const tags = [
          p.hotelKey && `<span class="tag hotel">우리 호텔 ${esc(p.hotelName)}</span>`,
          store.fav[p.id] && `<span class="tag mine">찜</span>`,
          store.visited[p.id] && `<span class="tag mine">다녀옴</span>`,
          store.memo[p.id] && `<span class="tag mine">메모</span>`,
        ].filter(Boolean).join("");
        return `<li class="place" data-id="${p.id}">
          <div class="p-main">
            <div class="p-title"><span class="p-name">${esc(p.name)}</span><span class="p-cat">${CATS[p.cat] ? CATS[p.cat].label : ""}</span></div>
            <div class="p-line">
              <span class="p-dist${w.taxi ? " taxi" : ""}">${distText(d, p.terrain)}</span>
              ${os ? `<span class="${os.isOpen ? "p-open" : "p-closed"}">${os.isOpen ? "영업 중" : "영업 전·후"}</span>` : ""}
              <span>${t.label}</span>
              ${p.seat ? "<span>앉을 곳 있음</span>" : ""}
              ${p.price ? `<span>${esc(p.price)}</span>` : ""}
            </div>
            <div class="p-desc">${esc(p.desc)}</div>
            ${tags ? `<div class="p-tags">${tags}</div>` : ""}
          </div>
          <div class="p-thumb" style="background:color-mix(in srgb, ${catColor(p)} 14%, #fff)">${thumbImg(p)}</div>
        </li>`;
      }).join("");
      ul.querySelectorAll(".place").forEach(li => li.onclick = () => openPlace(li.dataset.id));
      // 인터넷이 되면 사진 썸네일을 불러와서 아이콘 자리에 넣어요
      Photos.loadThumbs(rows.map(r => r.p.wiki).filter(Boolean), () => { if (state.view === "map") renderList(currentDay()); });
    }
    renderMap(day, list, shown, org);
  }

  /* ================================================================
   * 장소 상세
   * ================================================================ */
  function openPlace(id) {
    const p = PLACE_BY_ID[id];
    if (!p) return;
    state.selected = id;
    const day = currentDay();
    const org = origin(day, p.zone);
    const d = haversine(org, p);
    const t = TERRAIN[p.terrain] || TERRAIN.flat;
    const os = openStatus(p);
    const w = walkInfo(d, p.terrain);
    const rows = [
      ["영업시간", os ? `${os.text} <b class="${os.isOpen ? "p-open" : "p-closed"}">${os.isOpen ? "영업 중" : "영업 전·후"}</b>` : (p.hotelKey ? "호텔 프런트에 물어보기" : "언제나 (야외)")],
      p.menu && ["추천 메뉴", esc(p.menu)],
      p.price && ["가격대", esc(p.price)],
      ["걷기", `${t.icon} ${t.label}`],
      ["앉을 곳", p.seat ? "있어요" : "거의 없어요"],
    ].filter(Boolean);
    const fav = !!store.fav[p.id], visited = !!store.visited[p.id];

    $("#sheetContent").innerHTML = `
      <div class="gallery" id="dGallery"></div>
      <div class="d-head">
        <h2 class="d-name">${esc(p.name)}<span class="d-cat">${CATS[p.cat] ? CATS[p.cat].label : ""}${p.hotelKey ? ", 우리 호텔" : ""}</span></h2>
        <div class="d-zh">${esc(p.zh)}</div>
        <div class="d-line p-line"><span class="p-dist${w.taxi ? " taxi" : ""}">${distText(d, p.terrain)}</span><span class="small">${esc(org.label.replace(/^\S+\s/, ""))}</span></div>
      </div>
      <div class="d-actions">
        <a class="go" href="${gmapsUrl(p)}" target="_blank" rel="noopener">${icon("i-route")}길찾기</a>
        <button id="dShow">${icon("i-card")}보여주기</button>
        <button id="dFav" class="${fav ? "on" : ""}">${icon(fav ? "i-star-fill" : "i-star")}${fav ? "찜함" : "찜하기"}</button>
        <button id="dVisit" class="${visited ? "on" : ""}">${icon(visited ? "i-check-fill" : "i-check")}다녀왔어요</button>
      </div>
      <div class="sec">
        <p class="d-desc">${esc(p.desc)}</p>
        ${p.tip ? `<div class="d-tip">💡 ${esc(p.tip)}</div>` : ""}
        <a class="more-link" href="${gmapsPhotosUrl(p)}" target="_blank" rel="noopener">구글 지도에서 사진·후기 더 보기<span class="chev">${icon("i-right")}</span></a>
      </div>
      <div class="sec">
        <div class="sec-title">정보</div>
        ${rows.map(([k, v]) => `<div class="info-row"><div class="k">${k}</div><div>${v}</div></div>`).join("")}
      </div>
      <div class="sec">
        <div class="sec-title">아빠 메모</div>
        <textarea class="memo" id="dMemo" placeholder="맛은 어땠는지, 또 오고 싶은지 적어두세요">${esc(store.memo[p.id] || "")}</textarea>
        <div class="saved-note" id="dSaved"></div>
        <p class="small" style="margin:8px 0 0">정보 확인일 ${T.checkedAt}. 영업시간은 바뀔 수 있어요.</p>
      </div>
    `;
    fillGallery(p);
    $("#dShow").onclick = () => showBig({ zh: p.zh, addr: p.addrZh || "", en: "", ko: p.name });
    $("#dFav").onclick = () => { toggle(store.fav, p.id); openPlace(p.id); refreshBehind(); };
    $("#dVisit").onclick = () => { if (store.visited[p.id]) delete store.visited[p.id]; else store.visited[p.id] = Date.now(); save(); openPlace(p.id); refreshBehind(); };
    let memoT;
    $("#dMemo").oninput = e => {
      clearTimeout(memoT);
      memoT = setTimeout(() => {
        const v = e.target.value.trim();
        if (v) store.memo[p.id] = e.target.value; else delete store.memo[p.id];
        save(); $("#dSaved").textContent = "메모를 저장했어요"; refreshBehind();
      }, 400);
    };
    openOverlay("#sheet");
    if (map && state.view === "map") renderList(currentDay());
  }
  /* 상세 화면 맨 위 사진 (인터넷 연결 시) */
  function fillGallery(p) {
    const el = $("#dGallery");
    if (!p.wiki) { el.hidden = true; return; }
    el.hidden = false;
    // 오프라인이어도 한 번 본 곳은 저장본으로 보여줄 수 있어서 일단 시도해요
    el.innerHTML = `<div class="g-msg">사진을 불러오는 중이에요</div>`;
    Photos.gallery(p.wiki).then(list => {
      if (state.selected !== p.id) return;
      if (!list.length) { el.hidden = true; return; }
      el.innerHTML = `<div class="g-track">${list.map(ph => `<figure><img src="${esc(ph.src)}" alt="${esc(p.name)} 사진" loading="lazy"><figcaption>사진 <a href="${esc(ph.page)}" target="_blank" rel="noopener">${esc(ph.credit || "위키미디어 공용")}</a></figcaption></figure>`).join("")}</div>
        ${list.length > 1 ? `<div class="g-count"><b>1</b> / ${list.length}</div>` : ""}`;
      const track = el.querySelector(".g-track"), cnt = el.querySelector(".g-count b");
      if (cnt) track.addEventListener("scroll", () => { cnt.textContent = Math.round(track.scrollLeft / track.clientWidth) + 1; }, { passive: true });
    }).catch(() => {
      if (state.selected === p.id) el.innerHTML = `<div class="g-msg">${Photos.online() ? "사진을 불러오지 못했어요. 잠시 뒤 다시 열어보세요." : "인터넷에 연결되면 사진을 볼 수 있어요"}</div>`;
    });
  }
  function toggle(obj, id) { if (obj[id]) delete obj[id]; else obj[id] = true; save(); }
  // 창을 열 때 기록을 하나 쌓아서, '뒤로' 버튼이 앱을 끄지 않고 창만 닫게 해요.
  function openOverlay(sel) {
    if ($(sel).hidden) { $(sel).hidden = false; history.pushState({ overlay: sel }, ""); }
  }
  function closeOverlay(sel) {
    if ($(sel).hidden) return;
    if (history.state && history.state.overlay) history.back();
    else $(sel).hidden = true;
  }
  function closeSheet() { closeOverlay("#sheet"); }
  function refreshBehind() { if (state.view === "map") renderList(currentDay()); if (state.view === "mine") renderMine(); }

  let bigSpeech = "";
  function resetSpeakBtn() {
    $("#speakBtn").classList.remove("playing");
    $("#speakLabel").textContent = "중국어로 들려주기";
  }
  function onSpeakClick() {
    if (Speech.speaking()) { Speech.stop(); resetSpeakBtn(); return; }
    $("#speakBtn").classList.add("playing");
    $("#speakLabel").textContent = "말하는 중… (누르면 멈춤)";
    Speech.speak(bigSpeech, (ok, err) => {
      resetSpeakBtn();
      if (!ok && err !== "interrupted" && err !== "canceled") {
        toast("소리가 나지 않으면: 폰 설정 → 텍스트 음성 변환에서 '중국어(홍콩)' 음성을 내려받아 주세요.", 5000);
      }
    });
  }

  function showBig({ zh, addr, en, ko, hint }) {
    $("#bigcardContent").innerHTML = `
      ${hint === "" ? "" : `<div class="bc-hint">${esc(hint || "請帶我去這裡")}</div><div class="bc-hint-ko">${hint ? "" : "여기로 가 주세요"}</div>`}
      <div class="bc-zh">${esc(zh)}</div>
      ${addr ? `<div class="bc-addr">${esc(addr)}</div>` : ""}
      ${en ? `<div class="bc-en">${esc(en)}</div>` : ""}
      ${ko ? `<div class="bc-ko">${esc(ko)}</div>` : ""}`;
    // 스피커 버튼: 한자 이름(과 주소)을 중국어로 읽어요
    // 목적지 카드면 "실례합니다, ○○에 가고 싶어요" 처럼 문장으로 읽어요 (광둥어)
    bigSpeech = hint === "" ? zh : `唔該，我想去${zh}。${addr ? `地址係${addr}。` : ""}`;
    resetSpeakBtn();
    $("#speakBtn").hidden = !Speech.supported;
    openOverlay("#bigcard");
  }

  /* ================================================================
   * 오늘
   * ================================================================ */
  function renderToday() {
    const day = currentDay();
    const night = hotelOfNight(day.date), morning = hotelOfMorning(day.date);
    const flight = T.flights.find(f => f.date === day.date);
    const kv = [];
    if (flight) {
      kv.push(["비행기", `<b>${esc(flight.flight)} ${esc(flight.from)} ${flight.dep} 출발</b><span class="s">${esc(flight.to)} ${flight.arr} 도착 (현지 시간). 출발 2시간 전 공항 도착</span>`]);
    }
    if (morning && (!night || morning.key !== night.key)) {
      kv.push(["체크아웃", `<b>${esc(morning.name)}</b><span class="s">${morning.checkOut}까지. 짐은 프런트에 맡길 수 있어요</span>`]);
    }
    if (night) {
      const isIn = night.stay.checkIn === day.date;
      kv.push([isIn ? "체크인" : "오늘 숙소", `<b>${esc(night.name)}</b><span class="s">${isIn ? `${night.checkIn}부터 체크인. ` : ""}<a href="tel:${night.phone.replace(/\s/g, "")}">${esc(night.phone)}</a></span>`]);
    }
    $("#view-today").innerHTML = `
      <div class="today-head">
        <h2>${state.dayIdx + 1}일차 ${dateLabel(day.date)} ${esc(day.title)}</h2>
        <p class="lead">${esc(day.summary)}</p>
      </div>
      ${kv.length ? `<div class="sec">${kv.map(([k, v]) => `<div class="kv"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("")}</div>` : ""}
      <div class="sec"><div class="sec-title">대략의 흐름<span class="aside">자유롭게 바꾸셔도 돼요</span></div>
        <ul class="timeline">${day.events.map(e => `<li><span class="t">${esc(e.time)}</span><span>${esc(e.text)}</span></li>`).join("")}</ul></div>
      ${day.tips && day.tips.length ? `<div class="sec"><div class="sec-title">알아두세요</div><ul class="bullets">${day.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}
      <div class="sec"><button class="wide-btn" id="goMap">오늘 갈 만한 곳 지도로 보기</button></div>
    `;
    $("#goMap").onclick = () => switchView("map");
  }

  /* ================================================================
   * 보여주기
   * ================================================================ */
  const chev = `<span class="chev">${icon("i-right")}</span>`;
  function rowBtn(attrs, ri, title, sub, tag = "") {
    return `<button class="row-btn" ${attrs}><span class="ri">${ri}</span><span class="rm"><span class="rt">${tag}${esc(title)}</span><span class="rs">${esc(sub)}</span></span>${chev}</button>`;
  }
  function renderShow() {
    const day = currentDay();
    const curHotel = hotelOfDay(day.date);
    const seen = new Set();
    const hotelBtns = T.STAYS.map(s => s.hotel).filter(k => !seen.has(k) && seen.add(k)).map(k => {
      const h = T.HOTELS[k];
      const now = curHotel && curHotel.key === k;
      return rowBtn(`data-hotel="${k}"`, "🏨", h.name, h.zh, now ? '<span class="now-tag">오늘</span>' : "");
    }).join("");
    const hubBtns = Object.entries(T.HUBS).map(([k, h]) => rowBtn(`data-hub="${k}"`, h.icon, h.name, h.zh)).join("");
    const taxi = [["請打咪錶", "미터기 켜 주세요", "🧾"], ["請在這裡停車", "여기서 세워 주세요", "🛑"], ["可以用信用卡嗎？", "카드 되나요?", "💳"]];
    $("#view-show").innerHTML = `
      <div class="today-head"><h2>크게 보여주기</h2><p class="lead">누르면 한자 주소가 화면 가득 나와요. 택시 기사님께 폰을 그대로 보여주세요.</p></div>
      <div class="sec"><div class="sec-title">숙소로 돌아가기</div>${hotelBtns}</div>
      <div class="sec"><div class="sec-title">공항·페리 터미널</div>${hubBtns}</div>
      <div class="sec"><div class="sec-title">택시에서</div>${taxi.map(([zh, ko, ri]) => rowBtn(`data-text="${zh}|${ko}"`, ri, ko, zh)).join("")}</div>
    `;
    $("#view-show").querySelectorAll("[data-hotel]").forEach(b => b.onclick = () => {
      const h = T.HOTELS[b.dataset.hotel];
      showBig({ zh: h.zh, addr: h.addrZh, en: `${h.en}, ${h.addrEn}  ☎ ${h.phone}`, ko: h.name });
    });
    $("#view-show").querySelectorAll("[data-hub]").forEach(b => b.onclick = () => {
      const h = T.HUBS[b.dataset.hub];
      showBig({ zh: h.zh, addr: h.addrZh, ko: h.name });
    });
    $("#view-show").querySelectorAll("[data-text]").forEach(b => b.onclick = () => {
      const [zh, ko] = b.dataset.text.split("|");
      showBig({ zh, ko, hint: "" });
    });
  }

  /* ================================================================
   * 도움말
   * ================================================================ */
  function renderHelp() {
    $("#view-help").innerHTML = `
      <div class="today-head"><h2>도움말</h2><p class="lead">회화, 비상 연락처, 돈과 교통 정보를 모았어요.</p></div>
      <div class="sec"><div class="sec-title">광둥어 한마디<span class="aside">누르면 크게 보여줘요</span></div>
        ${window.PHRASES.map((p, i) => rowBtn(`data-ph="${i}"`, "💬", p.ko, `${p.zh}  ${p.say}`)).join("")}
      </div>
      <div class="sec"><div class="sec-title">비상 연락처</div>
        ${T.CONTACTS.map(c => `<div class="row-btn"><span class="ri">☎️</span><span class="rm"><span class="rt">${esc(c.name)}</span><span class="rs">${esc(c.phone)}${c.note ? ", " + esc(c.note) : ""}</span></span><a class="act" href="tel:${esc(c.phone.replace(/[^\d+]/g, ""))}">전화</a></div>`).join("")}
      </div>
      ${window.HELP_SECTIONS.map(s => `<div class="sec"><div class="sec-title">${esc(s.title)}</div><ul class="bullets">${s.items.map(i => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("")}
      <div class="sec"><p class="small" style="margin:0 0 12px">정보 확인일 ${T.checkedAt}</p>
        <button class="row-btn" id="lockPhone"><span class="ri">🔒</span><span class="rm"><span class="rt">이 폰에서 잠그기</span><span class="rs">다음에 열 때 비밀번호를 다시 물어봐요</span></span></button></div>
    `;
    $("#lockPhone").onclick = () => { if (confirm("이 폰에서 잠글까요? 다시 열려면 비밀번호가 필요해요.")) window.lockThisPhone(); };
    $("#view-help").querySelectorAll("[data-ph]").forEach(b => b.onclick = () => {
      const p = window.PHRASES[Number(b.dataset.ph)];
      showBig({ zh: p.zh, ko: `${p.ko} (${p.say})`, hint: "" });
    });
  }

  /* ================================================================
   * 내 기록
   * ================================================================ */
  function renderMine() {
    const ids = new Set([...Object.keys(store.fav), ...Object.keys(store.visited), ...Object.keys(store.memo)]);
    const items = [...ids].map(id => PLACE_BY_ID[id]).filter(Boolean);
    const groups = [
      ["찜한 곳", items.filter(p => store.fav[p.id] && !store.visited[p.id])],
      ["다녀온 곳", items.filter(p => store.visited[p.id]).sort((a, b) => store.visited[a.id] - store.visited[b.id])],
      ["메모만 남긴 곳", items.filter(p => store.memo[p.id] && !store.fav[p.id] && !store.visited[p.id])],
    ];
    const head = `<div class="today-head"><h2>내 기록</h2><p class="lead">찜한 곳, 다녀온 곳, 메모를 모아 보여줘요.</p></div>`;
    $("#view-mine").innerHTML = head + (items.length ? groups.filter(g => g[1].length).map(([title, list]) => `
      <div class="sec"><div class="sec-title">${title}<span class="aside">${list.length}곳</span></div>
      ${list.map(p => {
        const when = store.visited[p.id] > 1 ? `, ${new Date(store.visited[p.id]).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })}` : "";
        return `<button class="row-btn" data-id="${p.id}"><span class="ri">${catIcon(p)}</span><span class="rm"><span class="rt">${esc(p.name)}</span><span class="rs">${esc(ZONES[p.zone].name)}${when}</span>${store.memo[p.id] ? `<span class="m-memo">${esc(store.memo[p.id])}</span>` : ""}</span>${chev}</button>`;
      }).join("")}
      </div>`).join("") : `<div class="empty">아직 기록이 없어요.<br>지도에서 장소를 누르고 찜하기, 다녀왔어요, 메모를 남겨보세요.</div>`);
    $("#view-mine").querySelectorAll("[data-id]").forEach(el => el.onclick = () => openPlace(el.dataset.id));
  }

  /* ================================================================
   * 화면 전환 / 전체 렌더
   * ================================================================ */
  function switchView(v) {
    state.view = v;
    document.querySelectorAll(".tabbar button").forEach(b => b.classList.toggle("active", b.dataset.view === v));
    document.querySelectorAll(".view").forEach(s => (s.hidden = s.id !== `view-${v}`));
    window.scrollTo(0, 0);
    render();
    if (v === "map" && map) setTimeout(() => map.invalidateSize(), 50);
  }

  function setDay(i) {
    state.dayIdx = Math.max(0, Math.min(T.DAYS.length - 1, i));
    state.zone = currentDay().zones[0];
    state.cat = "all";
    store.lastDay = state.dayIdx; save();
    window.scrollTo(0, 0);
    render();
  }

  function render() {
    const day = currentDay();
    if (!day.zones.includes(state.zone)) state.zone = day.zones[0];
    renderTopbar();
    if (state.view === "map") { renderBanners(day); renderZoneTabs(day); renderList(day); }
    if (state.view === "today") renderToday();
    if (state.view === "show") renderShow();
    if (state.view === "help") renderHelp();
    if (state.view === "mine") renderMine();
  }

  function renderDayPicker() {
    $("#dayPickerList").innerHTML = T.DAYS.map((d, i) => `<button class="day-option ${i === state.dayIdx ? "active" : ""}" data-i="${i}">
      <span class="do-n">${i + 1}일차</span><span><span class="do-title">${esc(d.title)}</span><span class="do-date">${dateLabel(d.date)}</span></span></button>`).join("");
    $("#dayPickerList").querySelectorAll("button").forEach(b => b.onclick = () => { closeOverlay("#dayPicker"); setDay(Number(b.dataset.i)); });
    openOverlay("#dayPicker");
  }

  /* ---------------- 시작 ---------------- */
  function init() {
    const today = nowParts().date;
    const idx = T.DAYS.findIndex(d => d.date === today);
    state.dayIdx = idx >= 0 ? idx : (Number.isInteger(store.lastDay) ? store.lastDay : 0);
    state.zone = currentDay().zones[0];

    $("#dayPrev").onclick = () => setDay(state.dayIdx - 1);
    $("#dayNext").onclick = () => setDay(state.dayIdx + 1);
    $("#dayTitle").onclick = renderDayPicker;
    document.querySelectorAll(".tabbar button").forEach(b => b.onclick = () => switchView(b.dataset.view));
    document.querySelectorAll("[data-close]").forEach(el => el.onclick = closeSheet);
    document.querySelectorAll("[data-close-day]").forEach(el => el.onclick = () => closeOverlay("#dayPicker"));
    document.querySelector("[data-close-big]").onclick = () => closeOverlay("#bigcard");
    $("#btnLocate").onclick = () => startLocation(true);
    $("#btnExpand").onclick = () => {
      state.expanded = !state.expanded;
      $("#mapWrap").classList.toggle("expanded", state.expanded);
      $("#btnExpand").innerHTML = icon(state.expanded ? "i-shrink" : "i-expand");
      $("#btnExpand").setAttribute("aria-label", state.expanded ? "지도 작게 보기" : "지도 크게 보기");
      setTimeout(() => map && map.invalidateSize(), 280);
    };
    // 갤럭시 '뒤로' 버튼으로 열린 창 닫기
    $("#speakBtn").onclick = onSpeakClick;
    window.addEventListener("popstate", () => {
      if (!$("#bigcard").hidden) { $("#bigcard").hidden = true; Speech.stop(); }
      else if (!$("#dayPicker").hidden) $("#dayPicker").hidden = true;
      else if (!$("#sheet").hidden) { $("#sheet").hidden = true; state.selected = null; refreshBehind(); }
    });

    initMap();
    render();
    startLocation(false);
    setInterval(() => { if (state.view === "map") renderBanners(currentDay()); }, 60000);

    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  init();
};
