const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

function show(el, on = true) {
  el.hidden = !on;
}

function showError(el, error) {
  el.textContent = error?.message || "Something went wrong.";
  show(el, true);
}

async function webBase() {
  const { webBase } = await chrome.storage.local.get("webBase");
  return webBase || "https://codemix-deepdefender.vercel.app";
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function render() {
  const st = await send({ type: "status:get" });
  show($("loading"), false);
  $("api-base").value = st.apiBase ?? "";
  $("web-base").value = await webBase();
  if (!st.ok) {
    show($("login"));
    showError($("login-error"), st.error);
    return;
  }
  if (!st.signedIn) {
    show($("login"));
    show($("app"), false);
    return;
  }
  show($("login"), false);
  show($("app"));
  const s = st.settings;
  $("engine").textContent = st.engine?.status === "active" ? `Claude · ${st.engine.model}` : "Engine not configured on server";
  $("t-protection").checked = s.protection_enabled;
  $("t-ocr").checked = s.ocr_enabled;
  const { muted } = await chrome.storage.local.get("muted");
  $("t-voice").checked = s.guardian_voice_enabled && !muted;
  $("who").textContent = `Signed in as ${st.user?.email ?? ""}`;

  const tab = await activeTab();
  try {
    $("site-name").textContent = tab?.url ? new URL(tab.url).hostname : "—";
  } catch {
    $("site-name").textContent = "—";
  }
  const stats = tab ? (await send({ type: "tab:stats", tabId: tab.id })).stats : null;
  $("c-oag").textContent = stats?.oag ?? 0;
  $("c-concealed").textContent = stats?.concealed ?? 0;
  $("c-cag").textContent = stats?.cag ?? 0;
  $("c-nag").textContent = stats?.nag ?? 0;
  if (!stats) $("site-name").textContent += " · not protected";
}

$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  $("login-btn").disabled = true;
  show($("login-error"), false);
  const res = await send({ type: "auth:login", email: f.get("email"), password: f.get("password") });
  $("login-btn").disabled = false;
  if (!res.ok) return showError($("login-error"), res.error);
  await render();
});

$("logout").addEventListener("click", async () => {
  await send({ type: "auth:logout" });
  await render();
});

async function update(patch) {
  show($("app-error"), false);
  const res = await send({ type: "settings:update", patch });
  if (!res.ok) showError($("app-error"), res.error);
}

$("t-protection").addEventListener("change", (e) => update({ protection_enabled: e.target.checked }));

$("t-voice").addEventListener("change", async (e) => {
  await send({ type: e.target.checked ? "guardian:unmute" : "guardian:mute" });
  if (e.target.checked) await update({ guardian_voice_enabled: true });
});

$("t-ocr").addEventListener("change", async (e) => {
  if (e.target.checked) {
    // Screen capture of the visible tab needs this optional permission.
    const granted = await chrome.permissions.request({ origins: ["<all_urls>"] });
    if (!granted) {
      e.target.checked = false;
      return showError($("app-error"), { message: "OCR needs permission to capture visible pages." });
    }
  }
  await update({ ocr_enabled: e.target.checked });
});

$("open-dashboard").addEventListener("click", async (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: `${await webBase()}/dashboard` });
});
$("register-link").addEventListener("click", async (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: `${await webBase()}/register` });
});

$("api-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const apiBase = $("api-base").value.trim();
  const web = $("web-base").value.trim();
  if (web) await chrome.storage.local.set({ webBase: new URL(web).origin });
  if (apiBase) {
    const origin = new URL(apiBase).origin;
    if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      const ok = await chrome.permissions.request({ origins: [`${origin}/*`] });
      if (!ok) return showError($("login-error"), { message: "Permission to reach that API was denied." });
    }
    const res = await send({ type: "config:apiBase", apiBase: origin });
    if (!res.ok) return showError($("login-error"), res.error);
  }
  await render();
});

render();
