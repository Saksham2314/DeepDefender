"use client";

import { Check, Download, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

/** Served by this site (same origin: no third-party redirects to get blocked). */
const ZIP = "/downloads/cdd-extension.zip";
const INFO = "/downloads/extension.json";
/** Backup if the site's copy cannot be fetched. */
const RELEASES = "https://github.com/Saksham2314/DeepDefender/releases/latest";

interface Info {
  version: string;
  bytes: number;
}

export function ExtensionDownload({ compact = false }: { compact?: boolean }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(INFO, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !cancelled && j && setInfo(j))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const name = `cdd-extension-${info?.version ?? "latest"}.zip`;

  return (
    <div>
      <a
        href={ZIP}
        download={name}
        onClick={() => setStarted(true)}
        className="inline-flex items-center gap-2 rounded-[3px] border border-cyan/50 bg-cyan/10 px-4 py-2.5 font-mono text-xs uppercase tracking-[0.18em] text-ink hover:bg-cyan/20"
      >
        <Download className="h-3.5 w-3.5" /> Download extension
        {info && (
          <span className="normal-case tracking-normal text-mist">
            v{info.version} · {(info.bytes / 1e6).toFixed(1)} MB
          </span>
        )}
      </a>

      <p role="status" aria-live="polite" className="mt-3 min-h-5 text-sm text-mist">
        {started ? (
          <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <Check className="h-4 w-4 text-safe" />
            Download started. It appears in your browser&apos;s downloads (Ctrl+J). Nothing happened?{" "}
            <a href={RELEASES} target="_blank" rel="noopener noreferrer" className="text-cyan underline underline-offset-2 hover:text-ink">
              Get it from GitHub instead
            </a>
          </span>
        ) : (
          <>
            Chrome, Edge, Brave and other Chromium browsers.{" "}
            <a href={RELEASES} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-cyan underline underline-offset-2 hover:text-ink">
              Backup download <ExternalLink className="h-3 w-3" />
            </a>
          </>
        )}
      </p>

      {!compact && (
        <ol className="mt-6 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-mist">
          <li>Unzip it into a folder you will keep (Chrome loads it from there).</li>
          <li>
            Open <code className="font-mono text-ink">chrome://extensions</code> and turn on <span className="text-ink">Developer mode</span>.
          </li>
          <li>
            Click <span className="text-ink">Load unpacked</span> and choose the unzipped folder (the one containing{" "}
            <code className="font-mono text-ink">manifest.json</code>).
          </li>
          <li>Pin CDD, open its popup and sign in with your CDD account.</li>
          <li>
            Updating: unzip over the same folder, then click the reload icon on the CDD card in{" "}
            <code className="font-mono text-ink">chrome://extensions</code>.
          </li>
        </ol>
      )}
    </div>
  );
}
