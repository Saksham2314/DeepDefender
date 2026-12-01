"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type OagMode = "glitch" | "blackout" | "blur";

const GLYPHS = "▓▒░█▚▞▙▟";
const scramble = (n: number) => Array.from({ length: n }, (_, i) => GLYPHS[(i * 7 + n) % GLYPHS.length]).join("");

/**
 * Renders a span with the same treatment classes the extension uses
 * (packages/design-tokens/treatments.css). `replayKey` re-runs the glitch.
 */
export function MaskedSpan({
  text, kind, mode = "glitch", revealed = false, replayKey = 0, glitchMs = 480,
}: {
  text: string;
  kind: "OAG" | "CAG";
  mode?: OagMode;
  revealed?: boolean;
  replayKey?: number;
  glitchMs?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const runId = `${mode}:${replayKey}`;
  const [settledRun, setSettledRun] = useState<string | null>(null);
  const settled = mode !== "glitch" || settledRun === runId;
  const glyphs = useMemo(() => scramble([...text].length), [text]);

  useEffect(() => {
    if (kind !== "OAG" || mode !== "glitch") return;
    const id = window.setTimeout(() => setSettledRun(runId), glitchMs);
    return () => window.clearTimeout(id);
  }, [kind, mode, runId, glitchMs]);

  if (kind === "CAG") {
    return (
      <span className="cdd-cag" data-cdd-revealed={revealed ? "true" : undefined} title="Contextual / ambiguous">
        {text}
      </span>
    );
  }
  return (
    <span
      key={replayKey}
      ref={ref}
      className="cdd-oag"
      data-cdd-mode={mode}
      data-cdd-settled={settled ? "true" : undefined}
      data-cdd-revealed={revealed ? "true" : undefined}
      data-cdd-glyphs={glyphs}
      aria-label={revealed ? undefined : "Concealed offensive language"}
    >
      {text}
    </span>
  );
}
