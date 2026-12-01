"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { mulberry32 } from "./NeuralField";

const dustVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aSize;
  attribute float aSeed;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    p.y += mod(uTime * (0.05 + aSeed * 0.08) + aSeed * 20.0, 14.0) - 7.0;
    p.x += sin(uTime * 0.2 + aSeed * 30.0) * 0.3;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = aSize * uPixelRatio * (24.0 / -mv.z);
    vAlpha = 0.35 + 0.65 * aSeed;
    gl_Position = projectionMatrix * mv;
  }
`;

const dustFragment = /* glsl */ `
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vec3(0.62, 0.78, 1.0), a * vAlpha * 0.55);
  }
`;

/** Floating dust catching the light. Count scales with device tier. */
export function Dust({ count = 1600, animate }: { count?: number; animate: boolean }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: dustVertex,
        fragmentShader: dustFragment,
        uniforms: { uTime: { value: 3 }, uPixelRatio: { value: 1 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  const geo = useMemo(() => {
    const rand = mulberry32(7);
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (rand() - 0.5) * 22;
      pos[i * 3 + 1] = (rand() - 0.5) * 14;
      pos[i * 3 + 2] = (rand() - 0.5) * 16 - 2;
      size[i] = 0.6 + rand() * 1.8;
      seed[i] = rand();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    return g;
  }, [count]);

  useFrame((state) => {
    mat.uniforms.uPixelRatio.value = state.gl.getPixelRatio();
    if (animate) mat.uniforms.uTime.value = state.clock.elapsedTime + 3;
  });

  return <points geometry={geo} material={mat} frustumCulled={false} />;
}

const shaftVertex = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const shaftFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uStrength;
  varying vec2 vUv;
  void main() {
    float edge = smoothstep(0.0, 0.5, vUv.x) * smoothstep(1.0, 0.5, vUv.x);
    float fall = pow(vUv.y, 1.6);
    float flicker = 0.85 + 0.15 * sin(uTime * 0.7 + vUv.y * 6.0);
    gl_FragColor = vec4(uColor, edge * fall * flicker * uStrength);
  }
`;

/** Volumetric-looking light shafts falling from above (additive planes). */
export function LightShafts({ animate }: { animate: boolean }) {
  const group = useRef<THREE.Group>(null);
  const mats = useMemo(
    () =>
      [0.11, 0.07, 0.09].map(
        (s, i) =>
          new THREE.ShaderMaterial({
            vertexShader: shaftVertex,
            fragmentShader: shaftFragment,
            uniforms: {
              uColor: { value: new THREE.Color(i === 2 ? "#a78bfa" : "#60a5fa") },
              uTime: { value: i * 2 },
              uStrength: { value: s },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
          }),
      ),
    [],
  );
  useFrame((state) => {
    if (!animate) return;
    mats.forEach((m, i) => (m.uniforms.uTime.value = state.clock.elapsedTime + i * 2));
  });
  return (
    <group ref={group}>
      <mesh position={[-2.6, 3.2, -3]} rotation={[0, 0, -0.32]} material={mats[0]}>
        <planeGeometry args={[2.6, 12]} />
      </mesh>
      <mesh position={[1.2, 3.6, -4]} rotation={[0, 0, 0.12]} material={mats[1]}>
        <planeGeometry args={[3.4, 13]} />
      </mesh>
      <mesh position={[3.4, 3, -2.5]} rotation={[0, 0, 0.38]} material={mats[2]}>
        <planeGeometry args={[1.6, 11]} />
      </mesh>
    </group>
  );
}
