// CodeMix DeepDefender service worker (MV3, ES module).
//
// The ONLY place that talks to the CDD API. Content scripts never see
// tokens. No Anthropic key exists anywhere in the extension: detection runs
// server-side under the user's CDD account.
//
// Storage:
//   chrome.storage.local    apiBase, refreshToken, deviceId
//   chrome.storage.session  accessToken, user, settings (cleared when the browser closes)

import { api, ApiError, clearAuth, getApiBase, setApiBase, storeTokens } from "./api.js";
import { analyzeImageUrls, recognizeRegions, warmUp } from "./ocr.js";

const EXT_VERSION = chrome.runtime.getManifest().version;

// --------------------------------------------------------------------------
// account
// --------------------------------------------------------------------------
async function login(email, password) {
  const pair = await api("/auth/login", { method: "POST", body: { email, password, client: "extension" }, auth: false });
  await storeTokens(pair);
  const user = await api("/users/me");
  await chrome.storage.session.set({ user });
  await ensureDevice();
  await refreshSettings();
  await heartbeat();
  return user;
}

async function logout() {
  const { refreshToken } = await chrome.storage.local.get("refreshToken");
  try {
    if (refreshToken) await api("/auth/logout", { method: "POST", body: { refresh_token: refreshToken }, auth: false });
  } catch {
    /* best effort */
  }
  await clearAuth();
}

async function ensureDevice() {
  const { deviceId } = await chrome.storage.local.get("deviceId");
  if (deviceId) {
    const st = await api("/extension/status").catch(() => null);
    if (st?.devices?.some((d) => d.id === deviceId)) return deviceId;
  }
  const platform = (navigator.userAgentData?.platform || navigator.platform || "desktop").toString();
  const dev = await api("/extension/register", {
    method: "POST",
    body: { name: `Chrome on ${platform}`, browser: "chrome", extension_version: EXT_VERSION },
  });
  await chrome.storage.local.set({ deviceId: dev.id });
  return dev.id;
}

async function heartbeat() {
  return api("/extension/status").catch(() => null);
}

async function refreshSettings() {
  const settings = await api("/settings");
  await chrome.storage.session.set({ settings, settingsAt: Date.now() });
  await cacheShield(settings);
  return settings;
}

/* A small snapshot that content scripts read at document_start, before any
 * network round trip, to decide whether to hide the page until it is checked. */
async function cacheShield(settings) {
  await chrome.storage.local.set({
    cddShield: settings
      ? {
          on: !!settings.protection_enabled,
          excluded: settings.excluded_domains || [],
          guardian: !!settings.guardian_enabled && !settings.reduced_motion,
        }
      : { on: false },
  });
}

async function getSettings() {
  const { settings, settingsAt } = await chrome.storage.session.get(["settings", "settingsAt"]);
  if (settings && Date.now() - (settingsAt ?? 0) < 60_000) return settings;
  return refreshSettings();
}

async function signedIn() {
  const { refreshToken } = await chrome.storage.local.get("refreshToken");
  return !!refreshToken;
}

function hostOf(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------
// per-tab protection state (for the popup + badge)
// --------------------------------------------------------------------------
const tabs = new Map(); // tabId -> {sessionId, host, oag, cag, nag, concealed, revealed}

function badge(tabId) {
  const t = tabs.get(tabId);
  const n = t?.concealed ?? 0;
  chrome.action.setBadgeBackgroundColor({ tabId, color: "#EF4444" }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: n ? String(Math.min(n, 999)) : "" }).catch(() => {});
}

chrome.tabs.onRemoved.addListener((tabId) => {
  const t = tabs.get(tabId);
  if (t?.sessionId) api(`/protection/sessions/${t.sessionId}`, { method: "PATCH", body: { ended: true } }).catch(() => {});
  tabs.delete(tabId);
});

// --------------------------------------------------------------------------
// message router
// --------------------------------------------------------------------------
const handlers = {
  async "auth:login"({ email, password }) {
    return { user: await login(email, password) };
  },
  async "auth:logout"() {
    await logout();
    await cacheShield(null);
    return {};
  },
  async "status:get"() {
    const apiBase = await getApiBase();
    if (!(await signedIn())) return { signedIn: false, apiBase };
    const { user } = await chrome.storage.session.get("user");
    const [settings, st] = await Promise.all([getSettings(), heartbeat()]);
    return { signedIn: true, apiBase, user: user ?? (await api("/users/me")), settings, engine: st?.engine ?? null };
  },
  async "settings:update"({ patch }) {
    const settings = await api("/settings", { method: "PATCH", body: patch });
    await chrome.storage.session.set({ settings, settingsAt: Date.now() });
    await cacheShield(settings);
    // Tell open tabs (e.g. protection switched off -> unwrap).
    for (const tabId of tabs.keys()) chrome.tabs.sendMessage(tabId, { type: "settings:changed", settings }).catch(() => {});
    return { settings };
  },
  async "config:apiBase"({ apiBase }) {
    await setApiBase(apiBase);
    await clearAuth();
    return { apiBase: await getApiBase() };
  },
  async "tab:stats"({ tabId }) {
    return { stats: tabs.get(tabId) ?? null };
  },

  // ---- content script lifecycle -------------------------------------------
  async "content:init"({ url }, sender) {
    if (!(await signedIn())) return { active: false, reason: "signed_out" };
    const host = hostOf(url);
    if (!host) return { active: false, reason: "unsupported_url" };
    const settings = await getSettings();
    if (!settings.protection_enabled) return { active: false, reason: "disabled", settings };
    if ((settings.excluded_domains || []).includes(host)) return { active: false, reason: "excluded", settings };
    const { deviceId } = await chrome.storage.local.get("deviceId");
    const session = await api("/protection/sessions", { method: "POST", body: { url: `https://${host}/`, device_id: deviceId ?? null } });
    // Get local image analysis ready while the page loads (no-op once loaded).
    warmUp({ text: settings.ocr_enabled !== false, images: settings.block_explicit_images !== false }).catch(() => {});
    if (sender.tab?.id != null) {
      tabs.set(sender.tab.id, { sessionId: session.id, host, oag: 0, cag: 0, nag: 0, concealed: 0, revealed: 0 });
      badge(sender.tab.id);
    }
    return { active: true, settings, sessionId: session.id };
  },

  async "detect:batch"({ items, sessionId, source }, sender) {
    const res = await api("/detection/analyze/batch", {
      method: "POST",
      body: { items, session_id: sessionId ?? null, source: source ?? "extension_dom", engine: "claude" },
    });
    const t = sender.tab?.id != null ? tabs.get(sender.tab.id) : null;
    if (t) for (const r of res.results) t[r.classification.toLowerCase()]++;
    return { results: res.results };
  },

  async "session:report"({ sessionId, delta, ended, ocrUsed }, sender) {
    const t = sender.tab?.id != null ? tabs.get(sender.tab.id) : null;
    if (t && delta) {
      t.concealed += delta.oag_concealed ?? 0;
      t.revealed += delta.cag_revealed ?? 0;
      badge(sender.tab.id);
    }
    await api(`/protection/sessions/${sessionId}`, {
      method: "PATCH",
      body: { delta: delta ?? null, ended: !!ended, ocr_used: ocrUsed ?? null },
    });
    return {};
  },

  async "ocr:recognize"({ regions, viewport }, sender) {
    const settings = await getSettings();
    if (!settings.ocr_enabled && !settings.block_explicit_images) return { regions: [], reason: "disabled" };
    const granted = await chrome.permissions.contains({ origins: ["<all_urls>"] });
    if (!granted) return { regions: [], reason: "permission_required" };
    return { regions: await recognizeRegions(sender.tab.windowId, regions, viewport) };
  },

  async "images:analyze"({ items }) {
    const settings = await getSettings();
    const ocr = settings.ocr_enabled !== false;
    const nsfw = settings.block_explicit_images !== false;
    if (!ocr && !nsfw) return { results: [], reason: "disabled" };
    return { results: await analyzeImageUrls(items.map((it) => ({ ...it, ocr: ocr && it.ocr !== false, nsfw }))) };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fn = handlers[msg?.type];
  if (!fn) return false;
  fn(msg, sender)
    .then((data) => sendResponse({ ok: true, ...data }))
    .catch((err) => {
      const e = err instanceof ApiError ? err : new ApiError(0, "extension_error", String(err?.message ?? err));
      sendResponse({ ok: false, error: { status: e.status, code: e.code, message: e.message } });
    });
  return true; // async response
});
