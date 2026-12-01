"use client";

import { History, ScanText, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { Button, EmptyState, ErrorNote, fmtDate, Panel, Skeleton } from "@/components/ui/primitives";
import { cdd } from "@/lib/api";
import { useApi } from "@/lib/useApi";

const PAGE = 20;

export default function HistoryPage() {
  const [offset, setOffset] = useState(0);
  const page = useApi(() => cdd.history(PAGE, offset), [offset]);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function eraseAll() {
    setDeleting(true);
    try {
      await cdd.deleteHistory();
      setConfirming(false);
      setOffset(0);
      await page.reload();
    } finally {
      setDeleting(false);
    }
  }

  const d = page.data;
  return (
    <>
      <PageHeader
        title="Protection History"
        description="Every page the extension protected. CDD keeps counts and timings, never the text you read."
        icon={<History className="h-3.5 w-3.5" />}
        action={
          confirming ? (
            <div className="flex items-center gap-2">
              <span className="text-sm text-mist">Erase all history and analytics?</span>
              <Button variant="danger" loading={deleting} onClick={eraseAll}>Erase</Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            </div>
          ) : (
            <Button variant="ghost" onClick={() => setConfirming(true)} disabled={!d?.total}>
              <Trash2 className="h-3.5 w-3.5" /> Delete history
            </Button>
          )
        }
      />
      {page.error && <ErrorNote message={page.error.message} code={page.error.code} />}
      <Panel>
        {page.loading && !d ? (
          <Skeleton className="h-64" />
        ) : !d?.items.length ? (
          <EmptyState icon={<ScanText className="h-5 w-5" />} title="Nothing here yet">
            Sessions appear when the CDD extension protects a page while you are signed in.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="label-mono">
                <tr className="[&>th]:pb-3 [&>th]:font-normal">
                  <th>Website</th><th>Started</th><th>OAG</th><th>Concealed</th><th>CAG</th><th>NAG</th><th>Source</th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((s) => (
                  <tr key={s.id} className="border-t border-line hover:bg-panel/40">
                    <td className="py-3"><Link href={`/dashboard/history/${s.id}`} className="text-ink hover:text-cyan">{s.website}</Link></td>
                    <td className="text-mist">{fmtDate(s.started_at)}</td>
                    <td className="tabular-nums text-threat">{s.counts.oag}</td>
                    <td className="tabular-nums">{s.oag_concealed}</td>
                    <td className="tabular-nums text-warn">{s.counts.cag}</td>
                    <td className="tabular-nums text-mist">{s.counts.nag}</td>
                    <td className="font-mono text-[11px] text-mist">{s.ocr_used ? "DOM + OCR" : "DOM"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex items-center justify-between">
              <span className="label-mono">{offset + 1}–{Math.min(offset + PAGE, d.total)} of {d.total}</span>
              <div className="flex gap-2">
                <Button variant="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Prev</Button>
                <Button variant="ghost" disabled={offset + PAGE >= d.total} onClick={() => setOffset(offset + PAGE)}>Next</Button>
              </div>
            </div>
          </div>
        )}
      </Panel>
    </>
  );
}
