/* ================================================================
 * 온라인 사진 (인터넷이 될 때만)
 * ----------------------------------------------------------------
 * - 장소에 wiki: "영문 위키백과 제목" 이 있으면 위키미디어 공용의
 *   사진을 불러와요. API 키가 필요 없고 무료예요.
 * - 한 번 본 사진은 서비스워커가 저장해서 오프라인에서도 보여요.
 * - 인터넷이 없으면 조용히 건너뛰고 기본 아이콘을 보여줘요.
 * ================================================================ */
window.Photos = (() => {
  "use strict";
  const API = "https://en.wikipedia.org/w/api.php";
  const KEY = "hkmo-wiki-thumbs-v1";
  const MAX_AGE = 1000 * 60 * 60 * 24 * 7;   // 썸네일 주소는 7일 동안 기억

  let thumbs = {};
  try { thumbs = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { thumbs = {}; }
  const pending = new Set();
  const galleries = new Map();

  const online = () => navigator.onLine !== false;
  const saveThumbs = () => { try { localStorage.setItem(KEY, JSON.stringify(thumbs)); } catch {} };

  async function api(params) {
    const qs = new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...params });
    const res = await fetch(`${API}?${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  // 제목 → 정규화·넘겨주기(redirect) 결과를 원래 제목에 다시 연결
  function resolve(q, titles) {
    const norm = Object.fromEntries((q.normalized || []).map(n => [n.from, n.to]));
    const redir = Object.fromEntries((q.redirects || []).map(n => [n.from, n.to]));
    const pages = Object.fromEntries((q.pages || []).map(p => [p.title, p]));
    return titles.map(t => { let c = norm[t] || t; c = redir[c] || c; return [t, pages[c]]; });
  }

  /** 목록용 작은 사진. 이미 알면 URL, 모르면 null (불러온 뒤 onReady 호출) */
  function thumb(title) {
    const t = thumbs[title];
    return t && Date.now() - t.at < MAX_AGE ? t.url : null;
  }

  async function loadThumbs(titles, onReady) {
    if (!online()) return;
    const need = [...new Set(titles)].filter(t => t && !thumb(t) && !pending.has(t) && !(thumbs[t] && thumbs[t].url === "" && Date.now() - thumbs[t].at < MAX_AGE));
    if (!need.length) return;
    need.forEach(t => pending.add(t));
    try {
      for (let i = 0; i < need.length; i += 40) {
        const chunk = need.slice(i, i + 40);
        const js = await api({ action: "query", redirects: "1", prop: "pageimages", piprop: "thumbnail", pithumbsize: "300", titles: chunk.join("|") });
        for (const [t, p] of resolve(js.query || {}, chunk)) {
          thumbs[t] = { url: (p && p.thumbnail && p.thumbnail.source) || "", at: Date.now() };
        }
      }
      saveThumbs();
      onReady && onReady();
    } catch { /* 인터넷이 약하면 다음에 다시 시도 */ }
    finally { need.forEach(t => pending.delete(t)); }
  }

  const SKIP = /(\.svg$|map|logo|icon|flag|locator|seal|emblem|coat_of_arms|diagram|plan\b)/i;
  const strip = html => { const d = document.createElement("div"); d.innerHTML = html || ""; return (d.textContent || "").replace(/\s+/g, " ").trim(); };

  /** 상세 화면용 사진 여러 장: [{src, full, credit, page}] */
  async function gallery(title) {
    if (galleries.has(title)) return galleries.get(title);
    const js = await api({
      action: "query", redirects: "1", generator: "images", gimlimit: "40", titles: title,
      prop: "imageinfo", iiprop: "url|mime|extmetadata", iiurlwidth: "900",
      iiextmetadatafilter: "Artist|LicenseShortName",
    });
    const lead = await api({ action: "query", redirects: "1", prop: "pageimages", piprop: "name", titles: title })
      .then(r => (r.query && r.query.pages && r.query.pages[0] && r.query.pages[0].pageimage) || "").catch(() => "");
    if (!js.query) throw new Error("no data");   // 오프라인 + 저장본 없음
    const list = ((js.query && js.query.pages) || [])
      .filter(p => p.imageinfo && p.imageinfo[0] && /image\/(jpeg|png|webp)/.test(p.imageinfo[0].mime) && !SKIP.test(p.title))
      .map(p => {
        const ii = p.imageinfo[0], md = ii.extmetadata || {};
        return {
          name: p.title.replace(/^File:/, "").replace(/ /g, "_"),
          src: ii.thumburl || ii.url, page: ii.descriptionurl,
          credit: [strip(md.Artist && md.Artist.value), md.LicenseShortName && md.LicenseShortName.value].filter(Boolean).join(", "),
        };
      });
    // 대표 사진을 맨 앞으로
    list.sort((a, b) => (b.name === lead) - (a.name === lead));
    const out = list.slice(0, 10);
    galleries.set(title, out);
    return out;
  }

  return { online, thumb, loadThumbs, gallery };
})();
