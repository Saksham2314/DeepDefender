"use client";

import type { Classification } from "@cdd/shared-types";
import { AlertTriangle, Loader2 } from "lucide-react";
import { forwardRef } from "react";

export const CLASS_META: Record<Classification, { label: string; color: string; text: string; action: string }> = {
  NAG: { label: "Non-abusive", color: "bg-safe", text: "text-safe", action: "No intervention" },
  CAG: { label: "Contextual / ambiguous", color: "bg-warn", text: "text-warn", action: "Translucent treatment" },
  OAG: { label: "Offensive / abusive", color: "bg-threat", text: "text-threat", action: "Glitch → blackout" },
};

export function ClassBadge({ value, size = "sm" }: { value: Classification; size?: "sm" | "lg" }) {
  const m = CLASS_META[value];
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-[3px] border border-current/40 font-mono font-semibold tracking-[0.16em] ${m.text} ${
        size === "lg" ? "px-3 py-1.5 text-sm" : "px-2 py-0.5 text-[10px]"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${m.color}`} />
      {value}
    </span>
  );
}

export function Button({
  children, variant = "primary", loading = false, className = "", ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger"; loading?: boolean }) {
  const styles = {
    primary: "border-pulse/60 bg-pulse/20 text-ink hover:border-cyan hover:bg-pulse/30",
    ghost: "border-line-strong text-mist hover:border-ink/40 hover:text-ink",
    danger: "border-threat/50 text-threat hover:bg-threat/10",
  }[variant];
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-[4px] border px-4 py-2.5 font-mono text-[11px] font-semibold tracking-[0.16em] uppercase transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }>(
  function Input({ label, hint, id, ...props }, ref) {
    const inputId = id ?? props.name;
    return (
      <label htmlFor={inputId} className="block">
        <span className="label-mono">{label}</span>
        <input
          ref={ref}
          id={inputId}
          {...props}
          className="mt-2 w-full rounded-[4px] border border-line-strong bg-void/70 px-3.5 py-2.5 text-[15px] text-ink outline-none transition placeholder:text-mist/50 focus:border-cyan/70"
        />
        {hint && <span className="mt-1.5 block text-xs text-mist">{hint}</span>}
      </label>
    );
  },
);

export function Panel({ title, action, children, className = "" }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between border-b border-line px-5 py-3.5">
          {title && <h2 className="label-mono text-ink/80">{title}</h2>}
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: "threat" | "warn" | "safe" | "cyan" }) {
  const toneCls = tone ? { threat: "text-threat", warn: "text-warn", safe: "text-safe", cyan: "text-cyan" }[tone] : "text-ink";
  return (
    <div className="panel p-5">
      <p className="label-mono">{label}</p>
      <p className={`mt-3 font-display text-3xl font-semibold tabular-nums ${toneCls}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-mist">{hint}</p>}
    </div>
  );
}

export function ErrorNote({ title = "Something went wrong", message, code }: { title?: string; message: string; code?: string }) {
  return (
    <div role="alert" className="flex gap-3 rounded-[4px] border border-threat/40 bg-threat/[0.06] p-4 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-threat" />
      <div>
        <p className="font-medium text-ink">{title}</p>
        <p className="mt-0.5 text-mist">{message}</p>
        {code && <p className="label-mono mt-2">code: {code}</p>}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-line-strong text-cyan">{icon}</div>
      <p className="mt-4 font-display text-lg">{title}</p>
      {children && <div className="mt-2 max-w-md text-sm leading-relaxed text-mist">{children}</div>}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-[4px] bg-panel/80 ${className}`} />;
}

export function Toggle({
  checked, onChange, label, description, disabled,
}: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start justify-between gap-6 py-4 ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <span>
        <span className="block text-[15px] text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-sm text-mist">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-1 h-5 w-9 shrink-0 rounded-full border transition ${checked ? "border-cyan/70 bg-pulse/50" : "border-line-strong bg-void"}`}
      >
        <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${checked ? "left-[18px] bg-cyan" : "left-0.5 bg-mist"}`} />
      </button>
    </label>
  );
}

export const fmt = (n: number) => new Intl.NumberFormat("en-IN").format(n);
export const fmtDate = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "—";
