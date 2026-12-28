// 파일 올리기·내려받기
// Firestore는 문서 하나에 1MB까지만 담을 수 있어서, 파일을 조각내어 저장하고 받을 때 다시 합쳐요.
// (Firebase Storage는 카드 등록이 필요해서 쓰지 않아요)

const PART = 900 * 1024;               // 조각 하나 크기
const MAX_MB = 20;                     // 파일 하나 최대 크기
const $ = (id) => document.getElementById(id);

let api;               // { store(), toast }
let uploading = null;  // 올리는 중이면 { cancel }
const downloading = new Set();

export function initFiles(options) { api = options; }

export function sizeText(n) {
  if (n < 1024) return n + "B";
  if (n < 1024 * 1024) return Math.round(n / 1024) + "KB";
  return (n / 1024 / 1024).toFixed(1) + "MB";
}
export function extOf(name) {
  const m = /\.([^.]{1,5})$/.exec(name);
  return m ? m[1].toUpperCase() : "파일";
}

/* ---------- 저장·받기·지우기 ---------- */
async function upload(file, info, signal, onProgress) {
  const store = api.store();
  const id = store.newFileId();
  const parts = Math.ceil(file.size / PART);
  // 취소를 누르면 인터넷이 끊겨 멈춰 있어도 바로 빠져나와요
  const orCancel = async (work) => {
    await Promise.race([signal, null]);
    return Promise.race([signal, work()]);
  };
  let tried = 0;
  try {
    for (let n = 0; n < parts; n++) {
      const bytes = new Uint8Array(await file.slice(n * PART, (n + 1) * PART).arrayBuffer());
      tried = n + 1;
      await orCancel(() => store.putPart(id, n, bytes));
      onProgress((n + 1) / parts);
    }
    // 조각을 다 올린 뒤에 목록에 넣어요(반만 올라간 파일이 보이지 않게)
    await orCancel(() => store.putFile(id, { ...info, name: file.name, size: file.size, parts }));
  } catch (err) {
    // 올리다 만 것 치우기
    store.delFile(id).catch(() => {});
    for (let n = 0; n < tried; n++) store.delPart(id, n).catch(() => {});
    throw err;
  }
}

export async function downloadFile(f) {
  if (downloading.has(f.id)) return;
  downloading.add(f.id);
  try {
    const store = api.store();
    const parts = [];
    for (let n = 0; n < f.parts; n++) {
      api.toast(`내려받는 중… ${Math.round((n / f.parts) * 100)}%`);
      parts.push(await store.getPart(f.id, n));
    }
    const blob = new Blob(parts, { type: "application/octet-stream" });
    if (blob.size !== f.size) throw new Error("파일 크기가 달라요");
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: f.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    api.toast(`'${f.title}' 내려받았어요`);
  } catch (err) {
    console.error(err);
    api.toast("내려받지 못했어요. 다시 해 주세요");
  } finally { downloading.delete(f.id); }
}

export async function removeFile(f) {
  const store = api.store();
  // 조각을 먼저 지워요. 중간에 끊겨도 카드가 남아 있어서 다시 지울 수 있어요
  for (let n = 0; n < f.parts; n++) await store.delPart(f.id, n);
  await store.delFile(f.id);
}

/* ---------- 올리기 창 ---------- */
const dlg = $("fileDialog");

function setBusy(on) {
  for (const id of ["upFile", "upTitle", "upCat", "upSubmit"]) $(id).disabled = on;
  $("upBar").hidden = !on;
  $("upBar").value = 0;
  $("upCancel").textContent = on ? "올리기 그만두기" : "취소";
}

$("openFile").onclick = () => { $("fileForm").reset(); $("upMsg").textContent = ""; setBusy(false); dlg.showModal(); };
$("upCancel").onclick = () => { if (uploading) uploading.cancel(); else dlg.close(); };
dlg.addEventListener("cancel", (e) => { if (uploading) e.preventDefault(); }); // 올리는 중엔 Esc로 닫히지 않게
dlg.addEventListener("close", () => { if (uploading) uploading.cancel(); });
addEventListener("beforeunload", (e) => { if (uploading) e.preventDefault(); });

$("fileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (uploading) return;
  const msg = $("upMsg");
  const file = $("upFile").files[0];
  if (!file) { msg.textContent = "파일을 골라 주세요."; return; }
  if (!file.size) { msg.textContent = "빈 파일은 올릴 수 없어요."; return; }
  if (file.size > MAX_MB * 1024 * 1024) {
    msg.textContent = `${MAX_MB}MB까지 올릴 수 있어요. 이 파일은 ${sizeText(file.size)}예요.`;
    return;
  }
  const title = ($("upTitle").value.trim() || file.name.replace(/\.[^.]+$/, "")).slice(0, 60);
  const category = $("upCat").value.trim();

  msg.textContent = "";
  setBusy(true);
  const signal = new Promise((_, reject) => {
    uploading = { cancel: () => reject(Object.assign(new Error("취소"), { code: "cancelled-by-user" })) };
  });
  signal.catch(() => {});
  try {
    await upload(file, { title, category }, signal, (r) => { $("upBar").value = r; });
    uploading = null;
    dlg.close();
    api.toast(`'${title}' 올렸어요`);
  } catch (err) {
    if (err.code === "cancelled-by-user") msg.textContent = "올리기를 그만뒀어요.";
    else {
      console.error(err);
      msg.textContent = err.code === "permission-denied"
        ? "Firebase 규칙이 막고 있어요. 규칙에 files 부분을 넣고 다시 게시했는지 확인해 주세요."
        : "올리지 못했어요. 인터넷을 확인하고 다시 해 주세요.";
    }
  } finally { uploading = null; setBusy(false); }
});
