import Link from "next/link";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <defs>
          <linearGradient id="cdd-logo" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#38bdf8" />
            <stop offset="1" stopColor="#3b82f6" />
          </linearGradient>
        </defs>
        <path d="M16 2 L28 7 V15 C28 22.5 22.8 28 16 30 C9.2 28 4 22.5 4 15 V7 Z" fill="none" stroke="url(#cdd-logo)" strokeWidth="1.6" />
        <path d="M16 7 L23 10 V15 C23 19.4 20 22.8 16 24 C12 22.8 9 19.4 9 15 V10 Z" fill="#3b82f6" fillOpacity="0.14" stroke="#38bdf8" strokeOpacity="0.5" strokeWidth="1" />
        <circle cx="13" cy="15" r="1.2" fill="#f5c451" />
        <circle cx="19" cy="15" r="1.2" fill="#f5c451" />
      </svg>
      <span className="whitespace-nowrap font-display text-[14px] font-semibold tracking-tight text-ink sm:text-[15px]">
        CodeMix <span className="text-cyan">DeepDefender</span>
      </span>
    </span>
  );
}

export function ChapterLabel({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <p className="label-mono reveal flex items-center gap-3">
      <span className="text-cyan">{n}</span>
      <span className="h-px w-10 bg-line-strong" />
      <span>{children}</span>
    </p>
  );
}

export function CtaPrimary({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="group relative inline-flex items-center gap-3 overflow-hidden rounded-[4px] border border-pulse/60 bg-pulse/15 px-6 py-3.5 font-mono text-[12px] font-semibold tracking-[0.2em] text-ink transition hover:border-cyan hover:bg-pulse/25"
    >
      <span className="absolute inset-y-0 left-0 w-[2px] bg-cyan" />
      {children}
      <span aria-hidden className="transition group-hover:translate-x-0.5">→</span>
    </Link>
  );
}

export function CtaGhost({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      className="inline-flex items-center gap-3 rounded-[4px] border border-line-strong px-6 py-3.5 font-mono text-[12px] font-semibold tracking-[0.2em] text-mist transition hover:border-ink/40 hover:text-ink"
    >
      {children}
    </a>
  );
}
