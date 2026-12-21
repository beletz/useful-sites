import { firebaseConfig } from "./firebase-config.js";
import { initMemo, setMemos, setMemoError, clearMemos, hasMemo, openMemo } from "./memo.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
const DEMO = String(firebaseConfig.apiKey || "").startsWith("여기에");

const $ = (id) => document.getElementById(id);
let sites = [];
let currentCat = "전체";
let loggedIn = false;
let store; // { add, remove, login, logout, watchMemos, setMemo, delMemo }
let stopMemos = null; // 메모 목록 듣기를 멈추는 함수
const seen = new Set(); // 이미 보여 준 카드는 다시 움직이지 않게

/* ---------- 주소 다듬기 ---------- */
function normalizeUrl(raw) {
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return u.href;
  } catch { return null; }
}
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
const favicon = (url) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostOf(url))}&sz=64`;

/* ---------- 화면 그리기 ---------- */
const COLORS = ["#ff6b6b", "#ffa94d", "#ffd43b", "#69db7c", "#4dabf7", "#f783ac", "#38d9a9", "#ff922b"];
function colorFor(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

function render() {
  const q = $("search").value.trim().toLowerCase();
  const cats = ["전체", ...new Set(sites.map((s) => s.category).filter(Boolean))];
  if (!cats.includes(currentCat)) currentCat = "전체";

  $("cats").replaceChildren(...cats.map((c) => {
    const b = document.createElement("button");
    b.className = "chip" + (c === currentCat ? " on" : "");
    b.textContent = c;
    if (c !== "전체") b.style.setProperty("--c", colorFor(c));
    b.onclick = () => { currentCat = c; render(); };
    return b;
  }));
  $("catList").replaceChildren(...cats.slice(1).map((c) => Object.assign(document.createElement("option"), { value: c })));

  const list = sites.filter((s) =>
    (currentCat === "전체" || s.category === currentCat) &&
    (!q || s.title.toLowerCase().includes(q) || s.url.toLowerCase().includes(q)));

  $("grid").replaceChildren(...list.map((s, i) => {
    const a = document.createElement("a");
    a.className = "card";
    a.href = s.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.style.setProperty("--c", colorFor(s.category || s.title));
    if (!seen.has(s.id)) { a.classList.add("anim"); a.style.animationDelay = Math.min(i * 30, 300) + "ms"; seen.add(s.id); }

    const img = document.createElement("img");
    img.src = favicon(s.url);
    img.alt = "";
    img.loading = "lazy";
    img.onerror = () => { img.replaceWith(Object.assign(document.createElement("span"), { className: "letter", textContent: s.title[0] || "?" })); };

    const t = Object.assign(document.createElement("div"), { className: "title", textContent: s.title });
    const h = Object.assign(document.createElement("div"), { className: "host", textContent: hostOf(s.url) });
    a.append(img, t, h);
    if (s.category) a.append(Object.assign(document.createElement("span"), { className: "tag", textContent: s.category }));

    if (loggedIn) {
      const has = hasMemo(s.id);
      const memo = Object.assign(document.createElement("button"), {
        className: "memo" + (has ? " has" : ""),
        title: has ? "메모 보기" : "메모 쓰기",
        textContent: has ? "🔒" : "📝",
      });
      memo.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openMemo(s); };
      a.append(memo);

      const del = Object.assign(document.createElement("button"), { className: "del", title: "지우기", textContent: "✕" });
      del.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!confirm(`'${s.title}'을(를) 지울까요?`)) return;
        try {
          if (hasMemo(s.id)) await store.delMemo(s.id);
          await store.remove(s.id);
          toast("지웠어요");
        } catch (err) { failToast(err); }
      };
      a.append(del);
    }
    return a;
  }));

  $("empty").hidden = list.length > 0;
  $("empty").textContent = sites.length ? "찾는 사이트가 없어요." : "아직 사이트가 없어요.";
}

function setLoggedIn(user) {
  loggedIn = !!user;
  $("loginBtn").hidden = loggedIn;
  $("logoutBtn").hidden = !loggedIn;
  $("openAdd").hidden = !loggedIn;
  $("who").textContent = user ? (user.displayName || user.email || "관리자") + " 님" : "";
  if (stopMemos) { stopMemos(); stopMemos = null; }
  clearMemos();
  if (user) startMemos();
  render();
}

function startMemos() {
  if (stopMemos) stopMemos();
  stopMemos = store.watchMemos(setMemos, setMemoError);
}

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}
const failToast = (err) => {
  console.error(err);
  toast(err && err.code === "permission-denied" ? "관리자만 바꿀 수 있어요" : "문제가 생겼어요. 다시 해 주세요");
};

/* ---------- 저장소: 연습 모드 ---------- */
function demoStore() {
  const KEY = "useful-sites-demo";
  const load = () => JSON.parse(localStorage.getItem(KEY) || "[]");
  const save = (arr) => { localStorage.setItem(KEY, JSON.stringify(arr)); sites = arr; render(); };
  sites = load();
  if (!sites.length) {
    sites = [
      { id: "1", url: "https://www.naver.com/", title: "네이버", category: "검색", createdAt: 3 },
      { id: "2", url: "https://www.youtube.com/", title: "유튜브", category: "영상", createdAt: 2 },
      { id: "3", url: "https://github.com/", title: "GitHub", category: "도구", createdAt: 1 },
    ];
  }
  $("demoNote").hidden = false;
  render();
  const MKEY = "useful-sites-demo-memos";
  let memoCb = null;
  const memoMap = () => JSON.parse(localStorage.getItem(MKEY) || "{}");
  const memoSave = (m) => { localStorage.setItem(MKEY, JSON.stringify(m)); if (memoCb) memoCb(m); };
  return {
    watchMemos: (cb, _onErr) => { memoCb = cb; cb(memoMap()); return () => { memoCb = null; }; },
    setMemo: async (id, box) => memoSave({ ...memoMap(), [id]: box }),
    delMemo: async (id) => { const m = memoMap(); delete m[id]; memoSave(m); },
    add: async (d) => save([{ ...d, id: String(Date.now()), createdAt: Date.now() }, ...sites]),
    remove: async (id) => save(sites.filter((s) => s.id !== id)),
    login: async () => setLoggedIn({ displayName: "연습 관리자" }),
    logout: async () => setLoggedIn(null),
  };
}

/* ---------- 저장소: Firebase ---------- */
async function firebaseStore() {
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(SDK + "firebase-app.js"),
    import(SDK + "firebase-firestore.js"),
    import(SDK + "firebase-auth.js"),
  ]);
  const app = initializeApp(firebaseConfig);
  const db = fs.getFirestore(app);
  const auth = au.getAuth(app);
  const col = fs.collection(db, "sites");

  fs.onSnapshot(fs.query(col, fs.orderBy("createdAt", "desc")), (snap) => {
    sites = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => { console.error(err); toast("사이트 목록을 못 불러왔어요"); });

  const memoCol = fs.collection(db, "memos");
  // 로그인 화면에서 돌아왔을 때 결과 받기
  au.getRedirectResult(auth).catch((e) => { console.error(e); toast("로그인하지 못했어요. 다시 해 주세요"); });
  return {
    // store가 정해진 뒤에 로그인 상태를 듣기 시작해요
    start: () => au.onAuthStateChanged(auth, setLoggedIn),
    // 메모는 관리자만 읽을 수 있어요(보안 규칙)
    watchMemos: (cb, onErr) => fs.onSnapshot(memoCol, (snap) => {
      const m = {};
      snap.docs.forEach((d) => { m[d.id] = d.data(); });
      cb(m);
    }, (err) => { console.error("메모 불러오기 실패:", err); onErr(err); }),
    setMemo: (id, box) => fs.setDoc(fs.doc(db, "memos", id), { ...box, updatedAt: fs.serverTimestamp() }),
    delMemo: (id) => fs.deleteDoc(fs.doc(db, "memos", id)),
    add: (d) => fs.addDoc(col, { ...d, createdAt: fs.serverTimestamp() }),
    remove: (id) => fs.deleteDoc(fs.doc(db, "sites", id)),
    login: async () => {
      const provider = new au.GoogleAuthProvider();
      try {
        await au.signInWithPopup(auth, provider);
      } catch (e) {
        // 팝업을 쓸 수 없는 곳이면 로그인 화면으로 넘어갔다가 돌아와요
        if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
          await au.signInWithRedirect(auth, provider);
        } else throw e;
      }
    },
    logout: () => au.signOut(auth),
  };
}

/* ---------- 버튼 연결 ---------- */
$("search").addEventListener("input", render);
$("loginBtn").onclick = () => store.login().catch((e) => { if (e.code !== "auth/popup-closed-by-user") failToast(e); });
$("logoutBtn").onclick = () => store.logout();

const dlg = $("addDialog");
$("openAdd").onclick = () => { $("addForm").reset(); $("formMsg").textContent = ""; dlg.showModal(); $("fUrl").focus(); };
$("cancelAdd").onclick = () => dlg.close();

$("addForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = normalizeUrl($("fUrl").value);
  if (!url) { $("formMsg").textContent = "주소를 다시 확인해 주세요. (예: naver.com)"; return; }
  if (sites.some((s) => s.url === url)) { $("formMsg").textContent = "이미 들어 있는 사이트예요."; return; }
  const title = $("fTitle").value.trim() || hostOf(url);
  const category = $("fCat").value.trim();
  const btn = e.submitter;
  if (btn) btn.disabled = true;
  try {
    await store.add({ url, title, category });
    dlg.close();
    toast(`'${title}' 추가했어요`);
  } catch (err) { failToast(err); }
  finally { if (btn) btn.disabled = false; }
});

initMemo({
  setMemo: (id, box) => store.setMemo(id, box),
  delMemo: (id) => store.delMemo(id),
  toast,
  onChange: render,
  retry: () => { if (loggedIn) startMemos(); },
});

store = DEMO ? demoStore() : await firebaseStore().catch((e) => { console.error(e); toast("Firebase에 연결하지 못했어요"); return demoStore(); });
if (store.start) store.start();
