/**
 * Mutable state shared between the DOM (GSAP ScrollTrigger) and the WebGL
 * scene. Mutated outside React on purpose: scroll and pointer updates must
 * not cause re-renders, the render loop just reads the latest values.
 */
export const sceneState = {
  /** 0..1 progress through the whole landing narrative (smoothed in-scene). */
  progress: 0,
  /** Narrative chapter: 0 hero, 1 unfiltered, 2 protection, 3 intelligence, 4 classes, 5 extension, 6 command, 7 cta */
  chapter: 0,
  /** Pointer in normalized device coords (-1..1). */
  pointer: { x: 0, y: 0 },
  /** Set while the shield core is hovered. */
  coreHover: false,
};

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const damp = (current: number, target: number, lambda: number, dt: number) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));
