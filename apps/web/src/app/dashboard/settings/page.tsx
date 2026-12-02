"use client";

import type { EngineInfo, MaskingMode, UserSettings, UserSettingsPatch } from "@cdd/shared-types";
import { Check, Cpu, Settings } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { MaskedSpan } from "@/components/treatments/Masked";
import { Button, ErrorNote, Panel, Skeleton, Toggle } from "@/components/ui/primitives";
import { ApiError, cdd } from "@/lib/api";
import { useApi } from "@/lib/useApi";

export default function SettingsPage() {
  const s = useApi(() => cdd.settings(), []);
  const engines = useApi(() => cdd.engines(), []);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [domain, setDomain] = useState("");

  async function update(patch: UserSettingsPatch, key = Object.keys(patch)[0]) {
    if (!s.data) return;
    const prev = s.data;
    s.setData({ ...prev, ...patch } as UserSettings); // optimistic
    setSaving(key);
    setError(null);
    try {
      s.setData(await cdd.updateSettings(patch));
      // Let the CDD extension (if installed) apply this to open tabs right away.
      window.dispatchEvent(new CustomEvent("cdd:settings-updated"));
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1600);
    } catch (e) {
      s.setData(prev);
      setError(e instanceof ApiError ? e : new ApiError(0, "unknown", String(e)));
    } finally {
      setSaving(null);
    }
  }

  const d = s.data;
  return (
    <>
      <PageHeader
        title="Settings"
        description="Your visual preferences change how content is shown, never how it is classified."
        icon={<Settings className="h-3.5 w-3.5" />}
        action={saved ? <span className="flex items-center gap-1.5 text-sm text-safe"><Check className="h-4 w-4" /> Saved</span> : null}
      />
      {error && <ErrorNote message={error.message} code={error.code} />}
      {s.loading && !d ? (
        <Skeleton className="h-96" />
      ) : d ? (
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="Protection">
            <div className="divide-y divide-line">
              <Toggle checked={d.protection_enabled} onChange={(v) => update({ protection_enabled: v })} label="Protection enabled" description="Master switch for the extension on all devices." />
              <Toggle checked={d.mask_profanity} onChange={(v) => update({ mask_profanity: v })} label="Hide all swear & 18+ words" description="Also black out casual swearing and explicit words that aren't aimed at anyone (like &ldquo;f***ing great&rdquo;), in text and in images. It still counts as harmless in your stats." />
              <Toggle checked={d.block_explicit_images} onChange={(v) => update({ block_explicit_images: v })} label="Blur 18+ images" description="Images rated explicit are blurred (click to reveal). Rated locally in your browser; images are never uploaded." />
              <Toggle checked={d.allow_reveal} onChange={(v) => update({ allow_reveal: v })} label="Allow reveal" description="Show a reveal control on concealed content." />
              <Toggle checked={d.remember_cag_dismissals} onChange={(v) => update({ remember_cag_dismissals: v })} label="Remember CAG dismissals" description="Dismissed CAG treatments stay dismissed for the browser session." />
              <Toggle checked={d.ocr_enabled} onChange={(v) => update({ ocr_enabled: v })} label="Read text in images" description="Find abusive or swear words inside images (memes, screenshots) as pages load, locally in your browser." />
            </div>
          </Panel>

          <Panel title="Detection engine" className="xl:col-span-2">
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Detection engine">
              {(engines.data ?? []).map((e) => (
                <EngineOption key={e.id} engine={e} selected={d.engine === e.id} onPick={() => update({ engine: e.id })} />
              ))}
            </div>
            <p className="mt-3 text-xs text-mist">
              Used by the extension on every page and as the default in the laboratory. Claude marks the exact words to hide;
              the CDD native ensemble classifies whole comments (only listed swear words are hidden word by word); Hybrid lets both
              vote on every comment and uses Claude&apos;s word marks. The native models run on DeepDefender&apos;s own machine:
              while it is offline, protection automatically uses Claude.
            </p>
          </Panel>

          <Panel title="OAG concealment style">
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="OAG masking mode">
              {(["glitch", "blackout", "blur"] as MaskingMode[]).map((m) => (
                <button key={m} role="radio" aria-checked={d.oag_masking_mode === m} onClick={() => update({ oag_masking_mode: m })}
                  className={`rounded-[4px] border p-4 text-left transition ${d.oag_masking_mode === m ? "border-cyan/60 bg-pulse/10" : "border-line hover:border-line-strong"}`}>
                  <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink">{m}</p>
                  <p className="mt-3 text-sm">tu <MaskedSpan kind="OAG" text="chutiya" mode={m} replayKey={d.oag_masking_mode === m ? 1 : 0} /> hai</p>
                </button>
              ))}
            </div>
            <p className="label-mono mt-6 mb-2">CAG treatment</p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="CAG treatment">
              {([["translucent", "Translucent (default)"], ["indicator_only", "Indicator only"]] as const).map(([v, label]) => (
                <button key={v} role="radio" aria-checked={d.cag_treatment === v} onClick={() => update({ cag_treatment: v })}
                  className={`rounded-[4px] border px-4 py-3 text-left text-sm transition ${d.cag_treatment === v ? "border-cyan/60 bg-pulse/10 text-ink" : "border-line text-mist hover:border-line-strong"}`}>
                  {label}
                </button>
              ))}
            </div>
          </Panel>

          <Panel title="Guardian">
            <div className="divide-y divide-line">
              <Toggle checked={d.guardian_enabled} onChange={(v) => update({ guardian_enabled: v })} label="Guardian activation" description="Show the hooded guardian when protection starts on a page." />
              <Toggle checked={d.reduced_motion} onChange={(v) => update({ reduced_motion: v })} label="Reduced motion" description="No glitch or activation animation; treatments apply instantly." />
            </div>
          </Panel>

          <Panel title="Privacy">
            <Toggle checked={d.store_history} onChange={(v) => update({ store_history: v })} label="Keep per-event history" description="Store per-detection metadata (class, timing, length). Session totals are always kept. Page text is never stored." />
            <p className="label-mono mt-4 mb-2">Websites never protected</p>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (domain.trim()) update({ excluded_domains: [...d.excluded_domains, domain.trim()] }, "excluded_domains");
                setDomain("");
              }}
            >
              <label htmlFor="exclude" className="sr-only">Domain to exclude</label>
              <input id="exclude" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="bank.example"
                className="flex-1 rounded-[4px] border border-line-strong bg-void/70 px-3 py-2 text-sm outline-none focus:border-cyan/70" />
              <Button type="submit" variant="ghost" loading={saving === "excluded_domains"}>Add</Button>
            </form>
            <ul className="mt-3 flex flex-wrap gap-2">
              {d.excluded_domains.map((x) => (
                <li key={x}>
                  <button onClick={() => update({ excluded_domains: d.excluded_domains.filter((y) => y !== x) }, "excluded_domains")}
                    className="rounded-[3px] border border-line-strong px-2.5 py-1 font-mono text-[11px] text-mist hover:border-threat/60 hover:text-threat" aria-label={`Remove ${x}`}>
                    {x} ×
                  </button>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      ) : null}
    </>
  );
}

function EngineOption({ engine, selected, onPick }: { engine: EngineInfo; selected: boolean; onPick: () => void }) {
  const usable = engine.status === "active";
  return (
    <button
      role="radio"
      aria-checked={selected}
      disabled={!usable && !selected}
      onClick={onPick}
      className={`rounded-[4px] border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${selected ? "border-cyan/60 bg-pulse/10" : "border-line hover:border-line-strong"}`}
    >
      <p className="flex items-center gap-2 text-sm text-ink"><Cpu className="h-3.5 w-3.5 text-cyan" />{engine.name}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-mist">{engine.description}</p>
      <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-mist">
        {usable ? `active · ${engine.model}` : engine.status === "offline" ? "offline right now · Claude is used meanwhile" : engine.status === "unconfigured" ? "not running on this server" : "coming soon"}
      </p>
    </button>
  );
}
