"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Activity, Brain, Eye, Fingerprint, Layers, Lock, ScanLine, ShieldCheck } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Guardian, TAGLINE } from "@/components/guardian/Guardian";
import { detectTier, usePrefersReducedMotion, type DeviceTier } from "@/lib/motion";
import { ExtensionDemo } from "./ExtensionDemo";
import { sceneState } from "./sceneState";
import { TreatmentDemo } from "./TreatmentDemo";
import { ChapterLabel, CtaGhost, CtaPrimary, Logo } from "./ui";

const noopSubscribe = () => () => {};

const HeroScene = dynamic(() => import("./scene/HeroScene"), { ssr: false, loading: () => null });

const STREAM = [
  ["gaurav_99", "ye video toh next level hai bhai 🔥", "calm"],
  ["anon_4421", "▓▒░█ ▒▓ tu ▓░█▒ hai, ghar ja", "hot"],
  ["priya.codes", "kal ka lecture kahan milega?", "calm"],
  ["user_8812", "wah modiji wah, ab toh 15 lakh pakka 🙃", "warm"],
  ["kabir", "thank you for the honest review", "calm"],
  ["troll_king", "in ▓█▒░ logon ko ▒▓░█ se nikalo", "hot"],
  ["sana_m", "background music ka naam kya hai?", "calm"],
  ["rk_fan", "itna talent kahan se laate ho, sach me 😂", "warm"],
  ["dev.r", "full support from Pune 💯", "calm"],
  ["x_hater", "tera ▒▓█ ░▒ address mil gaya ▓█", "hot"],
] as const;

export function LandingPage() {
  const reduced = usePrefersReducedMotion();
  const tier = useSyncExternalStore<DeviceTier | null>(noopSubscribe, detectTier, () => null);
  const root = useRef<HTMLDivElement>(null);


  // Pointer -> scene parallax (no React re-renders).
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      sceneState.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      sceneState.pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  // Scroll storytelling.
  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    // Text animations follow wall-clock time, so a busy GPU (slow frames)
    // can never leave copy stuck at its hidden starting state.
    gsap.ticker.lagSmoothing(0);
    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>("[data-chapter]").forEach((sec) => {
        const n = Number(sec.dataset.chapter);
        ScrollTrigger.create({
          trigger: sec,
          start: "top 55%",
          end: "bottom 45%",
          onToggle: (self) => self.isActive && (sceneState.chapter = n),
        });
      });
      ScrollTrigger.create({
        start: 0,
        end: "max",
        onUpdate: (self) => (sceneState.progress = self.progress),
      });
      if (!reduced) {
        gsap.from(".hero-line", { yPercent: 110, opacity: 0, duration: 1.2, ease: "expo.out", stagger: 0.12, delay: 0.2 });
        gsap.from(".hero-fade", { opacity: 0, y: 16, duration: 1, ease: "power3.out", stagger: 0.1, delay: 0.75 });
        gsap.utils.toArray<HTMLElement>(".reveal").forEach((el) => {
          gsap.from(el, {
            opacity: 0,
            y: 36,
            duration: 1,
            ease: "power3.out",
            scrollTrigger: { trigger: el, start: "top 85%", once: true },
          });
        });
        gsap.utils.toArray<HTMLElement>(".stream-row").forEach((el, i) => {
          gsap.from(el, {
            opacity: 0,
            x: i % 2 ? 40 : -40,
            duration: 0.8,
            ease: "power2.out",
            scrollTrigger: { trigger: el, start: "top 90%", once: true },
          });
        });
      }
    }, root);
    // Safety net: whatever happens to the render loop, hero copy is visible after 3s.
    const safety = window.setTimeout(() => {
      root.current?.querySelectorAll<HTMLElement>(".hero-line, .hero-fade").forEach((el) => {
        if (getComputedStyle(el).opacity !== "1") gsap.set(el, { clearProps: "all" });
      });
    }, 3000);
    return () => {
      window.clearTimeout(safety);
      ctx.revert();
    };
  }, [reduced]);

  return (
    <div ref={root} className="relative">
      {/* persistent 3D environment */}
      <div className="fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,#10203a_0%,#080b12_60%)]" />
        {tier && <HeroScene tier={tier} reducedMotion={reduced} />}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(8,11,18,0.85)_100%)]" />
        {/* readability falloff behind left-aligned copy */}
        <div className="pointer-events-none absolute inset-y-0 left-0 hidden w-[62%] bg-gradient-to-r from-void/80 via-void/45 to-transparent lg:block" />
        {/* narrow / portrait screens: copy spans the width, so mute the whole scene */}
        <div className="pointer-events-none absolute inset-0 bg-void/60 lg:hidden" />
      </div>
      <div className="grain pointer-events-none fixed inset-0 z-[1]" />

      <Nav />

      <main className="relative z-10">
        {/* HERO ---------------------------------------------------------------- */}
        <section data-chapter="0" className="relative flex min-h-[100svh] flex-col px-6 pb-8 pt-24 sm:px-10 lg:px-16">
          <div className="pointer-events-none hidden justify-between pt-4 sm:flex">
            <span className="label-mono hero-fade flex items-center gap-2">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-safe opacity-60 motion-reduce:animate-none" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-safe" />
              </span>
              sys / protection layer · online
            </span>
            <span className="label-mono hero-fade">engine · claude intelligence</span>
          </div>
          <div className="my-auto max-w-[min(56rem,58vw)] py-12 max-lg:max-w-4xl [@media(max-height:760px)]:py-6">
            <p className="label-mono hero-fade mb-6 text-cyan [@media(max-height:760px)]:hidden">CodeMix DeepDefender</p>
            <h1 className="font-display text-[clamp(2.4rem,min(5.6vw,9vh),5.2rem)] font-semibold leading-[0.98] tracking-[-0.035em] [text-shadow:0_2px_30px_rgba(8,11,18,0.7)]">
              <span className="block overflow-hidden"><span className="hero-line block">The internet is unfiltered,</span></span>
              <span className="block overflow-hidden"><span className="hero-line block text-mist">but your experience</span></span>
              <span className="block overflow-hidden"><span className="hero-line block">doesn&apos;t have to be.</span></span>
            </h1>
            <p className="hero-fade mt-8 max-w-xl text-[17px] leading-relaxed text-mist [@media(max-height:760px)]:mt-5">
              An intelligent AI-powered protection layer that understands harmful language, detects contextual abuse,
              and gives you control over your digital experience.
            </p>
            <div className="hero-fade mt-10 flex flex-wrap gap-4 [@media(max-height:760px)]:mt-7">
              <CtaPrimary href="/dashboard">ENTER COMMAND CENTER</CtaPrimary>
              <CtaGhost href="#protection">EXPLORE PROTECTION</CtaGhost>
            </div>
          </div>
          <div className="pointer-events-none flex items-end justify-between border-t border-line/60 pt-5">
            <div className="hero-fade hidden gap-10 sm:flex">
              <Meta k="classes" v="NAG · CAG · OAG" />
              <Meta k="language" v="Hindi-English code-mixed" />
              <Meta k="principle" v="Protect, don't silence" />
            </div>
            <span className="label-mono hero-fade text-ink/80">scroll ↓</span>
          </div>
        </section>

        {/* 01 THE UNFILTERED INTERNET ----------------------------------------- */}
        <section data-chapter="1" className="relative px-6 py-32 sm:px-10 lg:px-16">
          <div className="grid items-center gap-14 lg:grid-cols-[1fr_1.1fr]">
            <div className="max-w-xl">
              <ChapterLabel n="01">The unfiltered internet</ChapterLabel>
              <h2 className="reveal mt-6 font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
                Every feed is a firehose.
              </h2>
              <p className="reveal mt-6 text-lg leading-relaxed text-mist">
                Millions of comments a minute, in Hindi, English, and everything in between. Most are warm. Some are
                cruel. In code-mixed language, keyword filters miss the cruelty and flag the warmth.
              </p>
            </div>
            <div className="panel reveal relative overflow-hidden p-5 font-mono text-[13px]" aria-label="Illustration of an unfiltered comment stream">
              <div className="mb-3 flex justify-between">
                <span className="label-mono">live stream · unfiltered</span>
                <span className="label-mono text-threat">● raw</span>
              </div>
              <ul className="space-y-2.5">
                {STREAM.map(([who, text, kind], i) => (
                  <li key={i} className="stream-row flex gap-3">
                    <span className="w-24 shrink-0 truncate text-mist/70">@{who}</span>
                    <span
                      className={
                        kind === "hot" ? "text-threat [text-shadow:2px_0_rgba(56,189,248,0.5),-2px_0_rgba(239,68,68,0.6)]" : kind === "warm" ? "text-warn/90" : "text-ink/80"
                      }
                    >
                      {text}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-deep to-transparent" />
            </div>
          </div>
        </section>

        {/* 02 THE PROTECTION LAYER ------------------------------------------- */}
        <section id="protection" data-chapter="2" className="relative flex min-h-[110vh] items-center px-6 py-32 sm:px-10 lg:px-16">
          <div className="mx-auto max-w-3xl text-center [text-shadow:0_2px_28px_rgba(8,11,18,0.95)]">
            <div className="flex justify-center"><ChapterLabel n="02">The protection layer</ChapterLabel></div>
            <h2 className="reveal mt-6 font-display text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
              A shield that reads <span className="text-cyan">before</span> you do.
            </h2>
            <p className="reveal mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-mist">
              CDD sits between the page and your eyes. It reads every visible comment, understands it in context, and
              neutralises only what is genuinely abusive. The page keeps working; you keep control.
            </p>
            <div className="mt-14 grid gap-4 text-left sm:grid-cols-3">
              <Feature icon={<ScanLine className="h-5 w-5" />} title="Reads the page" body="Visible text from the DOM, with an OCR fallback for text inside images." />
              <Feature icon={<ShieldCheck className="h-5 w-5" />} title="Conceals precisely" body="Only the abusive words, never whole posts or pages." />
              <Feature icon={<Eye className="h-5 w-5" />} title="Always reversible" body="Every treatment can be revealed. Nothing is deleted." />
            </div>
          </div>
        </section>

        {/* 03 INTELLIGENCE --------------------------------------------------- */}
        <section data-chapter="3" className="relative px-6 py-32 sm:px-10 lg:px-16">
          <div className="max-w-2xl">
            <ChapterLabel n="03">Intelligence behind CDD</ChapterLabel>
            <h2 className="reveal mt-6 font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Context, not keywords.
            </h2>
            <p className="reveal mt-6 text-lg leading-relaxed text-mist">
              “Mera kutta bahut cute hai” is not an insult. “Waqt sabka aata hai, yaad rakhna” might be a threat. CDD&apos;s
              detection engine is powered by Anthropic Claude, which weighs intent, target and context across
              Hinglish, Roman and Devanagari script.
            </p>
          </div>
          <ol className="mt-14 grid max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Step n="01" icon={<Layers className="h-4 w-4" />} title="Extract" body="Visible text nodes batched from the page, with private fields excluded." />
            <Step n="02" icon={<Brain className="h-4 w-4" />} title="Understand" body="Claude classifies each segment as NAG, CAG or OAG under CDD's moderation policy." />
            <Step n="03" icon={<Fingerprint className="h-4 w-4" />} title="Validate" body="Every flagged span is located in the original text. Nothing is guessed." />
            <Step n="04" icon={<Activity className="h-4 w-4" />} title="Render" body="The treatment you chose is applied to the exact words, then logged as counts only." />
          </ol>
          <p className="reveal label-mono mt-8">Plus DeepDefender&apos;s own trained ensemble · XLM-R · IndicBERT · mBERT · native &amp; hybrid modes</p>
        </section>

        {/* 04 CLASSES -------------------------------------------------------- */}
        <section data-chapter="4" className="relative px-6 py-32 sm:px-10 lg:px-16">
          <div className="max-w-2xl">
            <ChapterLabel n="04">Intelligent content protection</ChapterLabel>
            <h2 className="reveal mt-6 font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Three classes. Three responses.
            </h2>
            <p className="reveal mt-6 text-lg leading-relaxed text-mist">
              Criticism, humour and disagreement are not abuse. CDD answers each class differently, and your visual
              preferences never change what the AI decided.
            </p>
          </div>
          <div className="mt-14 max-w-6xl">
            <TreatmentDemo />
          </div>
        </section>

        {/* 05 EXTENSION ------------------------------------------------------ */}
        <section data-chapter="5" className="relative px-6 py-32 sm:px-10 lg:px-16">
          <div className="grid items-center gap-14 lg:grid-cols-[0.9fr_1.1fr]">
            <div className="max-w-xl">
              <ChapterLabel n="05">Real-time browser protection</ChapterLabel>
              <h2 className="reveal mt-6 font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
                The guardian goes where you go.
              </h2>
              <p className="reveal mt-6 text-lg leading-relaxed text-mist">
                The CDD Chrome extension wakes on every page you choose to protect. While the guardian appears, detection
                is already running underneath, and abusive language is neutralised in place.
              </p>
              <ul className="reveal mt-8 space-y-3 text-[15px] text-mist">
                <li className="flex gap-3"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-cyan" /> Never reads passwords, forms, or text you are typing.</li>
                <li className="flex gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan" /> Your API key is never in the extension. Detection runs through your CDD account.</li>
                <li className="flex gap-3"><Eye className="mt-0.5 h-4 w-4 shrink-0 text-cyan" /> Mute, skip, or turn off the guardian at any time.</li>
              </ul>
            </div>
            <ExtensionDemo />
          </div>
        </section>

        {/* 06 COMMAND CENTER ------------------------------------------------- */}
        <section data-chapter="6" className="relative px-6 py-32 sm:px-10 lg:px-16">
          <div className="max-w-2xl">
            <ChapterLabel n="06">Command center</ChapterLabel>
            <h2 className="reveal mt-6 font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Your protection, measured.
            </h2>
            <p className="reveal mt-6 text-lg leading-relaxed text-mist">
              A personal dashboard for what CDD did on your behalf: sessions, websites, class distributions, and a
              detection laboratory to test any text yourself. Counts only: CDD never stores the pages you read.
            </p>
          </div>
          <CommandPreview />
        </section>

        {/* 07 FINAL CTA ------------------------------------------------------ */}
        <section data-chapter="7" className="relative flex min-h-[100svh] flex-col items-center justify-center px-6 py-32 text-center">
          <Guardian still className="reveal w-44 sm:w-52" />
          <h2 className="reveal mt-10 max-w-4xl text-balance font-display [text-shadow:0_2px_28px_rgba(8,11,18,0.95)] text-[clamp(2rem,5vw,4.2rem)] font-semibold leading-[1.02] tracking-[-0.03em]">
            {TAGLINE}
          </h2>
          <p className="reveal mt-6 font-mono text-[12px] tracking-[0.24em] text-mist">PROTECT THE USER · NOT SILENCE THE INTERNET</p>
          <div className="reveal mt-10 flex flex-wrap justify-center gap-4">
            <CtaPrimary href="/register">CREATE YOUR ACCOUNT</CtaPrimary>
            <CtaGhost href="/download">GET THE EXTENSION</CtaGhost>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-line px-6 py-10 sm:px-10 lg:px-16">
        <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
          <Logo />
          <p className="label-mono">Detection by Anthropic Claude and the CDD native ensemble</p>
        </div>
      </footer>
    </div>
  );
}

function Nav() {
  return (
    <header className="fixed inset-x-0 top-0 z-30 border-b border-transparent bg-gradient-to-b from-void/90 to-transparent px-6 py-4 sm:px-10 lg:px-16">
      <nav className="flex items-center justify-between" aria-label="Primary">
        <Link href="/" aria-label="CodeMix DeepDefender home"><Logo /></Link>
        <div className="flex items-center gap-6">
          <a href="#protection" className="hidden font-mono text-[11px] tracking-[0.2em] text-mist hover:text-ink md:inline">PROTECTION</a>
          <Link href="/download" className="hidden whitespace-nowrap font-mono text-[11px] tracking-[0.2em] text-mist hover:text-ink md:inline">GET THE EXTENSION</Link>
          <Link href="/login" className="hidden whitespace-nowrap font-mono text-[11px] tracking-[0.2em] text-mist hover:text-ink sm:inline">SIGN IN</Link>
          <Link href="/dashboard" className="whitespace-nowrap rounded-[4px] border border-line-strong px-3 py-2 font-mono text-[10px] tracking-[0.18em] text-ink hover:border-cyan sm:px-3.5 sm:text-[11px] sm:tracking-[0.2em]">
            COMMAND CENTER
          </Link>
        </div>
      </nav>
    </header>
  );
}

function Meta({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <p className="label-mono">{k}</p>
      <p className="mt-1 font-mono text-[12px] text-ink/80">{v}</p>
    </div>
  );
}

function Feature({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="panel reveal p-5">
      <div className="text-cyan">{icon}</div>
      <h3 className="mt-4 font-display font-medium">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-mist">{body}</p>
    </div>
  );
}

function Step({ n, icon, title, body }: { n: string; icon: React.ReactNode; title: string; body: string }) {
  return (
    <li className="panel reveal p-5">
      <div className="flex items-center justify-between text-cyan">
        {icon}
        <span className="label-mono">{n}</span>
      </div>
      <h3 className="mt-4 font-display font-medium">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-mist">{body}</p>
    </li>
  );
}

function CommandPreview() {
  const bars = [4, 7, 5, 9, 6, 11, 8, 13, 9, 12, 10, 14];
  return (
    <div className="reveal mt-14 max-w-5xl overflow-hidden rounded-md border border-line-strong bg-deep/90 backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <span className="label-mono">command center / overview</span>
        <span className="rounded-[3px] border border-warn/50 px-2 py-0.5 font-mono text-[10px] tracking-widest text-warn">ILLUSTRATIVE PREVIEW · NOT REAL DATA</span>
      </div>
      <div className="grid gap-px bg-line sm:grid-cols-4">
        {[
          ["Protected websites", "—"],
          ["OAG concealed", "—"],
          ["CAG identified", "—"],
          ["Engine", "Claude"],
        ].map(([k, v]) => (
          <div key={k} className="bg-deep p-5">
            <p className="label-mono">{k}</p>
            <p className="mt-2 font-display text-2xl">{v}</p>
          </div>
        ))}
      </div>
      <div className="flex h-40 items-end gap-2 p-5" aria-hidden>
        {bars.map((h, i) => (
          <div key={i} className="flex flex-1 flex-col justify-end gap-0.5">
            <div className="rounded-[1px] bg-threat/70" style={{ height: `${h * 1.6}px` }} />
            <div className="rounded-[1px] bg-warn/60" style={{ height: `${h * 2.4}px` }} />
            <div className="rounded-[1px] bg-safe/50" style={{ height: `${h * 3}px` }} />
          </div>
        ))}
      </div>
    </div>
  );
}
