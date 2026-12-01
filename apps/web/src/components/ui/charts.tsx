"use client";

import type { ClassCounts, DailyPoint } from "@cdd/shared-types";

const COLORS = { oag: "#EF4444", cag: "#F59E0B", nag: "#22C55E" } as const;

/** Stacked daily bars (OAG / CAG / NAG). Plain SVG, no chart dependency. */
export function TrendChart({ data }: { data: DailyPoint[] }) {
  const W = 720;
  const H = 200;
  const pad = { l: 34, r: 8, t: 10, b: 24 };
  const max = Math.max(1, ...data.map((d) => d.nag + d.cag + d.oag));
  const bw = (W - pad.l - pad.r) / Math.max(1, data.length);
  const y = (v: number) => ((H - pad.t - pad.b) * v) / max;
  const ticks = [0, Math.ceil(max / 2), max];

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Detections per day by class">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={H - pad.b - y(t)} y2={H - pad.b - y(t)} stroke="rgba(148,163,184,0.12)" />
            <text x={pad.l - 8} y={H - pad.b - y(t) + 3} textAnchor="end" className="fill-mist font-mono text-[10px]">{t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * bw + bw * 0.2;
          const w = bw * 0.6;
          let base = H - pad.b;
          const parts: [keyof typeof COLORS, number][] = [["nag", d.nag], ["cag", d.cag], ["oag", d.oag]];
          return (
            <g key={d.date}>
              <title>{`${d.date}: ${d.oag} OAG · ${d.cag} CAG · ${d.nag} NAG`}</title>
              {parts.map(([k, v]) => {
                const h = y(v);
                base -= h;
                return v > 0 ? <rect key={k} x={x} y={base} width={w} height={h} fill={COLORS[k]} opacity={k === "nag" ? 0.55 : 0.85} /> : null;
              })}
              {(i % Math.ceil(data.length / 7) === 0 || i === data.length - 1) && (
                <text x={x + w / 2} y={H - 6} textAnchor="middle" className="fill-mist font-mono text-[10px]">
                  {d.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <Legend />
    </figure>
  );
}

export function Legend() {
  return (
    <figcaption className="mt-3 flex flex-wrap gap-4 font-mono text-[10px] tracking-[0.14em] text-mist">
      <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-threat" /> OAG</span>
      <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-warn" /> CAG</span>
      <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-safe/60" /> NAG</span>
    </figcaption>
  );
}

/** Class distribution ring. */
export function DistributionRing({ counts }: { counts: ClassCounts }) {
  const total = counts.nag + counts.cag + counts.oag;
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const segs = (["oag", "cag", "nag"] as const).map((k) => {
    const frac = total ? counts[k] / total : 0;
    const seg = { k, len: frac * c, off: offset };
    offset += frac * c;
    return seg;
  });
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 140 140" className="h-36 w-36 -rotate-90" role="img" aria-label="Class distribution">
        <circle cx="70" cy="70" r={r} fill="none" stroke="rgba(148,163,184,0.12)" strokeWidth="12" />
        {total > 0 &&
          segs.map((s) => (
            <circle key={s.k} cx="70" cy="70" r={r} fill="none" stroke={COLORS[s.k]} strokeOpacity={s.k === "nag" ? 0.6 : 0.9}
              strokeWidth="12" strokeDasharray={`${s.len} ${c - s.len}`} strokeDashoffset={-s.off} />
          ))}
      </svg>
      <dl className="space-y-2 text-sm">
        {(["oag", "cag", "nag"] as const).map((k) => (
          <div key={k} className="flex items-center gap-3">
            <dt className="w-10 font-mono text-[11px] uppercase tracking-widest" style={{ color: COLORS[k] }}>{k}</dt>
            <dd className="tabular-nums text-ink">
              {counts[k]} <span className="text-mist">{total ? `· ${Math.round((counts[k] / total) * 100)}%` : ""}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
