import * as THREE from 'three';
import type { Track } from '../Track';
import type { TrackDef } from './TrackDef';
import { mulberry32 } from '../../utils/format';
import { toon, addOutline } from '../toon';

interface Place { x: number; z: number; s: number; rot: number }
interface Part {
  geo: THREE.BufferGeometry;
  y: number;
  sx?: number; sy?: number; sz?: number;
  ox?: number; oz?: number;
  colors: number[];
  material?: THREE.Material;
  /** flat = only width/depth scale with the prop size (used for buildings) */
  flat?: boolean;
}
type Rng = () => number;

function hashRng(id: string): Rng {
  let h = 2166136261;
  for (const ch of id) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return mulberry32(h >>> 0);
}

/** Random spots that are not on or near the road. */
function scatter(
  track: Track, rng: Rng, count: number,
  o: { minDist: number; ring?: [number, number]; pad?: number; scale?: [number, number] },
): Place[] {
  const out: Place[] = [];
  const b = track.bounds;
  const pad = o.pad ?? 140;
  const sc = o.scale ?? [0.8, 1.4];
  for (let tries = 0; tries < count * 12 && out.length < count; tries++) {
    let x: number, z: number;
    if (o.ring) {
      const a = rng() * Math.PI * 2;
      const r = b.radius + o.ring[0] + rng() * (o.ring[1] - o.ring[0]);
      x = b.cx + Math.cos(a) * r;
      z = b.cz + Math.sin(a) * r;
    } else {
      x = b.minX - pad + rng() * (b.maxX - b.minX + 2 * pad);
      z = b.minZ - pad + rng() * (b.maxZ - b.minZ + 2 * pad);
    }
    if (!track.farFrom(x, z, o.minDist)) continue;
    out.push({ x, z, s: sc[0] + rng() * (sc[1] - sc[0]), rot: rng() * Math.PI * 2 });
  }
  return out;
}

/** Re-uses one mesh per part for all copies (instancing = very cheap to draw). */
function makeProps(group: THREE.Group, places: Place[], parts: Part[], rng: Rng): void {
  if (!places.length) return;
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const hsl = { h: 0, s: 0, l: 0 };
  for (const p of parts) {
    const mat = p.material ?? toon(0xffffff);
    const mesh = new THREE.InstancedMesh(p.geo, mat, places.length);
    places.forEach((pl, i) => {
      const c = Math.cos(pl.rot), s = Math.sin(pl.rot);
      const ox = (p.ox ?? 0) * pl.s, oz = (p.oz ?? 0) * pl.s;
      dummy.position.set(pl.x + ox * c + oz * s, p.flat ? p.y : p.y * pl.s, pl.z - ox * s + oz * c);
      dummy.rotation.set(0, pl.rot, 0);
      if (p.flat) dummy.scale.set((p.sx ?? 1) * pl.s, p.sy ?? 1, (p.sz ?? 1) * pl.s);
      else dummy.scale.set((p.sx ?? 1) * pl.s, (p.sy ?? 1) * pl.s, (p.sz ?? 1) * pl.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      col.setHex(p.colors[Math.floor(rng() * p.colors.length)]);
      col.getHSL(hsl);
      col.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + (rng() - 0.5) * 0.08)));
      mesh.setColorAt(i, col);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }
}

function groundPlane(group: THREE.Group, material: THREE.Material): void {
  const g = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), material);
  g.rotation.x = -Math.PI / 2;
  g.position.y = -0.05;
  g.receiveShadow = true;
  group.add(g);
}

function canvasTex(w: number, h: number, repeat: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

function clouds(group: THREE.Group, track: Track, rng: Rng, count: number, color: number): void {
  const b = track.bounds;
  const places: Place[] = [];
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const r = rng() * (b.radius + 250);
    places.push({ x: b.cx + Math.cos(a) * r, z: b.cz + Math.sin(a) * r, s: 0.8 + rng() * 1.2, rot: rng() * 6.28 });
  }
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x555555 });
  const big = new THREE.SphereGeometry(10, 8, 6);
  const small = new THREE.SphereGeometry(7, 8, 6);
  makeProps(group, places, [
    { geo: big, y: 75, sy: 0.55, colors: [color], material: mat },
    { geo: small, y: 74, sy: 0.55, ox: 9, colors: [color], material: mat },
    { geo: small, y: 74, sy: 0.55, ox: -9, colors: [color], material: mat },
  ], rng);
}

// ---------------------------------------------------------------- themes

function tropical(g: THREE.Group, track: Track, def: TrackDef, rng: Rng, n: (c: number) => number): void {
  const b = track.bounds;
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshLambertMaterial({ color: 0x31c8e0 }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -0.5;
  g.add(sea);
  const R = b.radius + 110;
  const island = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 1.05, 1.4, 56), new THREE.MeshLambertMaterial({ color: def.theme.ground }));
  island.position.set(b.cx, -0.75, b.cz);
  island.receiveShadow = true;
  g.add(island);
  const onIsland = (p: Place) => Math.hypot(p.x - b.cx, p.z - b.cz) < R - 12;

  makeProps(g, scatter(track, rng, n(90), { minDist: 16, pad: 60, scale: [0.9, 1.5] }).filter(onIsland), [
    { geo: new THREE.CylinderGeometry(0.35, 0.55, 7, 6), y: 3.5, colors: [0x9a6a3a] },
    { geo: new THREE.SphereGeometry(3, 8, 6), y: 7.4, sx: 1.3, sy: 0.45, sz: 1.3, colors: [0x35c76a, 0x2db36b, 0x5fd35a] },
  ], rng);
  makeProps(g, scatter(track, rng, n(26), { minDist: 12, pad: 40, scale: [0.8, 1.3] }).filter(onIsland), [
    { geo: new THREE.SphereGeometry(1.4, 10, 8), y: 1.4, colors: [0xff5a5f, 0xffd23f, 0x3bb4ff, 0xffffff, 0xb28cff] },
  ], rng);
  makeProps(g, scatter(track, rng, n(20), { minDist: 14, pad: 40, scale: [0.9, 1.2] }).filter(onIsland), [
    { geo: new THREE.CylinderGeometry(0.1, 0.1, 4, 5), y: 2, colors: [0xffffff] },
    { geo: new THREE.ConeGeometry(2.6, 1.2, 10), y: 4.4, colors: [0xff5a5f, 0xffd23f, 0x3bb4ff, 0xff8fc7] },
  ], rng);
  clouds(g, track, rng, n(16), 0xffffff);
}

function neon(g: THREE.Group, track: Track, def: TrackDef, rng: Rng, n: (c: number) => number): void {
  const grid = canvasTex(64, 64, 120, (c) => {
    c.fillStyle = '#241650'; c.fillRect(0, 0, 64, 64);
    c.fillStyle = '#2ff3ff'; c.fillRect(0, 0, 64, 2); c.fillRect(0, 0, 2, 64);
  });
  groundPlane(g, new THREE.MeshLambertMaterial({ map: grid }));

  // Window texture: lit windows glow (emissive map)
  const win = canvasTex(64, 128, 1, (c) => {
    c.fillStyle = '#141233'; c.fillRect(0, 0, 64, 128);
    const colors = ['#ffe066', '#2ff3ff', '#ff3fd0', '#ffffff'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 8; x++) {
        if (rng() < 0.45) { c.fillStyle = colors[Math.floor(rng() * colors.length)]; c.fillRect(x * 8 + 1, y * 8 + 1, 5, 5); }
      }
    }
  });
  const bMat = new THREE.MeshLambertMaterial({ map: win, emissiveMap: win, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.9 });
  const heights = [30, 50, 80];
  heights.forEach((h) => {
    const geo = new THREE.BoxGeometry(14, h, 14);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * (h / 22));
    makeProps(g, scatter(track, rng, n(34), { minDist: 28, pad: 100, scale: [0.8, 1.5] }), [
      { geo, y: h / 2, flat: true, colors: [0xffffff, 0xffc4f5, 0xc4f3ff], material: bMat },
    ], rng);
  });
  const glow = new THREE.MeshBasicMaterial({ color: 0xffffff });
  makeProps(g, scatter(track, rng, n(28), { minDist: 14, pad: 70, scale: [0.8, 1.3] }), [
    { geo: new THREE.BoxGeometry(1.6, 26, 1.6), y: 13, colors: [0x2ff3ff, 0xff3fd0, 0xffe066], material: glow },
  ], rng);
  makeProps(g, scatter(track, rng, n(14), { minDist: 26, pad: 60, scale: [0.9, 1.4] }).map((p) => p), [
    { geo: new THREE.TorusGeometry(6, 0.5, 8, 24), y: 12, colors: [0x2ff3ff, 0xff3fd0], material: glow },
  ], rng);

  // Stars (fog off so they stay visible)
  const count = 350;
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2, e = 0.15 + rng() * 1.2, r = 800;
    pos.set([track.bounds.cx + Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, track.bounds.cz + Math.sin(a) * Math.cos(e) * r], i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 3, sizeAttenuation: false, fog: false })));
  void def;
}

function frozen(g: THREE.Group, track: Track, def: TrackDef, rng: Rng, n: (c: number) => number): void {
  groundPlane(g, new THREE.MeshLambertMaterial({ color: def.theme.ground }));
  // Mountain ring
  makeProps(g, scatter(track, rng, n(16), { minDist: 0, ring: [150, 300], scale: [0.8, 1.7] }), [
    { geo: new THREE.ConeGeometry(60, 100, 6), y: 50, colors: [0x9bb5d6, 0xa8c0de, 0x8fb0d9] },
    { geo: new THREE.ConeGeometry(24, 40, 6), y: 80, colors: [0xffffff] },
  ], rng);
  // Snowy pines
  makeProps(g, scatter(track, rng, n(170), { minDist: 16, pad: 90, scale: [0.8, 1.5] }), [
    { geo: new THREE.CylinderGeometry(0.4, 0.5, 2, 6), y: 1, colors: [0x7a5230] },
    { geo: new THREE.ConeGeometry(3.2, 5, 8), y: 4.5, colors: [0x2e8b6e, 0x3aa27f] },
    { geo: new THREE.ConeGeometry(2.4, 4, 8), y: 7.2, colors: [0x2e8b6e, 0x3aa27f] },
    { geo: new THREE.ConeGeometry(1.3, 2.2, 8), y: 9.6, colors: [0xffffff] },
  ], rng);
  // Snowmen
  makeProps(g, scatter(track, rng, n(20), { minDist: 14, pad: 60, scale: [0.9, 1.3] }), [
    { geo: new THREE.SphereGeometry(1.4, 10, 8), y: 1.4, colors: [0xffffff] },
    { geo: new THREE.SphereGeometry(1.0, 10, 8), y: 3.4, colors: [0xffffff] },
    { geo: new THREE.SphereGeometry(0.7, 10, 8), y: 4.9, colors: [0xffffff] },
    { geo: new THREE.CylinderGeometry(0.5, 0.5, 0.7, 8), y: 5.8, colors: [0x2a2d3a] },
    { geo: new THREE.CylinderGeometry(0.8, 0.8, 0.1, 8), y: 5.45, colors: [0xff5a5f] },
  ], rng);
  clouds(g, track, rng, n(8), 0xffffff);
}

function desert(g: THREE.Group, track: Track, def: TrackDef, rng: Rng, n: (c: number) => number): void {
  groundPlane(g, new THREE.MeshLambertMaterial({ color: def.theme.ground }));
  // Mesas
  makeProps(g, scatter(track, rng, n(22), { minDist: 50, pad: 160, scale: [0.7, 1.6] }), [
    { geo: new THREE.CylinderGeometry(22, 28, 40, 10), y: 20, colors: [0xe58f4e, 0xd9783f, 0xf0a05c] },
    { geo: new THREE.CylinderGeometry(15, 19, 22, 8), y: 51, colors: [0xf2b06a, 0xe8a05a] },
  ], rng);
  // Pyramids
  makeProps(g, scatter(track, rng, n(6), { minDist: 0, ring: [140, 260], scale: [1, 1.8] }), [
    { geo: new THREE.ConeGeometry(14, 16, 4), y: 8, colors: [0xf6d27a, 0xeec36a] },
  ], rng);
  // Dunes
  makeProps(g, scatter(track, rng, n(22), { minDist: 45, pad: 150, scale: [0.8, 1.8] }), [
    { geo: new THREE.SphereGeometry(30, 12, 8), y: 0, sy: 0.25, colors: [0xf9d08b, 0xf3c378, 0xffd99a] },
  ], rng);
  // Cacti (toy style: stretched balls)
  makeProps(g, scatter(track, rng, n(120), { minDist: 14, pad: 100, scale: [0.8, 1.5] }), [
    { geo: new THREE.SphereGeometry(1, 8, 6), y: 3.4, sx: 1, sy: 3.4, sz: 1, colors: [0x4cc46a, 0x3fb35e] },
    { geo: new THREE.SphereGeometry(1, 8, 6), y: 3.8, sx: 0.6, sy: 1.5, sz: 0.6, ox: 1.5, colors: [0x4cc46a] },
    { geo: new THREE.SphereGeometry(1, 8, 6), y: 3.2, sx: 0.6, sy: 1.5, sz: 0.6, ox: -1.5, colors: [0x4cc46a] },
    { geo: new THREE.SphereGeometry(0.4, 6, 5), y: 6.9, colors: [0xff8fc7, 0xffd23f] },
  ], rng);
  // Rocks
  makeProps(g, scatter(track, rng, n(40), { minDist: 14, pad: 100, scale: [0.8, 2] }), [
    { geo: new THREE.IcosahedronGeometry(2.2, 0), y: 1, colors: [0xb77a4a, 0xa56a3f, 0xc98a55] },
  ], rng);
}

function candy(g: THREE.Group, track: Track, def: TrackDef, rng: Rng, n: (c: number) => number): void {
  const checker = canvasTex(64, 64, 70, (c) => {
    c.fillStyle = '#b8f5d0'; c.fillRect(0, 0, 64, 64);
    c.fillStyle = '#ffd1ea'; c.fillRect(0, 0, 32, 32); c.fillRect(32, 32, 32, 32);
  });
  groundPlane(g, new THREE.MeshLambertMaterial({ map: checker }));
  const bright = [0xff5fa2, 0x7ad7ff, 0xffd23f, 0xb28cff, 0x7cf29a, 0xff8a3d];
  // Lollipops
  makeProps(g, scatter(track, rng, n(80), { minDist: 16, pad: 90, scale: [0.8, 1.5] }), [
    { geo: new THREE.CylinderGeometry(0.25, 0.25, 8, 6), y: 4, colors: [0xffffff] },
    { geo: new THREE.SphereGeometry(3, 12, 8), y: 9.3, sz: 0.25, colors: bright },
  ], rng);
  // Gumdrops
  makeProps(g, scatter(track, rng, n(80), { minDist: 14, pad: 90, scale: [0.8, 1.6] }), [
    { geo: new THREE.SphereGeometry(2.4, 10, 8), y: 1, sy: 0.85, colors: bright },
  ], rng);
  // Donuts
  makeProps(g, scatter(track, rng, n(24), { minDist: 28, pad: 100, scale: [0.9, 1.5] }), [
    { geo: new THREE.TorusGeometry(4, 1.6, 8, 16), y: 3.6, colors: [0xff8fc7, 0xe9b36b, 0x9be7ff] },
  ], rng);
  // Cupcakes
  makeProps(g, scatter(track, rng, n(28), { minDist: 16, pad: 90, scale: [0.9, 1.4] }), [
    { geo: new THREE.CylinderGeometry(2.4, 1.8, 2.6, 12), y: 1.3, colors: [0xffd1a3, 0xf0b27a] },
    { geo: new THREE.SphereGeometry(2.6, 10, 8), y: 3.4, sy: 0.8, colors: [0xff8fc7, 0x9be7ff, 0xfff6fb] },
    { geo: new THREE.SphereGeometry(0.6, 8, 6), y: 5.5, colors: [0xff2d55] },
  ], rng);
  clouds(g, track, rng, n(16), 0xffd9ef);
  void def;
}

/** One big eye-catching landmark per theme, placed away from the road. */
function landmark(g: THREE.Group, track: Track, def: TrackDef, rng: Rng): void {
  const b = track.bounds;
  let x = b.cx, z = b.cz - b.radius - 90;
  for (let i = 0; i < 80; i++) {
    const a = rng() * Math.PI * 2;
    const r = b.radius + 40 + rng() * 60;
    const tx = b.cx + Math.cos(a) * r, tz = b.cz + Math.sin(a) * r;
    if (track.farFrom(tx, tz, 70)) { x = tx; z = tz; break; }
  }
  const holder = new THREE.Group();
  holder.position.set(x, 0, z);
  holder.rotation.y = rng() * Math.PI * 2;
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, px: number, py: number, pz: number, o = 0.5): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.castShadow = true;
    if (o > 0) addOutline(m, o);
    holder.add(m);
    return m;
  };
  switch (def.scenery) {
    case 'tropical': {   // volcano with glowing lava
      mesh(new THREE.ConeGeometry(40, 60, 18), toon(0x8a5a3a), 0, 30, 0, 0.6);
      mesh(new THREE.ConeGeometry(9, 14, 14), new THREE.MeshBasicMaterial({ color: 0xff6a2a }), 0, 53, 0, 0);
      for (let i = 0; i < 3; i++) mesh(new THREE.SphereGeometry(6 - i, 8, 6), toon(0xdddddd), i * 3, 68 + i * 9, i * 2, 0.3);
      break;
    }
    case 'neon': {       // slowly turning ferris wheel
      const glow = (c: number) => new THREE.MeshBasicMaterial({ color: c });
      const wheel = new THREE.Group();
      wheel.position.y = 34;
      wheel.add(new THREE.Mesh(new THREE.TorusGeometry(28, 0.9, 8, 40), glow(0x2ff3ff)));
      for (let k = 0; k < 8; k++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.5, 56, 0.5), glow(0xff3fd0));
        spoke.rotation.z = (k * Math.PI) / 8;
        wheel.add(spoke);
      }
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const cab = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), glow(k % 2 ? 0xffe066 : 0xff3fd0));
        cab.position.set(Math.cos(a) * 28, Math.sin(a) * 28, 0);
        wheel.add(cab);
      }
      holder.add(wheel);
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(1.4, 40, 1.4), toon(0x3a2f6e));
        leg.position.set(sx * 9, 17, 0);
        leg.rotation.z = -sx * 0.4;
        holder.add(leg);
      }
      track.addAnimator((dt) => { wheel.rotation.z += dt * 0.12; });
      break;
    }
    case 'frozen': {     // ice castle
      const ice = toon(0xb6e6ff), roof = toon(0xffffff);
      mesh(new THREE.CylinderGeometry(7, 7, 30, 10), ice, 0, 15, 0, 0.5);
      mesh(new THREE.ConeGeometry(9, 14, 10), roof, 0, 37, 0, 0.5);
      for (const [cx, cz] of [[-16, -16], [16, -16], [-16, 16], [16, 16]]) {
        mesh(new THREE.CylinderGeometry(3.6, 3.6, 20, 8), ice, cx, 10, cz, 0.4);
        mesh(new THREE.ConeGeometry(4.8, 8, 8), roof, cx, 24, cz, 0.4);
      }
      mesh(new THREE.BoxGeometry(32, 10, 3), ice, 0, 5, -16, 0.4);
      mesh(new THREE.BoxGeometry(32, 10, 3), ice, 0, 5, 16, 0.4);
      mesh(new THREE.BoxGeometry(3, 10, 32), ice, -16, 5, 0, 0.4);
      mesh(new THREE.BoxGeometry(3, 10, 32), ice, 16, 5, 0, 0.4);
      break;
    }
    case 'desert': {     // big rock arch
      const arch = new THREE.Mesh(new THREE.TorusGeometry(26, 9, 10, 22, Math.PI), toon(0xe58f4e));
      arch.castShadow = true;
      holder.add(arch);
      mesh(new THREE.SphereGeometry(7, 10, 8), toon(0xd9783f), 30, 2, 8, 0.4);
      mesh(new THREE.SphereGeometry(5, 10, 8), toon(0xf0a05c), -32, 1, -6, 0.4);
      break;
    }
    case 'candy': {      // giant ice-cream cone
      const cone = mesh(new THREE.ConeGeometry(14, 40, 14), toon(0xe9b36b), 0, 20, 0, 0.6);
      cone.rotation.x = Math.PI;
      mesh(new THREE.SphereGeometry(14, 14, 10), toon(0xff8fc7), 0, 46, 0, 0.6);
      mesh(new THREE.SphereGeometry(12, 14, 10), toon(0xfff6fb), 0, 62, 0, 0.6);
      mesh(new THREE.SphereGeometry(10, 14, 10), toon(0x9be7ff), 0, 76, 0, 0.6);
      mesh(new THREE.SphereGeometry(2.6, 10, 8), toon(0xff2d55), 0, 88, 0, 0.3);
      break;
    }
  }
  g.add(holder);
}

/** Builds everything around the road for the chosen track. */
export function buildScenery(def: TrackDef, track: Track, density: number): THREE.Group {
  const g = new THREE.Group();
  const rng = hashRng(def.id);
  const n = (c: number) => Math.max(1, Math.round(c * density));
  switch (def.scenery) {
    case 'tropical': tropical(g, track, def, rng, n); break;
    case 'neon': neon(g, track, def, rng, n); break;
    case 'frozen': frozen(g, track, def, rng, n); break;
    case 'desert': desert(g, track, def, rng, n); break;
    case 'candy': candy(g, track, def, rng, n); break;
  }
  landmark(g, track, def, rng);
  return g;
}
