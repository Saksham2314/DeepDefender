"use client";

/**
 * Browser API client. Same-origin calls to /api/v1/* (proxied to FastAPI by
 * next.config.ts rewrites). The access token lives only in memory; the
 * refresh token is an httpOnly cookie the JS never sees.
 */

import type {
  AnalyticsOverview, BatchAnalyzeResponse, DetectionResult, EngineId, EngineInfo, ExtensionStatus, Page,
  ProtectionSession, TokenPair, User, UserSettings, UserSettingsPatch, WebsiteStat,
} from "@cdd/shared-types";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public requestId?: string) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = await res.json();
    const e = body?.error;
    if (e) return new ApiError(res.status, e.code, e.message, e.request_id);
  } catch {
    /* non-JSON error */
  }
  if (res.status >= 500 && res.status !== 503) {
    return new ApiError(res.status, "server_unreachable", "The CDD API is not reachable. Is it running?");
  }
  return new ApiError(res.status, "http_error", res.statusText || "Request failed");
}

/** Exchange the httpOnly refresh cookie for a new access token. */
export function refreshSession(): Promise<boolean> {
  // The API sets a non-secret `cdd_session` marker next to the httpOnly
  // refresh cookie; without it there is nothing to refresh.
  if (!refreshing && typeof document !== "undefined" && !/(?:^|;\s*)cdd_session=/.test(document.cookie)) {
    accessToken = null;
    return Promise.resolve(false);
  }
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "same-origin" });
        if (!res.ok) {
          accessToken = null;
          return false;
        }
        const pair = (await res.json()) as TokenPair;
        accessToken = pair.access_token;
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => (refreshing = null), 0);
      }
    })();
  }
  return refreshing;
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  if (!accessToken && !path.startsWith("/auth/")) {
    // After a full page load the access token is gone: restore it first
    // (sharing any refresh already in flight) instead of sending a request
    // that is certain to be rejected.
    if (!(await refreshSession())) {
      throw new ApiError(401, "not_authenticated", "Please sign in.");
    }
  }
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "network_error", "Network error: could not reach the CDD API.");
  }
  if (res.status === 401 && retry && !path.startsWith("/auth/")) {
    if (await refreshSession()) return api<T>(path, init, false);
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const json = (body: unknown) => JSON.stringify(body);

export const cdd = {
  register: (email: string, password: string, display_name?: string) =>
    api<User>("/auth/register", { method: "POST", body: json({ email, password, display_name }) }),
  login: async (email: string, password: string) => {
    const pair = await api<TokenPair>("/auth/login", { method: "POST", body: json({ email, password, client: "web" }) });
    accessToken = pair.access_token;
    return pair;
  },
  logout: async () => {
    try {
      await api<void>("/auth/logout", { method: "POST" });
    } finally {
      accessToken = null;
    }
  },
  requestPasswordReset: (email: string) =>
    api<{ status: string; email_delivery: string }>("/auth/password-reset/request", { method: "POST", body: json({ email }) }),
  confirmPasswordReset: (token: string, new_password: string) =>
    api<void>("/auth/password-reset/confirm", { method: "POST", body: json({ token, new_password }) }),
  me: () => api<User>("/users/me"),
  settings: () => api<UserSettings>("/settings"),
  updateSettings: (patch: UserSettingsPatch) => api<UserSettings>("/settings", { method: "PATCH", body: json(patch) }),
  engines: () => api<EngineInfo[]>("/detection/engines"),
  analyze: (text: string, engine?: EngineId) =>
    api<DetectionResult>("/detection/analyze", { method: "POST", body: json({ text, engine, source: "lab" }) }),
  analyzeBatch: (items: { id: string; text: string }[]) =>
    api<BatchAnalyzeResponse>("/detection/analyze/batch", { method: "POST", body: json({ items, source: "lab" }) }),
  overview: (days = 14) => api<AnalyticsOverview>(`/analytics/overview?days=${days}`),
  websites: () => api<WebsiteStat[]>("/analytics/websites"),
  history: (limit = 20, offset = 0) => api<Page<ProtectionSession>>(`/history?limit=${limit}&offset=${offset}`),
  historyDetail: (id: string) =>
    api<ProtectionSession & { events: HistoryEvent[] }>(`/history/${encodeURIComponent(id)}`),
  deleteHistory: () => api<void>("/history", { method: "DELETE" }),
  extensionStatus: () => api<ExtensionStatus>("/extension/status"),
  removeDevice: (id: string) => api<void>(`/extension/devices/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

export interface HistoryEvent {
  id: string;
  created_at: string;
  source: string;
  classification: "NAG" | "CAG" | "OAG";
  confidence: number;
  reasoning_category: string;
  span_count: number;
  text_length: number;
  processing_time_ms: number;
}
