// CDD API client for the service worker: bearer auth + rotating refresh.

export const DEFAULT_API_BASE = "https://codemix-deepdefender-api.vercel.app";

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function getApiBase() {
  const { apiBase } = await chrome.storage.local.get("apiBase");
  return (apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
}

export async function setApiBase(url) {
  const u = new URL(url); // throws on garbage
  if (!/^https?:$/.test(u.protocol)) throw new ApiError(0, "invalid_api_base", "API URL must be http(s).");
  if (u.protocol === "http:" && !["localhost", "127.0.0.1"].includes(u.hostname)) {
    throw new ApiError(0, "insecure_api_base", "Use https for a remote CDD API.");
  }
  await chrome.storage.local.set({ apiBase: u.origin });
}

export async function storeTokens(pair) {
  await chrome.storage.session.set({ accessToken: pair.access_token, accessExp: Date.now() + (pair.expires_in - 30) * 1000 });
  if (pair.refresh_token) await chrome.storage.local.set({ refreshToken: pair.refresh_token });
}

export async function clearAuth() {
  await chrome.storage.session.remove(["accessToken", "accessExp", "user", "settings", "settingsAt"]);
  await chrome.storage.local.remove(["refreshToken", "cddShield"]);
}

let refreshing = null;

async function refresh() {
  refreshing ??= (async () => {
    try {
      const { refreshToken } = await chrome.storage.local.get("refreshToken");
      if (!refreshToken) return false;
      const res = await fetch(`${await getApiBase()}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (!res.ok) {
        if (res.status === 401) await clearAuth();
        return false;
      }
      await storeTokens(await res.json());
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

async function accessToken() {
  const { accessToken: t, accessExp } = await chrome.storage.session.get(["accessToken", "accessExp"]);
  if (t && Date.now() < (accessExp ?? 0)) return t;
  if (await refresh()) return (await chrome.storage.session.get("accessToken")).accessToken;
  return null;
}

/**
 * @param {string} path  e.g. "/settings"
 * @param {{method?:string, body?:unknown, auth?:boolean}} opts
 */
export async function api(path, { method = "GET", body, auth = true } = {}, retry = true) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) {
    const t = await accessToken();
    if (!t) throw new ApiError(401, "signed_out", "Sign in to CodeMix DeepDefender.");
    headers.Authorization = `Bearer ${t}`;
    const { deviceId } = await chrome.storage.local.get("deviceId");
    if (deviceId) headers["X-CDD-Device"] = deviceId;
  }
  let res;
  try {
    res = await fetch(`${await getApiBase()}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "api_unreachable", "Cannot reach the CDD API. Is it running?");
  }
  if (res.status === 401 && auth && retry) {
    await chrome.storage.session.remove(["accessToken", "accessExp"]);
    if (await refresh()) return api(path, { method, body, auth }, false);
  }
  if (!res.ok) {
    let code = "http_error";
    let message = res.statusText || `HTTP ${res.status}`;
    try {
      const e = (await res.json())?.error;
      if (e) ({ code, message } = e);
    } catch {
      /* non-JSON */
    }
    throw new ApiError(res.status, code, message);
  }
  return res.status === 204 ? null : res.json();
}
