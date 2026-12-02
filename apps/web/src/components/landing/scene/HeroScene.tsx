"use client";

import { AdaptiveDpr, Environment, Lightformer, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useState } from "react";
import * as THREE from "three";
import type { DeviceTier } from "@/lib/motion";
import { damp, sceneState } from "../sceneState";
import { Aegis } from "./Aegis";
import { Dust, LightShafts } from "./Atmosphere";
import { Fragments } from "./Fragments";
import { NeuralField } from "./NeuralField";

const BUDGET: Record<DeviceTier, { dust: number; nodes: number; frags: number; dpr: [number, number] }> = {
  low: { dust: 500, nodes: 70, frags: 14, dpr: [1, 1.25] },
  mid: { dust: 1100, nodes: 110, frags: 22, dpr: [1, 1.5] },
  high: { dust: 1800, nodes: 150, frags: 28, dpr: [1, 2] },
};

/** Camera rig: pointer parallax + per-chapter dolly, all damped. */
function CameraRig({ animate }: { animate: boolean }) {
  const { camera, size } = useThree();
  const portrait = size.width < size.height;
  const fov = (camera as THREE.PerspectiveCamera).fov ?? 42;
  const halfTan = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  useFrame((_, dt) => {
    const ch = sceneState.chapter;
    // Hero / chapter 1: beside the copy. Chapter 2 (protection layer): centre stage,
    // closer. Content-heavy chapters after that: further back, on the right, so the
    // copy and panels on the left always stay clear.
    const baseZ = (portrait ? 13 : 9.5) + (ch === 2 ? -1.4 : ch === 3 ? 1.2 : ch >= 4 ? 3.2 : 0);
    // Where the shield sits on screen (NDC x, -1 left .. 1 right).
    const ndc = portrait ? 0 : ch === 0 ? 0.56 : ch === 1 ? 0.5 : ch === 2 ? 0 : ch === 3 ? 0.66 : ch === 7 ? 0.8 : 0.7;
    // Camera looks straight ahead, so a sideways shift moves the shield by exactly ndc.
    const halfWidth = halfTan * camera.position.z * (size.width / size.height);
    const baseX = -ndc * halfWidth;
    const px = animate ? sceneState.pointer.x * 0.6 : 0;
    const py = animate ? sceneState.pointer.y * 0.4 : 0;
    camera.position.x = damp(camera.position.x, baseX + px, 2.2, dt);
    camera.position.y = damp(camera.position.y, 0.4 + py, 2.2, dt);
    camera.position.z = damp(camera.position.z, baseZ, 1.6, dt);
    // look slightly behind the pointer offset: a touch of parallax rotation
    camera.lookAt(camera.position.x - px * 0.35, 0, 0);
  });
  return null;
}

export default function HeroScene({ tier, reducedMotion }: { tier: DeviceTier; reducedMotion: boolean }) {
  const [dpr, setDpr] = useState(BUDGET[tier].dpr[1]);
  const b = BUDGET[tier];
  const animate = !reducedMotion;

  return (
    <Canvas
      dpr={[b.dpr[0], dpr]}
      camera={{ position: [0, 0.4, 9.5], fov: 42, near: 0.1, far: 60 }}
      gl={{ antialias: tier !== "low", powerPreference: "high-performance", alpha: false }}
      onCreated={({ gl, scene }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.05;
        scene.background = new THREE.Color("#080b12");
        scene.fog = new THREE.FogExp2("#080b12", 0.055);
      }}
      frameloop={animate ? "always" : "demand"}
      aria-hidden
    >
      <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(b.dpr[1])} />
      <AdaptiveDpr pixelated={false} />

      {/* Studio light formers baked into an env map (no network fetch). */}
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={3} color="#3b82f6" position={[-4, 3, 2]} scale={[4, 6, 1]} />
        <Lightformer form="rect" intensity={2.2} color="#a78bfa" position={[4, -1, 1]} scale={[3, 5, 1]} />
        <Lightformer form="ring" intensity={4} color="#e0f2fe" position={[0, 5, -3]} scale={3} />
      </Environment>

      <ambientLight intensity={0.08} />
      <directionalLight position={[-3, 6, 4]} intensity={1.6} color="#bfdbfe" />
      <directionalLight position={[4, -2, -3]} intensity={0.8} color="#a78bfa" />

      <CameraRig animate={animate} />
      <LightShafts animate={animate} />
      <NeuralField nodes={b.nodes} animate={animate} />
      <Aegis animate={animate} />
      <Fragments count={b.frags} animate={animate} />
      <Dust count={b.dust} animate={animate} />
    </Canvas>
  );
}
