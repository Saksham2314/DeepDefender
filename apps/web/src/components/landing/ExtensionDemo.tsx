"use client";

import { Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Guardian, TAGLINE } from "@/components/guardian/Guardian";
import { MaskedSpan } from "@/components/treatments/Masked";
import { speakTagline } from "@/lib/voice";

/**
 * Section 5: what the Chrome extension does, played inside a browser mock.
 * Illustrative (no network calls): the real extension runs the same
 * guardian + treatments against live pages.
 */
export function ExtensionDemo() {
  const root = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<"idle" | "guardian" | "protected">("idle");
  const [run, setRun] = useState(0);
  const [muted, setMuted] = useState(true);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);

  // Start when scrolled into view (once).
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setRun((r) => (r === 0 ? 1 : r));
          setPhase("guardian");
          io.disconnect();
        }
      },
      { threshold: 0.45 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (run === 0) return;
    // Detection runs in the background; the overlay never blocks it.
    const t = window.setTimeout(() => setPhase("protected"), 3600);
    return () => window.clearTimeout(t);
  }, [run]);

  const replay = () => {
    setRun((r) => r + 1);
    setPhase("guardian");
    if (!muted) speak();
  };

  const speak = () =>
    speakTagline({
      onBlocked: () => setVoiceNote("Audio was blocked by the browser. The caption shows the line instead."),
      onStart: () => setVoiceNote(null),
    });

  return (
    <div ref={root} className="reveal overflow-hidden rounded-md border border-line-strong bg-deep shadow-[0_40px_120px_-40px_rgba(59,130,246,0.35)]">
      {/* browser chrome */}
      <div className="flex items-center gap-3 border-b border-line bg-[#0c111b] px-4 py-2.5">
        <div className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2a3242]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#2a3242]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#2a3242]" />
        </div>
        <div className="flex-1 truncate rounded-[3px] bg-void px-3 py-1 font-mono text-[11px] text-mist">
          videos.example/watch?v=cricket-final-highlights
        </div>
        <span className="hidden items-center gap-1.5 rounded-[3px] border border-cyan/40 px-2 py-0.5 font-mono text-[10px] tracking-widest text-cyan sm:flex">
          <span className={`h-1.5 w-1.5 rounded-full ${phase === "idle" ? "bg-mist" : "bg-cyan"}`} /> CDD
        </span>
      </div>

      <div className="relative min-h-[420px] p-5 sm:p-7">
        <p className="label-mono mb-4">Comments · 1,284</p>
        <ul className="space-y-4 text-[14.5px] leading-relaxed">
          <Comment who="rohit_23">Kohli ki last over wali batting 🔥🔥 kya finish tha bhai</Comment>
          <Comment who="ananya.k">
            Haan haan, umpire toh bilkul neutral the.{" "}
            {phase === "protected" ? <MaskedSpan kind="CAG" text="Agle match mein unko bhi trophy de dena" /> : "Agle match mein unko bhi trophy de dena"} 🙃
          </Comment>
          <Comment who="xyz_troll">
            Tu aur tera team dono{" "}
            {phase === "protected" ? <MaskedSpan kind="OAG" text="madarchod" replayKey={run} /> : "madarchod"}, nikal yahan se
          </Comment>
          <Comment who="meera.s">Pitch report ka analysis bahut helpful tha, thanks!</Comment>
        </ul>

        {/* guardian activation overlay (non-blocking: pointer-events none) */}
        <div
          aria-hidden={phase !== "guardian"}
          className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/90 transition-opacity duration-700 ${
            phase === "guardian" ? "opacity-100" : "opacity-0"
          }`}
        >
          <p className="max-w-md px-6 text-center font-display text-[15px] font-medium leading-snug text-ink/90 sm:text-lg">
            “{TAGLINE}”
          </p>
          {phase === "guardian" && <Guardian key={run} className="mt-4 w-40 sm:w-48" />}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
        <button onClick={replay} className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.16em] text-mist hover:text-ink">
          <Play className="h-3.5 w-3.5" /> REPLAY ACTIVATION
        </button>
        <button
          onClick={() => {
            const next = !muted;
            setMuted(next);
            if (!next) speak();
          }}
          className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.16em] text-mist hover:text-ink"
          aria-pressed={!muted}
        >
          {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          {muted ? "VOICE OFF" : "VOICE ON"}
        </button>
        {voiceNote && <span className="text-xs text-warn">{voiceNote}</span>}
        <span className="label-mono ml-auto">Illustrative replay · no data sent</span>
      </div>
    </div>
  );
}

function Comment({ who, children }: { who: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 h-7 w-7 shrink-0 rounded-full bg-gradient-to-br from-panel to-[#0c111b] ring-1 ring-line" />
      <div>
        <p className="font-mono text-[11px] text-mist">@{who}</p>
        <p className="text-ink/90">{children}</p>
      </div>
    </li>
  );
}
