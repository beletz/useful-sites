// 앱이 인터넷이 잠깐 끊겨도 열리게 해 주는 파일
// 늘 인터넷에서 새 파일을 먼저 받고, 안 될 때만 저장해 둔 파일을 써요.
// (그래서 GitHub에 고쳐 올리면 앱도 바로 새 내용이 돼요)
const CACHE = "useful-sites-v2";
const FILES = [
  "./", "./index.html", "./style.css", "./app.js", "./memo.js", "./files.js", "./pwa.js",
  "./firebase-config.js", "./manifest.json",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png", "./icons/favicon-32.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  // 이 사이트 파일만 다뤄요. Firebase·구글 로그인·아이콘 같은 다른 곳 요청은 건드리지 않아요.
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then((hit) => hit || (req.mode === "navigate" ? caches.match("./index.html") : undefined))
        .then((hit) => hit || Response.error())));
});
