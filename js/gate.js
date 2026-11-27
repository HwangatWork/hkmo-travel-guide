/* ================================================================
 * 잠금 화면: 일정·호텔·연락처(data/trip.enc.json)를 비밀번호로 풀어요.
 * - 한 번 맞히면 이 폰에 '열쇠'를 저장해서 다음부터는 바로 열려요.
 * - 원본은 저장소에 없고, 암호문만 공개되어 있어요.
 * ================================================================ */
(() => {
  "use strict";
  const KEY_STORE = "hkmo-trip-key-v1";
  const $ = s => document.querySelector(s);
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const subtle = window.crypto && window.crypto.subtle;

  async function fetchEnc() {
    const res = await fetch("data/trip.enc.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  async function keyFromPassword(enc, pw) {
    const base = await subtle.importKey("raw", new TextEncoder().encode(pw.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    return subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unb64(enc.salt), iterations: enc.iter },
      base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
  }

  async function open(enc, key) {
    const plain = await subtle.decrypt({ name: "AES-GCM", iv: unb64(enc.iv) }, key, unb64(enc.ct));
    // 우리가 쓴 파일이고 AES-GCM 으로 위변조가 검사된 내용만 실행돼요
    new Function(new TextDecoder().decode(plain))();
    if (!window.TRIP) throw new Error("데이터 형식 오류");
  }

  function start() {
    $("#lock").hidden = true;
    document.body.classList.remove("locked");
    window.startApp();
  }

  function showLock(enc, msg) {
    document.body.classList.add("locked");
    $("#lock").hidden = false;
    const input = $("#lockPw"), btn = $("#lockBtn"), err = $("#lockErr");
    err.textContent = msg || "";
    setTimeout(() => input.focus(), 100);
    const tryOpen = async () => {
      const pw = input.value;
      if (!pw) { err.textContent = "비밀번호를 입력해 주세요."; return; }
      btn.disabled = true; btn.textContent = "확인하는 중…"; err.textContent = "";
      try {
        const key = await keyFromPassword(enc, pw);
        await open(enc, key);
        localStorage.setItem(KEY_STORE, b64(await subtle.exportKey("raw", key)));
        start();
      } catch {
        err.textContent = "비밀번호가 맞지 않아요. 다시 입력해 주세요.";
        input.select();
      } finally {
        btn.disabled = false; btn.textContent = "열기";
      }
    };
    btn.onclick = tryOpen;
    input.onkeydown = e => { if (e.key === "Enter") tryOpen(); };
    $("#lockShow").onchange = e => { input.type = e.target.checked ? "text" : "password"; };
  }

  async function boot() {
    if (!subtle) { document.body.innerHTML = "<p style='padding:24px'>이 브라우저에서는 열 수 없어요. 크롬으로 열어 주세요.</p>"; return; }
    let enc;
    try { enc = await fetchEnc(); }
    catch {
      document.body.classList.add("locked");
      $("#lock").hidden = false;
      $("#lockErr").textContent = "처음 한 번은 인터넷 연결이 필요해요. 연결 후 다시 열어 주세요.";
      $("#lockBtn").disabled = true;
      return;
    }
    const saved = localStorage.getItem(KEY_STORE);
    if (saved) {
      try {
        const key = await subtle.importKey("raw", unb64(saved), "AES-GCM", false, ["decrypt"]);
        await open(enc, key);
        return start();
      } catch {
        localStorage.removeItem(KEY_STORE);
        return showLock(enc, "비밀번호가 바뀌었어요. 새 비밀번호를 입력해 주세요.");
      }
    }
    showLock(enc);
  }

  // 도움말 탭의 '이 폰에서 잠그기'
  window.lockThisPhone = () => { localStorage.removeItem(KEY_STORE); location.reload(); };

  boot();
})();
