"use client";

import { Globe } from "lucide-react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { EmptyState, ErrorNote, fmtDate, Panel, Skeleton } from "@/components/ui/primitives";
import { cdd } from "@/lib/api";
import { useApi } from "@/lib/useApi";

export default function AnalyticsPage() {
  const sites = useApi(() => cdd.websites(), []);
  const rows = sites.data ?? [];
  const max = Math.max(1, ...rows.map((r) => r.nag + r.cag + r.oag));

  return (
    <>
      <PageHeader title="Website Analytics" description="Where CDD protected you, and what it found on each site. Domains only: no paths or page content." icon={<Globe className="h-3.5 w-3.5" />} />
      {sites.error && <ErrorNote message={sites.error.message} code={sites.error.code} />}
      <Panel>
        {sites.loading && !sites.data ? (
          <Skeleton className="h-64" />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Globe className="h-5 w-5" />} title="No websites yet">
            Website statistics appear after the extension protects its first page.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              const total = r.nag + r.cag + r.oag;
              return (
                <li key={r.website} className="grid gap-3 py-4 md:grid-cols-[220px_1fr_auto] md:items-center">
                  <div>
                    <p className="text-ink">{r.website}</p>
                    <p className="label-mono mt-1">{r.sessions} session{r.sessions === 1 ? "" : "s"} · last {fmtDate(r.last_seen_at)}</p>
                  </div>
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-void" style={{ width: `${Math.max(6, (total / max) * 100)}%` }}
                    role="img" aria-label={`${r.oag} OAG, ${r.cag} CAG, ${r.nag} NAG`}>
                    <span className="bg-threat" style={{ width: `${(r.oag / Math.max(1, total)) * 100}%` }} />
                    <span className="bg-warn" style={{ width: `${(r.cag / Math.max(1, total)) * 100}%` }} />
                    <span className="bg-safe/60" style={{ width: `${(r.nag / Math.max(1, total)) * 100}%` }} />
                  </div>
                  <div className="flex gap-4 font-mono text-[11px] tabular-nums">
                    <span className="text-threat">{r.oag} OAG</span>
                    <span className="text-warn">{r.cag} CAG</span>
                    <span className="text-mist">{r.nag} NAG</span>
                    <span className="text-ink">{r.oag_concealed} concealed</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
