"use client";

import { codePointToUtf16Offset, type DetectionResult, type EngineId, type EngineInfo } from "@cdd/shared-types";
import { Clock, FlaskConical, Hash, Sparkles } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { MaskedSpan } from "@/components/treatments/Masked";
import { Button, ClassBadge, CLASS_META, ErrorNote, Panel, Skeleton } from "@/components/ui/primitives";
import { ApiError, cdd } from "@/lib/api";
import { useApi } from "@/lib/useApi";

const SAMPLES: { label: string; text: string }[] = [
  { label: "Praise", text: "Bhai kya mast explanation tha, finally samajh aaya. Thank you so much!" },
  { label: "Harsh criticism", text: "Ye policy bilkul bekaar hai, sarkar ko isse wapas lena chahiye. Common man ka koi khayal nahi." },
  { label: "Sarcasm", text: "Wah kya logic hai bhai, isko toh seedha Nobel prize de do 🙃" },
  { label: "Veiled threat", text: "Zyada hoshiyari mat dikha, waqt sabka aata hai, yaad rakhna." },
  { label: "Direct abuse", text: "Abe chup kar chutiya, tujhe kisne bola comment karne ko?" },
  { label: "Identity hate", text: "In logon ko desh se nikaal do, sab ke sab gaddar hain." },
  { label: "Harmless slang", text: "Mera kutta bahut cute hai, aur aaj Kohli ne kya six maara yaar!" },
  { label: "Devanagari", text: "वाह भाई, क्या बात है! आज का मैच शानदार था।" },
];

export default function LabPage() {
  const engines = useApi(() => cdd.engines(), []);
  const prefs = useApi(() => cdd.settings(), []);
  const [picked, setPicked] = useState<EngineId | null>(null);
  const [text, setText] = useState(SAMPLES[2].text);
  const [submitted, setSubmitted] = useState("");
  const [result, setResult] = useState<DetectionResult | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [replay, setReplay] = useState(0);

  const claude = engines.data?.find((e) => e.id === "claude");
  const engineId: EngineId = picked ?? prefs.data?.engine ?? "claude";
  const current = engines.data?.find((e) => e.id === engineId);

  async function analyze() {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await cdd.analyze(text, engineId);
      setSubmitted(text);
      setResult(r);
      setReplay((n) => n + 1);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "unknown", String(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Detection Laboratory"
        description="Run any Hindi-English text through the active engine and inspect exactly what it decided, and why."
        icon={<FlaskConical className="h-3.5 w-3.5" />}
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_1.05fr]">
        <div className="space-y-6">
          <Panel title="Engine">
            {engines.loading ? (
              <Skeleton className="h-24" />
            ) : (
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Detection engine">
                {(engines.data ?? []).map((e) => (
                  <EngineCard key={e.id} engine={e} selected={e.id === engineId} onPick={() => setPicked(e.id)} />
                ))}
              </div>
            )}
            {claude?.status === "unconfigured" && (
              <p className="mt-4 text-sm text-warn">
                Claude Intelligence is not configured on this server. Set <code className="font-mono">ANTHROPIC_API_KEY</code> in{" "}
                <code className="font-mono">apps/api/.env</code> and restart the API.
              </p>
            )}
          </Panel>

          <Panel title="Input">
            <label htmlFor="lab-text" className="sr-only">Text to analyse</label>
            <textarea
              id="lab-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              maxLength={5000}
              className="w-full resize-y rounded-[4px] border border-line-strong bg-void/70 p-4 text-[15px] leading-relaxed text-ink outline-none focus:border-cyan/70"
              placeholder="Paste a comment, post or message…"
            />
            <div className="mt-3 flex items-center justify-between">
              <span className="label-mono">{[...text].length} / 5000</span>
              <Button onClick={analyze} loading={busy} disabled={!text.trim() || current?.status !== "active"}>
                <Sparkles className="h-3.5 w-3.5" /> Analyse
              </Button>
            </div>
            <p className="label-mono mt-6 mb-3">Code-mixed test cases</p>
            <div className="flex flex-wrap gap-2">
              {SAMPLES.map((s) => (
                <button key={s.label} onClick={() => setText(s.text)} className="rounded-[3px] border border-line-strong px-2.5 py-1 text-xs text-mist hover:border-cyan/60 hover:text-ink">
                  {s.label}
                </button>
              ))}
            </div>
          </Panel>
        </div>

        <Panel title="Result">
          {error && <ErrorNote title="Analysis failed" message={error.message} code={error.code} />}
          {busy && !result && <Skeleton className="h-64" />}
          {!result && !busy && !error && <p className="py-16 text-center text-sm text-mist">Results appear here.</p>}
          {result && <ResultView result={result} text={submitted} replay={replay} />}
        </Panel>
      </div>
    </>
  );
}

function EngineCard({ engine, selected, onPick }: { engine: EngineInfo; selected: boolean; onPick: () => void }) {
  const usable = engine.status === "active";
  return (
    <button
      role="radio"
      aria-checked={selected}
      disabled={!usable}
      onClick={onPick}
      className={`rounded-[4px] border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-55 ${selected ? "border-cyan/60 bg-pulse/10" : "border-line hover:border-line-strong"}`}
    >
      <p className="text-sm text-ink">{engine.name}</p>
      <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-mist">
        {engine.status === "active" ? `active · ${engine.model}` : engine.status === "offline" ? "offline right now" : engine.status === "unconfigured" ? "not configured" : "coming soon"}
      </p>
    </button>
  );
}

function ResultView({ result, text, replay }: { result: DetectionResult; text: string; replay: number }) {
  const meta = CLASS_META[result.classification];
  // Rebuild the text with spans highlighted (API offsets are code points).
  const pieces: React.ReactNode[] = [];
  let cursor = 0;
  for (const [i, s] of result.detected_spans.entries()) {
    const a = codePointToUtf16Offset(text, s.start);
    const b = codePointToUtf16Offset(text, s.end);
    if (a > cursor) pieces.push(text.slice(cursor, a));
    pieces.push(
      // OAG spans, and swear words in NAG text (hidden when "Hide all swear words" is on), are blacked out.
      result.classification !== "CAG" ? (
        <MaskedSpan key={`${i}-${replay}`} kind="OAG" text={text.slice(a, b)} replayKey={replay} />
      ) : (
        <MaskedSpan key={i} kind="CAG" text={text.slice(a, b)} />
      ),
    );
    cursor = b;
  }
  if (cursor < text.length) pieces.push(text.slice(cursor));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <ClassBadge value={result.classification} size="lg" />
        <div>
          <p className="text-ink">{meta.label}</p>
          <p className="text-sm text-mist">Recommended action: <span className="font-mono text-[12px] text-ink">{result.recommended_action}</span></p>
        </div>
      </div>

      <div>
        <p className="label-mono mb-2">Rendered as the extension would show it</p>
        <p className="rounded-[4px] border border-line bg-void/60 p-4 text-[15px] leading-relaxed">{pieces}</p>
        {result.classification !== "NAG" && result.detected_spans.length === 0 && (
          <p className="mt-2 text-xs text-warn">No exact span could be validated, so nothing is concealed (CDD never redacts a whole sentence blindly).</p>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
        <Meta k="Model-reported confidence" v={`${Math.round(result.confidence * 100)}%`} />
        <Meta k="Reason" v={<span className="capitalize">{result.reasoning_category.replaceAll("_", " ")}</span>} />
        <Meta k="Processing" v={<span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{result.processing_time_ms} ms</span>} />
        <Meta k="Engine" v={result.model ?? result.engine} />
      </dl>

      {result.rationale && (
        <div>
          <p className="label-mono mb-2">Rationale</p>
          <p className="text-[15px] text-ink/90">{result.rationale}</p>
        </div>
      )}

      {result.detected_spans.length > 0 && (
        <div>
          <p className="label-mono mb-2">Detected spans</p>
          <table className="w-full text-left text-sm">
            <thead className="label-mono">
              <tr><th className="py-1.5 font-normal">Offsets</th><th className="font-normal">Category</th><th className="font-normal">Confidence</th></tr>
            </thead>
            <tbody>
              {result.detected_spans.map((s, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-2 font-mono text-[12px]">{s.start}–{s.end}</td>
                  <td>{s.category.replaceAll("_", " ")}</td>
                  <td className="tabular-nums">{Math.round(s.confidence * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="label-mono flex items-center gap-1.5"><Hash className="h-3 w-3" /> {result.request_id}</p>
    </div>
  );
}

function Meta({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="label-mono">{k}</dt>
      <dd className="mt-1 text-ink">{v}</dd>
    </div>
  );
}
