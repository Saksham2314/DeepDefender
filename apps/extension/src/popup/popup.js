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
  $("t-swear").checked = s.mask_profanity !== false;
  $("t-nsfw").checked = s.block_explicit_images !== false;
  $("who").textContent = `Signed in as ${st.user?.email ?? ""}`;

  const tab = await activeTab();
  try {
    $("site-name").textContent = tab?.url ? new URL(tab.url).hostname : "—";
  } catch {
    $("site-name").textContent = "—";
  }
  // Showcase state lives in the page itself.
  let sc = null;
  try {
    sc = tab?.id != null ? await chrome.tabs.sendMessage(tab.id, { type: "showcase:get" }) : null;
  } catch {
    sc = null; // no CDD on this tab (e.g. chrome:// pages)
  }
  $("t-showcase").checked = !!sc?.on;
  $("t-showcase").disabled = !sc?.active;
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

$("t-protection").addEventListener("change", async (e) => {
  await update({ protection_enabled: e.target.checked });
  await render(); // e.g. the showcase switch only applies while protection is on
});

$("t-showcase").addEventListener("change", async (e) => {
  const tab = await activeTab();
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "showcase:set", on: e.target.checked });
  } catch {
    e.target.checked = false;
    showError($("app-error"), { message: "CDD is not running on this tab." });
  }
});

$("t-ocr").addEventListener("change", (e) => update({ ocr_enabled: e.target.checked }));
$("t-swear").addEventListener("change", (e) => update({ mask_profanity: e.target.checked }));
$("t-nsfw").addEventListener("change", (e) => update({ block_explicit_images: e.target.checked }));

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
