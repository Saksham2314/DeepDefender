"use client";

import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { MaskedSpan, type OagMode } from "@/components/treatments/Masked";

/** Section 4: the three classes and their treatments, interactive. */
export function TreatmentDemo() {
  const [mode, setMode] = useState<OagMode>("glitch");
  const [replay, setReplay] = useState(0);
  const [oagRevealed, setOagRevealed] = useState(false);
  const [cagRevealed, setCagRevealed] = useState(false);

  const run = (m: OagMode) => {
    setMode(m);
    setOagRevealed(false);
    setReplay((r) => r + 1);
  };

  return (
    <div className="grid gap-4 md:grid-cols-3">
      {/* NAG */}
      <article className="panel reveal flex flex-col p-6">
        <header className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-semibold tracking-[0.2em] text-safe">NAG</span>
          <span className="label-mono">Action: none</span>
        </header>
        <h3 className="mt-4 font-display text-lg font-medium">Non-abusive</h3>
        <p className="mt-1 text-sm text-mist">Left completely untouched. No blur, no warning, no noise.</p>
        <blockquote className="mt-6 rounded-[4px] border border-line bg-void/60 p-4 text-[15px] leading-relaxed">
          Bhai kya mast explanation tha, finally samajh aaya. Thank you!
        </blockquote>
      </article>

      {/* CAG */}
      <article className="panel reveal flex flex-col p-6">
        <header className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-semibold tracking-[0.2em] text-warn">CAG</span>
          <span className="label-mono">Action: translucent</span>
        </header>
        <h3 className="mt-4 font-display text-lg font-medium">Contextual / ambiguous</h3>
        <p className="mt-1 text-sm text-mist">Sarcasm and veiled jabs are softened, never censored. You decide.</p>
        <blockquote className="mt-6 rounded-[4px] border border-line bg-void/60 p-4 text-[15px] leading-relaxed">
          Wah, kya logic hai.{" "}
          <MaskedSpan kind="CAG" text="Isko toh seedha Nobel prize de do" revealed={cagRevealed} /> 🙃
        </blockquote>
        <div className="mt-4 flex gap-2">
          <button onClick={() => setCagRevealed((v) => !v)} className="cdd-chip" data-kind="cag">
            {cagRevealed ? "Re-apply" : "Reveal"}
          </button>
        </div>
      </article>

      {/* OAG */}
      <article className="panel reveal flex flex-col p-6">
        <header className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-semibold tracking-[0.2em] text-threat">OAG</span>
          <span className="label-mono">Action: glitch → blackout</span>
        </header>
        <h3 className="mt-4 font-display text-lg font-medium">Offensive / abusive</h3>
        <p className="mt-1 text-sm text-mist">Only the abusive words are neutralised. The sentence and layout stay.</p>
        <blockquote className="mt-6 rounded-[4px] border border-line bg-void/60 p-4 text-[15px] leading-relaxed">
          Abe chup kar, tu ekdum <MaskedSpan kind="OAG" text="chutiya" mode={mode} replayKey={replay} revealed={oagRevealed} /> hai.
        </blockquote>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {(["glitch", "blackout", "blur"] as OagMode[]).map((m) => (
            <button
              key={m}
              onClick={() => run(m)}
              aria-pressed={mode === m}
              className={`rounded-[3px] border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] transition ${
                mode === m ? "border-cyan/70 bg-pulse/15 text-ink" : "border-line-strong text-mist hover:text-ink"
              }`}
            >
              {m}
            </button>
          ))}
          <button onClick={() => run(mode)} className="ml-auto inline-flex items-center gap-1 text-xs text-mist hover:text-ink" aria-label="Replay effect">
            <RotateCcw className="h-3.5 w-3.5" /> Replay
          </button>
          <button onClick={() => setOagRevealed((v) => !v)} className="cdd-chip" data-kind="oag">
            {oagRevealed ? "Conceal" : "Reveal"}
          </button>
        </div>
      </article>
    </div>
  );
}
