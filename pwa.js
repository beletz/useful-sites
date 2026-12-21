// 앱 설치 버튼과 오프라인 파일 등록
const $ = (id) => document.getElementById(id);
const btn = $("installBtn");

const installed = () =>
  matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("서비스 워커 등록 실패", e));
}

let promptEvent = null;

// 크롬·엣지·안드로이드: 설치할 수 있을 때 버튼을 보여 줘요
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  promptEvent = e;
  if (!installed()) btn.hidden = false;
});
addEventListener("appinstalled", () => { btn.hidden = true; promptEvent = null; });

// 아이폰·아이패드: 자동 설치가 없어서 방법을 알려 줘요
if (isIOS && !installed()) btn.hidden = false;

btn.onclick = async () => {
  if (promptEvent) {
    promptEvent.prompt();
    await promptEvent.userChoice;
    promptEvent = null;
    btn.hidden = true;
  } else {
    $("iosDialog").showModal();
  }
};
$("iosClose").onclick = () => $("iosDialog").close();
