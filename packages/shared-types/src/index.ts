/**
 * CodeMix DeepDefender shared contract types.
 *
 * Mirrors the Pydantic schemas in apps/api/app/schemas/*.py and the
 * JSDoc typedefs in apps/extension/src/shared/contract.js. When you
 * change one, change all three (docs/api-contract.md is the reference).
 */

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

/** NAG = non-abusive, OAG = offensive/abusive, CAG = contextual/ambiguous. */
export type Classification = "NAG" | "OAG" | "CAG";

/** Default visual treatment the server recommends for a classification. */
export type RecommendedAction = "NONE" | "GLITCH_BLACKOUT" | "TRANSLUCENT";

export const DEFAULT_ACTION: Record<Classification, RecommendedAction> = {
  NAG: "NONE",
  OAG: "GLITCH_BLACKOUT",
  CAG: "TRANSLUCENT",
};

export type ReasoningCategory =
  | "none"
  | "targeted_abuse"
  | "identity_hate"
  | "threat"
  | "sexual_harassment"
  | "profanity"
  | "sarcasm"
  | "ambiguous_context"
  | "criticism"
  | "quoted_language";

export type SpanCategory =
  | "abusive_language"
  | "profanity"
  | "identity_hate"
  | "threat"
  | "sexual_harassment"
  | "targeted_harassment"
  | "sarcasm"
  | "ambiguous";

// ---------------------------------------------------------------------------
// Engines
// ---------------------------------------------------------------------------

export type EngineId = "claude" | "cdd_native" | "hybrid";
export type EngineStatus = "active" | "offline" | "unconfigured" | "coming_soon";

export interface EngineInfo {
  id: EngineId;
  name: string;
  status: EngineStatus;
  description: string;
  model?: string | null;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

/**
 * A detected span. `start`/`end` are Unicode CODE-POINT offsets into the
 * submitted text (end exclusive). Convert with codePointToUtf16Offset()
 * before slicing a JavaScript (UTF-16) string.
 */
export interface DetectedSpan {
  start: number;
  end: number;
  text: string;
  category: SpanCategory;
  confidence: number;
}

export interface DetectionResult {
  request_id: string;
  engine: EngineId;
  model: string | null;
  classification: Classification;
  confidence: number;
  reasoning_category: ReasoningCategory;
  /** Short human-readable rationale from the engine (may be empty). */
  rationale: string;
  detected_spans: DetectedSpan[];
  recommended_action: RecommendedAction;
  processing_time_ms: number;
}

export type DetectionSource = "lab" | "extension_dom" | "extension_ocr";

export interface AnalyzeRequest {
  text: string;
  engine?: EngineId;
  source?: DetectionSource;
}

export interface BatchItem {
  /** Caller-chosen id (e.g. a text-node key); echoed back in the result. */
  id: string;
  text: string;
}

export interface BatchAnalyzeRequest {
  items: BatchItem[];
  engine?: EngineId;
  source?: DetectionSource;
  session_id?: string | null;
}

export interface BatchItemResult extends DetectionResult {
  id: string;
}

export interface BatchAnalyzeResponse {
  engine: EngineId;
  model: string | null;
  results: BatchItemResult[];
  processing_time_ms: number;
}

// ---------------------------------------------------------------------------
// Auth / users
// ---------------------------------------------------------------------------

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
}

export interface User {
  id: string;
  email: string;
  display_name: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** How OAG content is concealed. Never changes the classification itself. */
export type MaskingMode = "glitch" | "blackout" | "blur";
export type CagTreatment = "translucent" | "indicator_only";

export interface UserSettings {
  protection_enabled: boolean;
  engine: EngineId;
  oag_masking_mode: MaskingMode;
  cag_treatment: CagTreatment;
  allow_reveal: boolean;
  remember_cag_dismissals: boolean;
  guardian_enabled: boolean;
  guardian_voice_enabled: boolean;
  reduced_motion: boolean;
  ocr_enabled: boolean;
  /** Also black out plain swear words in otherwise harmless (NAG) text. */
  mask_profanity: boolean;
  /** Blur images the extension's local classifier rates as 18+. */
  block_explicit_images: boolean;
  store_history: boolean;
  excluded_domains: string[];
  updated_at: string;
}

export type UserSettingsPatch = Partial<Omit<UserSettings, "updated_at">>;

// ---------------------------------------------------------------------------
// Extension, sessions, analytics
// ---------------------------------------------------------------------------

export interface ExtensionDevice {
  id: string;
  name: string;
  browser: string;
  extension_version: string;
  last_seen_at: string | null;
  created_at: string;
}

export interface ExtensionStatus {
  connected: boolean;
  devices: ExtensionDevice[];
  engine: EngineInfo;
}

export interface ClassCounts {
  nag: number;
  cag: number;
  oag: number;
}

export interface ProtectionSession {
  id: string;
  website: string;
  engine: EngineId;
  started_at: string;
  ended_at: string | null;
  counts: ClassCounts;
  oag_concealed: number;
  cag_revealed: number;
  ocr_used: boolean;
}

export interface ProtectionSessionCreate {
  url: string;
  device_id?: string | null;
}

export interface ProtectionSessionUpdate {
  ended?: boolean;
  /** Increments (not absolute values) reported by the extension. */
  delta?: Partial<ClassCounts> & { oag_concealed?: number; cag_revealed?: number };
  ocr_used?: boolean;
}

export interface DailyPoint extends ClassCounts {
  date: string;
}

export interface AnalyticsOverview {
  protected_websites: number;
  protection_sessions: number;
  totals: ClassCounts;
  oag_concealed: number;
  cag_revealed: number;
  current_engine: EngineInfo;
  extension_connected: boolean;
  daily: DailyPoint[];
}

export interface WebsiteStat extends ClassCounts {
  website: string;
  sessions: number;
  oag_concealed: number;
  last_seen_at: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface ApiError {
  error: { code: string; message: string; request_id?: string };
}

// ---------------------------------------------------------------------------
// Offsets: the API speaks Unicode code points; JS strings are UTF-16.
// ---------------------------------------------------------------------------

/** Convert a code-point offset into a UTF-16 index for `text`. */
export function codePointToUtf16Offset(text: string, cpOffset: number): number {
  let cp = 0;
  let i = 0;
  while (i < text.length && cp < cpOffset) {
    const code = text.charCodeAt(i);
    i += code >= 0xd800 && code <= 0xdbff && i + 1 < text.length ? 2 : 1;
    cp += 1;
  }
  return i;
}

/** Convert a UTF-16 index into a code-point offset for `text`. */
export function utf16ToCodePointOffset(text: string, utf16Index: number): number {
  return Array.from(text.slice(0, utf16Index)).length;
}
