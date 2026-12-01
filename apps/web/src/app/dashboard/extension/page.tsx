"use client";

import { CheckCircle2, CircleDashed, Download, Puzzle, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { Button, EmptyState, ErrorNote, fmtDate, Panel, Skeleton } from "@/components/ui/primitives";
import { cdd } from "@/lib/api";
import { useApi } from "@/lib/useApi";

export default function ExtensionPage() {
  const st = useApi(() => cdd.extensionStatus(), []);
  const s = st.data;

  return (
    <>
      <PageHeader title="Extension" description="The active protection layer in your browser. Devices sign in with your CDD account; no API key ever leaves the server." icon={<Puzzle className="h-3.5 w-3.5" />} />
      {st.error && <ErrorNote message={st.error.message} code={st.error.code} />}

      <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
        <Panel title="Connection">
          {st.loading && !s ? (
            <Skeleton className="h-24" />
          ) : s ? (
            <div className="flex items-start gap-4">
              {s.connected ? <CheckCircle2 className="h-6 w-6 text-safe" /> : <CircleDashed className="h-6 w-6 text-mist" />}
              <div>
                <p className="font-display text-xl">{s.connected ? "Connected" : "Not connected"}</p>
                <p className="mt-1 text-sm text-mist">
                  {s.connected ? "A device reported in within the last 10 minutes." : "No device has checked in recently."} Engine:{" "}
                  <span className="text-ink">{s.engine.name}</span> ({s.engine.status === "active" ? "active" : "not configured"}).
                </p>
              </div>
            </div>
          ) : null}
        </Panel>

        <Panel title="Install">
          <a
            href="https://github.com/Saksham2314/DeepDefender/releases/latest/download/cdd-extension.zip"
            className="mb-4 inline-flex items-center gap-2 rounded-[3px] border border-cyan/50 bg-cyan/10 px-4 py-2 font-mono text-xs uppercase tracking-[0.18em] text-ink hover:bg-cyan/20"
          >
            <Download className="h-3.5 w-3.5" /> Download extension (.zip)
          </a>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-mist">
            <li>Unzip it into a folder you will keep (Chrome loads it from there).</li>
            <li>Open <code className="font-mono text-ink">chrome://extensions</code> and enable <span className="text-ink">Developer mode</span>.</li>
            <li>Click <span className="text-ink">Load unpacked</span> and choose the unzipped folder (the one containing <code className="font-mono text-ink">manifest.json</code>).</li>
            <li>Pin CDD, open its popup, sign in with this account, and it registers itself here.</li>
          </ol>
        </Panel>
      </div>

      <Panel title="Registered devices" className="mt-6">
        {!s?.devices.length ? (
          <EmptyState icon={<Puzzle className="h-5 w-5" />} title="No devices yet" />
        ) : (
          <ul className="divide-y divide-line">
            {s.devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-ink">{d.name}</p>
                  <p className="label-mono mt-1">{d.browser} · v{d.extension_version} · last seen {fmtDate(d.last_seen_at)}</p>
                </div>
                <Button variant="danger" onClick={async () => { await cdd.removeDevice(d.id); await st.reload(); }}>
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
