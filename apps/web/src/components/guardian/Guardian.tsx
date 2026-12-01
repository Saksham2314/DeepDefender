"use client";

import { GUARDIAN_SVG } from "@cdd/design-tokens/guardian";
import { useEffect, useRef } from "react";

export const TAGLINE = "The internet is unfiltered, but your experience doesn't have to be.";

/**
 * The CDD Guardian. Same SVG as the extension.
 * `play` runs the activation sequence: eyes ignite, the hand rises into the
 * shush gesture, and the camera pushes in. With `still`, it renders the
 * final pose without animation (reduced motion / static previews).
 */
export function Guardian({ play = true, still = false, className = "" }: { play?: boolean; still?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.dataset.state = still ? "settled" : "idle";
    if (still || !play) return;
    const id = requestAnimationFrame(() => (el.dataset.state = "active"));
    return () => cancelAnimationFrame(id);
  }, [play, still]);

  return (
    <div
      ref={ref}
      className={`cdd-guardian ${className}`}
      data-state="idle"
      // Static, trusted markup from our own design-tokens package.
      dangerouslySetInnerHTML={{ __html: GUARDIAN_SVG }}
    />
  );
}
