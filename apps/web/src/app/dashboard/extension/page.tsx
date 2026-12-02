"use client";

import { CheckCircle2, CircleDashed, Puzzle, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { ExtensionDownload } from "@/components/extension/ExtensionDownload";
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
                  <span className="text-ink">{s.engine.name}</span> ({s.engine.status === "active" ? "active" : s.engine.status === "offline" ? "offline right now, Claude is used meanwhile" : "not configured"}).
                </p>
              </div>
            </div>
          ) : null}
        </Panel>

        <Panel title="Install">
          <ExtensionDownload />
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
