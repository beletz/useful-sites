// 사이트별 메모(아이디·비밀번호·메모)
// 내용은 '잠금 비밀번호'로 이 브라우저 안에서 암호로 바꾼 뒤 저장해요.
// 저장된 곳(Firebase)에는 알아볼 수 없는 글자만 남고, 잠금 비밀번호는 어디에도 저장되지 않아요.

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const $ = (id) => document.getElementById(id);

const KEY_DOC = "_key";        // 잠금 비밀번호 확인용 문서 이름
const AUTO_LOCK_MS = 10 * 60 * 1000; // 10분 동안 안 쓰면 다시 잠금

let memos = {};      // { 사이트id: {iv, data}, _key: {salt, iv, data} }
let ready = false;   // 메모 목록을 다 받아왔는지
let loadError = null; // 메모 목록을 못 받아온 까닭
let waiters = [];    // 목록이 오기를 기다리는 곳
let key = null;      // 잠금을 푼 동안만 기억(새로고침하면 사라짐)
let lockTimer;
let api;             // { setMemo, delMemo, toast, onChange }

async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(k, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), data: b64(ct) };
}
async function unseal(k, box) {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, k, unb64(box.data));
  return JSON.parse(dec.decode(pt));
}

function touch() {
  clearTimeout(lockTimer);
  lockTimer = setTimeout(lock, AUTO_LOCK_MS);
}
export function lock() {
  key = null;
  clearTimeout(lockTimer);
  if ($("memoDialog").open) $("memoDialog").close();
}

export function initMemo(options) { api = options; }
export function setMemos(map) { memos = map; ready = true; loadError = null; wake(); api.onChange(); }
export function setMemoError(err) { loadError = err; wake(); }
export function clearMemos() { memos = {}; ready = false; loadError = null; lock(); }
function wake() { waiters.forEach((f) => f()); waiters = []; }

// 메모 목록이 올 때까지 기다리기(최대 8초)
function waitReady() {
  if (ready || loadError) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 8000);
    waiters.push(() => { clearTimeout(t); resolve(); });
  });
}

function explainError(err) {
  if (err && err.code === "permission-denied") {
    return "Firebase 규칙이 메모를 막고 있어요. 규칙에 memos 부분이 있는지, 이메일이 로그인한 구글 이메일과 똑같은지 확인하고 다시 게시해 주세요.";
  }
  return "메모를 불러오지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.";
}
export const hasMemo = (id) => !!memos[id];

/* ---------- 잠금 풀기 ---------- */
function askUnlock() {
  const isNew = !memos[KEY_DOC];
  const dlg = $("lockDialog");
  $("lockTitle").textContent = isNew ? "잠금 비밀번호 만들기" : "메모 잠금 풀기";
  $("lockHelp").textContent = isNew
    ? "메모를 지켜 줄 비밀번호예요. 잊으면 메모를 다시 열 수 없으니 꼭 기억해 두세요. (4글자 이상)"
    : "메모 잠금 비밀번호를 넣어 주세요.";
  $("lockPass2Wrap").hidden = !isNew;
  $("lockForm").reset();
  $("lockMsg").textContent = "";
  dlg.showModal();
  $("lockPass").focus();

  return new Promise((resolve) => {
    const finish = (ok) => { $("lockForm").onsubmit = null; dlg.onclose = null; resolve(ok); };
    dlg.onclose = () => finish(!!key);
    $("lockForm").onsubmit = async (e) => {
      e.preventDefault();
      const pass = $("lockPass").value;
      const btn = e.submitter;
      if (btn) btn.disabled = true;
      try {
        if (isNew) {
          if (pass.length < 4) { $("lockMsg").textContent = "4글자 이상으로 해 주세요."; return; }
          if (pass !== $("lockPass2").value) { $("lockMsg").textContent = "두 비밀번호가 달라요."; return; }
          const salt = crypto.getRandomValues(new Uint8Array(16));
          const k = await deriveKey(pass, salt);
          await api.setMemo(KEY_DOC, { salt: b64(salt), ...(await seal(k, { check: "ok" })) });
          key = k;
        } else {
          const kd = memos[KEY_DOC];
          const k = await deriveKey(pass, unb64(kd.salt));
          try { await unseal(k, kd); } catch { $("lockMsg").textContent = "비밀번호가 틀렸어요."; return; }
          key = k;
        }
        touch();
        dlg.close();
      } catch (err) {
        console.error(err);
        $("lockMsg").textContent = "저장하지 못했어요. 다시 해 주세요.";
      } finally { if (btn) btn.disabled = false; }
    };
  });
}

/* ---------- 메모 열기 ---------- */
export async function openMemo(site) {
  if (loadError) { loadError = null; api.retry(); } // 규칙을 고쳤을 수도 있으니 다시 받아 보기
  if (!ready) {
    api.toast("메모를 불러오는 중이에요…");
    await waitReady();
  }
  if (!ready) { alert(explainError(loadError)); return; }
  if (!key && !(await askUnlock())) return;
  touch();

  let data = { id: "", pw: "", note: "" };
  if (memos[site.id]) {
    try { data = await unseal(key, memos[site.id]); }
    catch { api.toast("이 메모를 열 수 없어요"); return; }
  }

  const dlg = $("memoDialog");
  $("memoTitle").textContent = site.title + " 메모";
  $("mId").value = data.id || "";
  $("mPw").value = data.pw || "";
  $("mPw").type = "password";
  $("mNote").value = data.note || "";
  $("memoMsg").textContent = "";
  $("memoDelete").hidden = !memos[site.id];
  dlg.showModal();

  $("memoForm").onsubmit = async (e) => {
    e.preventDefault();
    touch();
    const v = { id: $("mId").value.trim(), pw: $("mPw").value, note: $("mNote").value.trim() };
    const btn = e.submitter;
    if (btn) btn.disabled = true;
    try {
      if (!v.id && !v.pw && !v.note) {
        if (memos[site.id]) await api.delMemo(site.id);
      } else {
        await api.setMemo(site.id, await seal(key, v));
      }
      dlg.close();
      api.toast("메모를 저장했어요");
    } catch (err) {
      console.error(err);
      $("memoMsg").textContent = "저장하지 못했어요. 다시 해 주세요.";
    } finally { if (btn) btn.disabled = false; }
  };

  $("memoDelete").onclick = async () => {
    if (!confirm("이 메모를 지울까요?")) return;
    try { await api.delMemo(site.id); dlg.close(); api.toast("메모를 지웠어요"); }
    catch (err) { console.error(err); $("memoMsg").textContent = "지우지 못했어요."; }
  };
}

/* ---------- 메모 창 버튼 ---------- */
$("memoCancel").onclick = () => $("memoDialog").close();
$("lockCancel").onclick = () => $("lockDialog").close();
$("memoLock").onclick = () => { lock(); api.toast("메모를 잠갔어요"); };
$("mPwShow").onclick = () => { const p = $("mPw"); p.type = p.type === "password" ? "text" : "password"; touch(); };
for (const [btnId, inputId] of [["mIdCopy", "mId"], ["mPwCopy", "mPw"]]) {
  $(btnId).onclick = async () => {
    touch();
    const text = $(inputId).value;
    if (!text) return;
    try { await navigator.clipboard.writeText(text); api.toast("복사했어요"); }
    catch { api.toast("복사하지 못했어요"); }
  };
}
