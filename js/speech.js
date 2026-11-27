/* ================================================================
 * 중국어(광둥어) 소리 내기 — 폰에 내장된 음성(TTS)을 써요.
 * 홍콩·마카오는 광둥어를 쓰니까 광둥어(zh-HK) 음성을 먼저 찾고,
 * 없으면 표준중국어(zh-TW → zh-CN) 음성으로 읽어요.
 * ================================================================ */
window.Speech = (() => {
  "use strict";
  const synth = window.speechSynthesis;
  const PREF = [/^(yue|zh[-_]HK)/i, /^zh[-_](TW|Hant)/i, /^zh[-_]?(CN|Hans)?/i];
  let voices = [];

  function load() { voices = synth ? synth.getVoices() : []; }
  if (synth) { load(); synth.onvoiceschanged = load; }

  function pickVoice() {
    for (const re of PREF) {
      const v = voices.find(v => re.test(v.lang));
      if (v) return v;
    }
    return null;
  }

  /** 읽기 시작. 끝나면 onEnd(ok) 호출 */
  function speak(text, onEnd) {
    if (!synth || !text) { onEnd && onEnd(false, "unsupported"); return; }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = "zh-HK"; }   // 음성 목록이 늦게 오는 폰 대비
    u.rate = 0.85;   // 조금 천천히, 또박또박
    u.onend = () => onEnd && onEnd(true);
    u.onerror = e => onEnd && onEnd(false, e.error);
    synth.speak(u);
  }

  function stop() { if (synth) synth.cancel(); }
  const speaking = () => !!(synth && synth.speaking);
  const voiceName = () => { const v = pickVoice(); return v ? `${v.name} (${v.lang})` : ""; };

  return { speak, stop, speaking, voiceName, supported: !!synth };
})();
