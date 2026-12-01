"use client";

import { TAGLINE } from "@/components/guardian/Guardian";

/**
 * Guardian voice, behind a provider interface so the browser speech
 * synthesis used in this prototype can be replaced by an original recorded
 * voice asset (audioFileProvider) without touching callers.
 */
export interface VoiceProvider {
  readonly id: string;
  speak(text: string, hooks?: { onStart?: () => void; onEnd?: () => void; onBlocked?: () => void }): void;
  stop(): void;
}

function pickDeepVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en"));
  const preferred = [/male/i, /david/i, /daniel/i, /guy/i, /george/i, /james/i, /ryan/i, /mark/i, /alex/i];
  for (const re of preferred) {
    const v = voices.find((x) => re.test(x.name) && !/female/i.test(x.name));
    if (v) return v;
  }
  return voices[0] ?? null;
}

export const speechSynthesisProvider: VoiceProvider = {
  id: "speech-synthesis",
  speak(text, hooks) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      hooks?.onBlocked?.();
      return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    const say = () => {
      const u = new SpeechSynthesisUtterance(text);
      const voice = pickDeepVoice();
      if (voice) u.voice = voice;
      u.rate = 0.84; // deliberate pacing
      u.pitch = 0.62; // deeper
      u.volume = 1;
      u.onstart = () => hooks?.onStart?.();
      u.onend = () => hooks?.onEnd?.();
      u.onerror = (e) => (e.error === "not-allowed" ? hooks?.onBlocked?.() : hooks?.onEnd?.());
      synth.speak(u);
    };
    if (synth.getVoices().length === 0) synth.addEventListener("voiceschanged", say, { once: true });
    else say();
  },
  stop() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  },
};

/** Drop-in provider for a prerecorded line (e.g. /audio/guardian-tagline.mp3). */
export function audioFileProvider(url: string): VoiceProvider {
  let audio: HTMLAudioElement | null = null;
  return {
    id: `audio:${url}`,
    speak(_text, hooks) {
      audio?.pause();
      audio = new Audio(url);
      audio.onplay = () => hooks?.onStart?.();
      audio.onended = () => hooks?.onEnd?.();
      audio.play().catch(() => hooks?.onBlocked?.());
    },
    stop() {
      audio?.pause();
    },
  };
}

export const guardianVoice: VoiceProvider = speechSynthesisProvider;
export const speakTagline = (hooks?: Parameters<VoiceProvider["speak"]>[1]) => guardianVoice.speak(TAGLINE, hooks);
