"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { damp, sceneState } from "../sceneState";

const lineVertex = /* glsl */ `
  attribute float aT;      // 0 at segment start, 1 at end
  attribute float aSeed;
  varying float vT;
  varying float vSeed;
  varying float vDepth;
  void main() {
    vT = aT;
    vSeed = aSeed;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const lineFragment = /* glsl */ `
  uniform float uTime;
  uniform float uActivity;
  uniform vec3 uColor;
  uniform vec3 uPulse;
  varying float vT;
  varying float vSeed;
  varying float vDepth;
  void main() {
    float head = fract(uTime * (0.18 + vSeed * 0.25) + vSeed * 7.0);
    float pulse = smoothstep(0.12, 0.0, abs(vT - head)) * uActivity;
    float fog = clamp(1.0 - (vDepth - 6.0) / 14.0, 0.0, 1.0);
    vec3 col = uColor * (0.18 + 0.25 * uActivity) + uPulse * pulse * 1.6;
    gl_FragColor = vec4(col * fog, (0.08 + 0.12 * uActivity + pulse * 0.8) * fog);
  }
`;

/** A sparse neural network around the shield, with signals travelling along edges. */
export function NeuralField({ nodes = 140, animate }: { nodes?: number; animate: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const activity = useRef(0.2);

  const { lineGeo, pointGeo } = useMemo(() => {
    const rand = mulberry32(17);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < nodes; i++) {
      const r = 3.6 + rand() * 3.2;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      pts.push(new THREE.Vector3(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi) * 0.7, r * Math.sin(phi) * Math.sin(theta)));
    }
    const positions: number[] = [];
    const ts: number[] = [];
    const seeds: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const near = pts
        .map((p, j) => ({ j, d: p.distanceToSquared(pts[i]) }))
        .filter((x) => x.j > i)
        .sort((a, b) => a.d - b.d)
        .slice(0, 2);
      for (const { j, d } of near) {
        if (d > 5.5) continue;
        positions.push(...pts[i].toArray(), ...pts[j].toArray());
        ts.push(0, 1);
        const s = rand();
        seeds.push(s, s);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    lg.setAttribute("aT", new THREE.Float32BufferAttribute(ts, 1));
    lg.setAttribute("aSeed", new THREE.Float32BufferAttribute(seeds, 1));
    const pg = new THREE.BufferGeometry().setFromPoints(pts);
    return { lineGeo: lg, pointGeo: pg };
  }, [nodes]);

  const lineMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: lineVertex,
        fragmentShader: lineFragment,
        uniforms: {
          uTime: { value: 0 },
          uActivity: { value: 0.2 },
          uColor: { value: new THREE.Color("#3b82f6") },
          uPulse: { value: new THREE.Color("#7dd3fc") },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );

  useFrame((state, dt) => {
    // The network "wakes up" in the intelligence chapter.
    const target = sceneState.chapter >= 3 ? 1 : sceneState.chapter === 2 ? 0.55 : 0.18;
    activity.current = damp(activity.current, target, 1.8, dt);
    lineMat.uniforms.uActivity.value = activity.current;
    if (animate) {
      lineMat.uniforms.uTime.value = state.clock.elapsedTime;
      if (ref.current) ref.current.rotation.y = state.clock.elapsedTime * 0.02;
    }
  });

  return (
    <group ref={ref}>
      <lineSegments geometry={lineGeo} material={lineMat} />
      <points geometry={pointGeo}>
        <pointsMaterial size={0.05} color="#93c5fd" transparent opacity={0.7} depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
      </points>
    </group>
  );
}

export function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
