"use client";

import { ArrowLeft, History } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { ClassBadge, EmptyState, ErrorNote, fmtDate, Panel, Skeleton, Stat } from "@/components/ui/primitives";
import { cdd } from "@/lib/api";
import { useApi } from "@/lib/useApi";

function Detail() {
  const { id } = useParams<{ id: string }>();
  const s = useApi(() => cdd.historyDetail(id), [id]);
  const d = s.data;
  return (
    <>
      <Link href="/dashboard/history" className="mb-4 inline-flex items-center gap-2 text-sm text-mist hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Protection history
      </Link>
      <PageHeader title={d?.website ?? "Session"} description={d ? `Started ${fmtDate(d.started_at)}${d.ended_at ? ` · ended ${fmtDate(d.ended_at)}` : " · active"}` : undefined} icon={<History className="h-3.5 w-3.5" />} />
      {s.error && <ErrorNote message={s.error.message} code={s.error.code} />}
      {s.loading && !d && <Skeleton className="h-64" />}
      {d && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="OAG detected" value={d.counts.oag} tone="threat" />
            <Stat label="OAG concealed" value={d.oag_concealed} />
            <Stat label="CAG identified / revealed" value={`${d.counts.cag} / ${d.cag_revealed}`} tone="warn" />
            <Stat label="NAG processed" value={d.counts.nag} tone="safe" />
          </div>
          <Panel title="Detection events (metadata only)" className="mt-6">
            {d.events.length === 0 ? (
              <EmptyState icon={<History className="h-5 w-5" />} title="No stored events">
                Per-event history may be disabled in Settings. Session totals above are still kept.
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-sm">
                  <thead className="label-mono">
                    <tr className="[&>th]:pb-3 [&>th]:font-normal"><th>Time</th><th>Class</th><th>Reason</th><th>Spans</th><th>Length</th><th>Source</th></tr>
                  </thead>
                  <tbody>
                    {d.events.map((e) => (
                      <tr key={e.id} className="border-t border-line">
                        <td className="py-2.5 text-mist">{fmtDate(e.created_at)}</td>
                        <td><ClassBadge value={e.classification} /></td>
                        <td className="capitalize">{e.reasoning_category.replaceAll("_", " ")}</td>
                        <td className="tabular-nums">{e.span_count}</td>
                        <td className="tabular-nums text-mist">{e.text_length} ch</td>
                        <td className="font-mono text-[11px] text-mist">{e.source.replace("extension_", "")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </>
  );
}

export default function SessionPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <Detail />
    </Suspense>
  );
}
