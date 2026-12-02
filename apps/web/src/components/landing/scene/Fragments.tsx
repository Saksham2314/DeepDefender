"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { damp, sceneState, smoothstep } from "../sceneState";

const _ndc = new THREE.Vector3();
import { mulberry32 } from "./NeuralField";

/**
 * Floating digital text fragments. Most are ordinary Hinglish chatter; some
 * are aggressive and render as corrupted red glyphs (no real slurs are drawn:
 * they are shown as glitch characters). When protection activates, the
 * aggressive ones collapse into stable redaction bars and everything settles
 * into calm orbits around the shield.
 */
const CALM = [
  "kya mast video hai", "bhai respect++", "nice explanation", "aaj ka match 🔥", "thank you sir",
  "great review", "kal milte hai", "bahut badhiya", "jai hind", "subscribed", "full support",
  "padhai kaisi chal rahi?", "recipe share karo", "happy diwali", "well said", "good morning",
];
const CORRUPT = ["#@!%&*", "!!@#$%^", "%$#@! ?!", "@#*&!?", "$%^&*#@", "!?#@%&"];

function makeTexture(text: string, kind: "calm" | "corrupt" | "redacted") {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = kind === "calm" ? "500 44px Inter, system-ui, sans-serif" : "600 44px 'JetBrains Mono', monospace";
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 48;
  canvas.width = w;
  canvas.height = 80;
  ctx.font = font;
  ctx.textBaseline = "middle";
  if (kind === "redacted") {
    ctx.fillStyle = "#020306";
    ctx.fillRect(16, 18, w - 32, 44);
    ctx.strokeStyle = "rgba(239,68,68,0.55)";
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 18, w - 32, 44);
  } else if (kind === "corrupt") {
    ctx.fillStyle = "rgba(56,189,248,0.55)";
    ctx.fillText(text, 26, 41);
    ctx.fillStyle = "rgba(239,68,68,0.95)";
    ctx.fillText(text, 22, 39);
  } else {
    ctx.fillStyle = "rgba(226,232,240,0.85)";
    ctx.fillText(text, 24, 40);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, aspect: w / 80 };
}

interface Frag {
  calm: THREE.Vector3;
  chaos: THREE.Vector3;
  speed: number;
  phase: number;
  aggressive: boolean;
  scale: number;
  tex: THREE.Texture;
  redTex?: THREE.Texture;
  aspect: number;
}

export function Fragments({ count = 26, animate }: { count?: number; animate: boolean }) {
  const refs = useRef<(THREE.Sprite | null)[]>([]);
  const order = useRef(0);
  const quietRef = useRef(1);

  const frags = useMemo<Frag[]>(() => {
    const rand = mulberry32(42);
    return Array.from({ length: count }, (_, i) => {
      const aggressive = i % 4 === 1;
      const label = aggressive ? CORRUPT[i % CORRUPT.length] : CALM[i % CALM.length];
      const { tex, aspect } = makeTexture(label, aggressive ? "corrupt" : "calm");
      const redTex = aggressive ? makeTexture(label, "redacted").tex : undefined;
      const a = rand() * Math.PI * 2;
      const r = 3.8 + rand() * 2.6;
      return {
        calm: new THREE.Vector3(Math.cos(a) * r, (rand() - 0.5) * 3.6, Math.sin(a) * r),
        chaos: new THREE.Vector3((rand() - 0.5) * 16, (rand() - 0.5) * 9, -1.5 - rand() * 6),
        speed: 0.4 + rand() * 0.8,
        phase: rand() * Math.PI * 2,
        aggressive,
        scale: 0.32 + rand() * 0.14,
        tex,
        redTex,
        aspect,
      };
    });
  }, [count]);

  useFrame((state, dt) => {
    const t = animate ? state.clock.elapsedTime : 0;
    // hero: loose drift, 01 unfiltered: chaos, 02+: calm orbit around the shield
    const ch = sceneState.chapter;
    const target = ch === 1 ? 0 : 1;
    order.current = damp(order.current, target, 1.6, dt);
    const o = order.current;
    // content-heavy chapters: fragments recede so the copy stays readable
    quietRef.current = damp(quietRef.current, ch >= 4 ? 0.35 : ch === 0 ? 0.7 : 1, 2, dt);
    const quiet = quietRef.current;
    // Chapters with left-aligned copy on wide screens: keep the text column clear.
    const portrait = state.size.width <= state.size.height;
    const centreCopy = (ch === 2 || ch === 7) && !portrait;
    const leftCopy = !centreCopy && !portrait;
    frags.forEach((f, i) => {
      const s = refs.current[i];
      if (!s) return;
      const orbit = t * 0.06 * f.speed + f.phase;
      const cx = f.calm.x * Math.cos(orbit) - f.calm.z * Math.sin(orbit);
      // flattened orbit that stays behind the camera plane, so no fragment
      // ever swims up to the lens and blows up in size
      const cz = (f.calm.x * Math.sin(orbit) + f.calm.z * Math.cos(orbit)) * 0.45 - 1.6;
      const jitter = (1 - o) * (f.aggressive ? 0.18 : 0.05);
      const hx = f.chaos.x + Math.sin(t * f.speed * 1.7 + f.phase) * 1.2 + (Math.random() - 0.5) * jitter;
      const hy = f.chaos.y + Math.cos(t * f.speed * 1.3 + f.phase) * 0.6;
      s.position.set(hx + (cx - hx) * o, hy + (f.calm.y - hy) * o, f.chaos.z + (cz - f.chaos.z) * o);
      const mat = s.material as THREE.SpriteMaterial;
      let clear = portrait ? 0.3 : 1; // portrait: copy covers the scene, keep fragments faint
      if (leftCopy) {
        _ndc.copy(s.position).project(state.camera);
        clear = smoothstep(0.1, 0.38, _ndc.x); // fade out behind the copy (left ~58%)
      } else if (centreCopy) {
        _ndc.copy(s.position).project(state.camera);
        clear = smoothstep(0.5, 0.8, Math.abs(_ndc.x)); // keep the centred copy column clear
      }
      if (f.aggressive && f.redTex) {
        const neutralized = o > 0.6;
        if ((mat.map === f.redTex) !== neutralized) {
          mat.map = neutralized ? f.redTex : f.tex;
          mat.needsUpdate = true;
        }
        mat.opacity = (o > 0.6 ? 0.45 : 0.9) * quiet * clear;
      } else {
        mat.opacity = (0.22 + 0.38 * o) * quiet * clear;
      }
      s.scale.set(f.scale * f.aspect, f.scale, 1);
    });
  });

  return (
    <group>
      {frags.map((f, i) => (
        <sprite key={i} ref={(el) => void (refs.current[i] = el)}>
          <spriteMaterial map={f.tex} transparent depthWrite={false} opacity={0.6} />
        </sprite>
      ))}
    </group>
  );
}
