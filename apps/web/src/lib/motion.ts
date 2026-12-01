"use client";

import { useEffect, useState } from "react";

/** True when the user asked the OS for reduced motion. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** Rough device tier used to scale the 3D scene. */
export type DeviceTier = "low" | "mid" | "high";

export function detectTier(): DeviceTier {
  if (typeof window === "undefined") return "mid";
  const small = window.innerWidth < 768;
  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  if (small || cores <= 4 || mem <= 2) return small ? "low" : "mid";
  return cores >= 8 && mem >= 8 ? "high" : "mid";
}
