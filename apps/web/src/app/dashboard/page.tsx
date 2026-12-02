"use client";

import { Activity, Globe, Puzzle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { DistributionRing, TrendChart } from "@/components/ui/charts";
import { EmptyState, ErrorNote, fmt, fmtDate, Panel, Skeleton, Stat } from "@/components/ui/primitives";
import { cdd } from "@/lib/api";
import { useApi } from "@/lib/useApi";

export default function OverviewPage() {
  const [days, setDays] = useState(14);
  const overview = useApi(() => cdd.overview(days), [days]);
  const recent = useApi(() => cdd.history(5, 0), []);
  const o = overview.data;
  const hasData = !!o && o.protection_sessions > 0;

  return (
    <>
      <PageHeader
        title="Overview"
        description="What CDD did on your behalf. Every figure below comes from your own protection sessions."
        icon={<Activity className="h-3.5 w-3.5" />}
        action={
          <div className="flex gap-1 rounded-[4px] border border-line p-1" role="group" aria-label="Time range">
            {[7, 14, 30].map((d) => (
              <button key={d} onClick={() => setDays(d)} aria-pressed={days === d}
                className={`rounded-[3px] px-3 py-1 font-mono text-[11px] ${days === d ? "bg-pulse/20 text-ink" : "text-mist hover:text-ink"}`}>
                {d}D
              </button>
            ))}
          </div>
        }
      />

      {overview.error && <ErrorNote message={overview.error.message} code={overview.error.code} />}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {overview.loading && !o ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[118px]" />)
        ) : o ? (
          <>
            <Stat label="Protected websites" value={fmt(o.protected_websites)} />
            <Stat label="Protection sessions" value={fmt(o.protection_sessions)} />
            <Stat label="OAG detected / concealed" value={`${fmt(o.totals.oag)} / ${fmt(o.oag_concealed)}`} tone="threat" hint="Offensive / abusive" />
            <Stat label="CAG identified / revealed" value={`${fmt(o.totals.cag)} / ${fmt(o.cag_revealed)}`} tone="warn" hint="Contextual / ambiguous: not confirmed harmful" />
          </>
        ) : null}
      </div>

      {o && (
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Stat label="NAG processed" value={fmt(o.totals.nag)} tone="safe" hint="Left untouched" />
          <Stat
            label="Current engine"
            value={<span className="text-xl">{o.current_engine.name}</span>}
            hint={o.current_engine.status === "active" ? `Active · ${o.current_engine.model}` : o.current_engine.status === "offline" ? "Offline right now · Claude is protecting you meanwhile" : "Not configured on the server"}
            tone={o.current_engine.status === "active" ? "cyan" : "warn"}
          />
          <Stat
            label="Extension"
            value={<span className="text-xl">{o.extension_connected ? "Connected" : "Not connected"}</span>}
            hint={o.extension_connected ? "Seen in the last 10 minutes" : "Install and sign in to the extension"}
            tone={o.extension_connected ? "safe" : undefined}
          />
        </div>
      )}

      {o && !hasData ? (
        <Panel className="mt-6">
          <EmptyState icon={<ShieldCheck className="h-5 w-5" />} title="No protection sessions yet">
            Charts appear once the CDD extension protects its first page. Until then, try any text in the{" "}
            <Link href="/dashboard/lab" className="text-cyan underline underline-offset-2 hover:text-ink">Detection Laboratory</Link> or{" "}
            <Link href="/dashboard/extension" className="text-cyan underline underline-offset-2 hover:text-ink">connect the extension</Link>.
          </EmptyState>
        </Panel>
      ) : o ? (
        <div className="mt-6 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
          <Panel title={`Detection trend · last ${days} days`}>
            <TrendChart data={o.daily} />
          </Panel>
          <Panel title="Class distribution">
            <DistributionRing counts={o.totals} />
            <p className="mt-4 text-xs leading-relaxed text-mist">
              NAG and CAG are not confirmed harmful content. Only OAG is treated as abusive.
            </p>
          </Panel>
        </div>
      ) : null}

      {hasData && (
        <Panel title="Recent protection sessions" className="mt-6" action={<Link href="/dashboard/history" className="text-xs text-cyan hover:underline">View all</Link>}>
          {recent.data?.items.length ? (
            <ul className="divide-y divide-line">
              {recent.data.items.map((s) => (
                <li key={s.id}>
                  <Link href={`/dashboard/history/${s.id}`} className="flex items-center justify-between gap-4 py-3 hover:text-cyan">
                    <span className="flex items-center gap-3"><Globe className="h-4 w-4 text-mist" /> {s.website}</span>
                    <span className="flex items-center gap-4 font-mono text-[11px] text-mist">
                      <span className="text-threat">{s.counts.oag} OAG</span>
                      <span className="text-warn">{s.counts.cag} CAG</span>
                      <span className="hidden sm:inline">{fmtDate(s.started_at)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Puzzle className="h-5 w-5" />} title="No sessions" />
          )}
        </Panel>
      )}
    </>
  );
}
