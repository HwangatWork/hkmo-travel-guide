#!/usr/bin/env node
/* ================================================================
 * 일정·호텔·연락처 파일 암호화 도구
 * ----------------------------------------------------------------
 *  암호화:  node tools/encrypt-trip.mjs
 *           private/trip.js  →  data/trip.enc.json
 *  복호화:  node tools/encrypt-trip.mjs --decrypt
 *           data/trip.enc.json  →  private/trip.js  (원본을 잃어버렸을 때)
 *
 *  비밀번호는 화면에 표시되지 않고, 어디에도 저장되지 않아요.
 *  방식: PBKDF2-SHA256 (60만 회) 로 키를 만들고 AES-256-GCM 으로 암호화.
 *  앱(js/gate.js)이 같은 방식으로 풀어요.
 * ================================================================ */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "private", "trip.js");
const OUT = path.join(ROOT, "data", "trip.enc.json");
const ITER = 600000;
const { subtle } = globalThis.crypto;
const b64 = buf => Buffer.from(buf).toString("base64");
const unb64 = s => new Uint8Array(Buffer.from(s, "base64"));

// 화면에 글자를 보여주지 않고 비밀번호 받기
function askHidden(question) {
  return new Promise(resolve => {
    const stdin = process.stdin;
    if (!stdin.isTTY) { // 테스트용: 파이프로 받기
      let data = ""; stdin.setEncoding("utf8");
      stdin.on("data", d => (data += d)); stdin.on("end", () => resolve(data.replace(/^﻿/, "").split(/\r?\n/)[0]));
      return;
    }
    process.stdout.write(question);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding("utf8");
    let pw = "";
    const onData = ch => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") { stdin.setRawMode(false); stdin.pause(); stdin.off("data", onData); process.stdout.write("\n"); return resolve(pw); }
        if (c === "\u0003") { process.stdout.write("\n"); process.exit(1); }
        if (c === "\u007f" || c === "\b") { if (pw) { pw = pw.slice(0, -1); process.stdout.write("\b \b"); } continue; }
        pw += c; process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

async function deriveKey(password, salt) {
  const base = await subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function encrypt() {
  if (!fs.existsSync(SRC)) { console.error(`원본이 없어요: ${SRC}`); process.exit(1); }
  const pw = await askHidden("새 비밀번호: ");
  if (!pw) { console.error("비밀번호를 입력해 주세요."); process.exit(1); }
  if (pw.length < 8) console.warn("⚠️ 짧은 비밀번호예요. 암호문이 공개되어 있어서 마음먹은 사람은 풀 수 있어요. (가벼운 잠금 용도)");
  if (process.stdin.isTTY) {
    const pw2 = await askHidden("한 번 더 입력: ");
    if (pw !== pw2) { console.error("두 비밀번호가 달라요. 다시 실행해 주세요."); process.exit(1); }
  }
  // 같은 비밀번호로 다시 암호화할 때 부모님이 비밀번호를 또 입력하지 않도록 salt 는 유지해요.
  // (IV 는 매번 새로 만들어요.) 비밀번호를 바꾸면 폰에서 한 번 다시 입력하게 돼요.
  let salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  if (fs.existsSync(OUT) && !process.argv.includes("--new-salt")) {
    try { salt = unb64(JSON.parse(fs.readFileSync(OUT, "utf8")).salt); } catch {}
  }
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pw, salt);
  const plain = new TextEncoder().encode(fs.readFileSync(SRC, "utf8"));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  fs.writeFileSync(OUT, JSON.stringify({ v: 1, kdf: "PBKDF2-SHA256", iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) }) + "\n");
  console.log(`✓ 암호화 완료 → ${path.relative(ROOT, OUT)}`);
  console.log("  부모님 폰에서 이 비밀번호를 한 번 입력하면 돼요. 잊어버리지 않게 따로 적어 두세요.");
}

async function decrypt() {
  const enc = JSON.parse(fs.readFileSync(OUT, "utf8"));
  const pw = await askHidden("비밀번호: ");
  const key = await deriveKey(pw, unb64(enc.salt));
  try {
    const plain = await subtle.decrypt({ name: "AES-GCM", iv: unb64(enc.iv) }, key, unb64(enc.ct));
    fs.mkdirSync(path.dirname(SRC), { recursive: true });
    if (fs.existsSync(SRC)) fs.copyFileSync(SRC, SRC + ".bak");
    fs.writeFileSync(SRC, new TextDecoder().decode(plain));
    console.log(`✓ 복호화 완료 → ${path.relative(ROOT, SRC)}`);
  } catch {
    console.error("비밀번호가 맞지 않아요."); process.exit(1);
  }
}

(process.argv.includes("--decrypt") ? decrypt() : encrypt()).catch(e => { console.error(e.message); process.exit(1); });
