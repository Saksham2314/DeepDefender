"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { damp, sceneState, smoothstep } from "../sceneState";

const fresnelVertex = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const fresnelFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float f = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.6);
    float scan = 0.82 + 0.18 * sin(vNormal.y * 40.0 - uTime * 1.6);
    gl_FragColor = vec4(uColor * f * scan * uIntensity, f * uIntensity);
  }
`;

/**
 * The Aegis: the protective structure at the heart of the hero.
 * - faceted metallic core (real PBR, lit by the scene's light formers)
 * - geodesic energy lattice that assembles as protection activates
 * - fresnel energy shell
 * - three orbital rings
 */
let _glow: THREE.Texture | null = null;
function glowTexture() {
  if (_glow) return _glow;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.25, "rgba(255,255,255,0.45)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  _glow = new THREE.CanvasTexture(c);
  return _glow;
}

export function Aegis({ animate }: { animate: boolean }) {
  const group = useRef<THREE.Group>(null);
  const core = useRef<THREE.Mesh>(null);
  const lattice = useRef<THREE.LineSegments>(null);
  const rings = useRef<THREE.Group>(null);
  const formation = useRef(0);
  const glow = useRef(0);

  const latticeGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.95, 2)), []);
  const innerEdges = useMemo(() => new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.05, 0)), []);
  const shellMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: fresnelVertex,
        fragmentShader: fresnelFragment,
        uniforms: { uColor: { value: new THREE.Color("#38bdf8") }, uIntensity: { value: 0.4 }, uTime: { value: 0 } },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    [],
  );

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const p = sceneState.chapter;
    // Shield is dormant during "unfiltered internet", forms in "protection layer".
    const target = p <= 0 ? 0.85 : p === 1 ? 0.25 : 1;
    formation.current = damp(formation.current, target, 2.2, dt);
    glow.current = damp(glow.current, sceneState.coreHover ? 1 : 0, 6, dt);
    const f = formation.current;

    if (group.current && animate) {
      group.current.rotation.y = t * 0.08;
      group.current.position.y = Math.sin(t * 0.6) * 0.06;
    }
    if (core.current && animate) {
      core.current.rotation.x = t * 0.12;
      core.current.rotation.z = t * 0.05;
    }
    if (lattice.current) {
      const mat = lattice.current.material as THREE.LineBasicMaterial;
      mat.opacity = 0.05 + 0.33 * f + 0.15 * glow.current;
      const s = 0.82 + 0.18 * smoothstep(0, 1, f);
      lattice.current.scale.setScalar(s);
      if (animate) lattice.current.rotation.y = -t * 0.05;
    }
    shellMat.uniforms.uTime.value = t;
    shellMat.uniforms.uIntensity.value = 0.15 + 0.55 * f + 0.4 * glow.current;
    if (rings.current) {
      rings.current.children.forEach((r, i) => {
        if (animate) {
          r.rotation.x += dt * (0.12 + i * 0.05);
          r.rotation.y += dt * (0.08 - i * 0.03);
        }
        r.scale.setScalar(0.6 + 0.4 * f);
        ((r as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.5 * f;
      });
    }
  });

  return (
    <group ref={group}>
      {/* faceted core */}
      <mesh
        ref={core}
        onPointerOver={() => (sceneState.coreHover = true)}
        onPointerOut={() => (sceneState.coreHover = false)}
      >
        <icosahedronGeometry args={[1.05, 0]} />
        <meshPhysicalMaterial
          color="#1b2a44"
          emissive="#0b2a5a"
          emissiveIntensity={0.35}
          metalness={0.7}
          roughness={0.28}
          clearcoat={1}
          clearcoatRoughness={0.18}
          envMapIntensity={1.4}
          flatShading
        />
      </mesh>
      <lineSegments geometry={innerEdges} scale={1.002}>
        <lineBasicMaterial color="#7dd3fc" transparent opacity={0.55} blending={THREE.AdditiveBlending} depthWrite={false} />
      </lineSegments>

      {/* inner energy glow, visible between the facets */}
      <sprite scale={[3.4, 3.4, 1]}>
        <spriteMaterial map={glowTexture()} color="#38bdf8" transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>

      {/* energy lattice */}
      <lineSegments ref={lattice} geometry={latticeGeo}>
        <lineBasicMaterial color="#3b82f6" transparent opacity={0.2} blending={THREE.AdditiveBlending} depthWrite={false} />
      </lineSegments>

      {/* fresnel shell */}
      <mesh material={shellMat}>
        <sphereGeometry args={[2.05, 64, 64]} />
      </mesh>

      {/* orbital rings */}
      <group ref={rings}>
        {[
          { r: 2.55, c: "#38bdf8", rot: [Math.PI / 2.2, 0, 0] },
          { r: 2.85, c: "#3b82f6", rot: [Math.PI / 3, Math.PI / 5, 0] },
          { r: 3.15, c: "#a78bfa", rot: [Math.PI / 1.7, -Math.PI / 6, 0] },
        ].map((ring, i) => (
          <mesh key={i} rotation={ring.rot as [number, number, number]}>
            <torusGeometry args={[ring.r, 0.006, 8, 220]} />
            <meshBasicMaterial color={ring.c} transparent opacity={0.4} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
        ))}
      </group>

      <pointLight color="#38bdf8" intensity={6} distance={7} decay={2} />
    </group>
  );
}
