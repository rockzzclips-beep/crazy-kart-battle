import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { toon, toonGradient, addOutline, isOutlineMaterial } from './toon';

export type KartStyle =
  | 'buggy' | 'racer' | 'cruiser' | 'rocket' | 'monster'
  | 'bubble' | 'wedge' | 'pickup' | 'hotrod' | 'saucer';

export interface KartSpec {
  bodyColor: number;
  accentColor: number;
  style: KartStyle;
  name?: string;
}

/** One kart design in the garage. The first three are free; the rest are bought with coins at a level. */
export interface KartDesign {
  style: KartStyle;
  name: string;
  blurb: string;
  cost: number;      // coins
  level: number;     // player level needed
}

/** The order here is the kart number used everywhere (profile, lobby, server). Keep it at KART_COUNT entries. */
export const KART_DESIGNS: KartDesign[] = [
  { style: 'buggy', name: 'Buggy', blurb: 'Round, bouncy and friendly. A great first kart.', cost: 0, level: 1 },
  { style: 'racer', name: 'Racer', blurb: 'Pointed nose, open wheels and a big rear wing.', cost: 0, level: 1 },
  { style: 'cruiser', name: 'Cruiser', blurb: 'Wide and chunky with a roll bar.', cost: 0, level: 1 },
  { style: 'rocket', name: 'Rocket', blurb: 'Long and slim with a tall tail fin.', cost: 250, level: 2 },
  { style: 'monster', name: 'Monster', blurb: 'Giant wheels, a roll cage and a bull bar.', cost: 400, level: 3 },
  { style: 'bubble', name: 'Bubble Bug', blurb: 'A glassy dome on a round little body.', cost: 300, level: 4 },
  { style: 'wedge', name: 'Wedge', blurb: 'Low and flat with side pods and a huge wing.', cost: 500, level: 5 },
  { style: 'pickup', name: 'Pickup', blurb: 'Hauls a bed full of crates.', cost: 350, level: 6 },
  { style: 'hotrod', name: 'Hot Rod', blurb: 'Blower engine, tall pipes and flame decals.', cost: 600, level: 7 },
  { style: 'saucer', name: 'Saucer', blurb: 'A flying-saucer kart with a glass dome.', cost: 800, level: 8 },
];

/** Paint jobs: body colour + accent colour. */
export interface Paint { name: string; body: number; accent: number; cost: number; level: number }
export const PAINTS: Paint[] = [
  { name: 'Cherry', body: 0xff4f6d, accent: 0xffd23f, cost: 0, level: 1 },
  { name: 'Ocean', body: 0x2f9bff, accent: 0xffffff, cost: 0, level: 1 },
  { name: 'Lime', body: 0x3fd97a, accent: 0xff5fa2, cost: 0, level: 1 },
  { name: 'Sunny', body: 0xffc92a, accent: 0x2a2d3a, cost: 120, level: 1 },
  { name: 'Grape', body: 0xa66bff, accent: 0xffe14d, cost: 120, level: 2 },
  { name: 'Bubblegum', body: 0xff8fd0, accent: 0x3bb4ff, cost: 200, level: 3 },
  { name: 'Midnight', body: 0x2d3150, accent: 0x31e0ff, cost: 300, level: 5 },
  { name: 'Gold', body: 0xf2b705, accent: 0xffffff, cost: 500, level: 6 },
];

export function kartSpec(kart: number, paint: number): KartSpec {
  const d = KART_DESIGNS[kart] ?? KART_DESIGNS[0];
  const p = PAINTS[paint] ?? PAINTS[0];
  return { style: d.style, bodyColor: p.body, accentColor: p.accent, name: d.name };
}

interface StyleCfg {
  shell: 'capsule' | 'sphere' | 'box';
  sx: number; sy: number; sz: number;     // capsule stretch (width, length, height); sx is also the width factor of spheres and boxes
  half: number;                           // half the body length
  hy: number;                             // half the body height
  lift: number;                           // body raised above the axles
  front: number; rear: number;            // wheel z positions
  wheelX: number; wheelR: number; wheelW: number; rearScale: number;
  seatZ: number;
  fenders: boolean;
  nose: 'bumper' | 'cone' | 'plow' | 'none';
  noseLen: number;
  canopy: boolean;
  lampX: number; lampZ: number;           // brake / head light position
  stripes: boolean;
}

const BASE = { shell: 'capsule', lift: 0, rearScale: 1, fenders: true, nose: 'bumper', noseLen: 1.5, canopy: false, lampX: 0.5, lampZ: 0.93, stripes: true } as const;

const STYLES: Record<KartStyle, StyleCfg> = {
  buggy: { ...BASE, sx: 1.25, sy: 1.0, sz: 0.8, half: 1.7, hy: 0.6, front: 1.25, rear: -1.15, wheelX: 1.3, wheelR: 0.55, wheelW: 0.55, seatZ: -0.4 },
  racer: { ...BASE, sx: 0.95, sy: 1.25, sz: 0.6, half: 2.125, hy: 0.45, front: 1.55, rear: -1.45, wheelX: 1.15, wheelR: 0.5, wheelW: 0.5, seatZ: -0.55, fenders: false, nose: 'cone' },
  cruiser: { ...BASE, sx: 1.45, sy: 0.9, sz: 1.0, half: 1.53, hy: 0.75, front: 1.1, rear: -1.05, wheelX: 1.45, wheelR: 0.62, wheelW: 0.6, seatZ: -0.35 },
  rocket: { ...BASE, sx: 0.8, sy: 1.45, sz: 0.55, half: 2.465, hy: 0.4125, front: 1.7, rear: -1.6, wheelX: 1.05, wheelR: 0.45, wheelW: 0.42, seatZ: -0.75, fenders: false, nose: 'cone', noseLen: 2.1 },
  monster: { ...BASE, sx: 1.3, sy: 0.85, sz: 1.05, half: 1.445, hy: 0.7875, lift: 0.55, front: 1.15, rear: -1.1, wheelX: 1.55, wheelR: 0.85, wheelW: 0.8, seatZ: -0.3, fenders: false, nose: 'plow' },
  bubble: { ...BASE, shell: 'sphere', sx: 1.2, sy: 1, sz: 1, half: 1.3, hy: 0.85, front: 0.95, rear: -0.9, wheelX: 1.2, wheelR: 0.5, wheelW: 0.5, seatZ: -0.15, nose: 'none', canopy: true, lampX: 0.35, lampZ: 0.8, stripes: false },
  wedge: { ...BASE, shell: 'box', sx: 1.5, sy: 1, sz: 1, half: 1.9, hy: 0.4, front: 1.4, rear: -1.3, wheelX: 1.4, wheelR: 0.5, wheelW: 0.6, seatZ: -0.5, fenders: false, nose: 'none', lampX: 0.7 },
  pickup: { ...BASE, sx: 1.35, sy: 1.0, sz: 0.7, half: 1.7, hy: 0.525, front: 1.3, rear: -1.2, wheelX: 1.4, wheelR: 0.6, wheelW: 0.55, seatZ: 0.15 },
  hotrod: { ...BASE, sx: 0.95, sy: 1.3, sz: 0.6, half: 2.21, hy: 0.45, front: 1.55, rear: -1.45, wheelX: 1.2, wheelR: 0.42, wheelW: 0.45, rearScale: 1.5, seatZ: -0.6, fenders: false, nose: 'none' },
  saucer: { ...BASE, shell: 'sphere', sx: 1.75, sy: 1, sz: 1, half: 1.7, hy: 0.5, lift: 0.1, front: 1.1, rear: -1.05, wheelX: 1.35, wheelR: 0.5, wheelW: 0.5, seatZ: -0.1, fenders: false, nose: 'none', canopy: true, lampX: 0.7, lampZ: 0.78, stripes: false },
};

const TWO_PI = Math.PI * 2;

/**
 * Many small meshes = many draw calls = slow phones. This joins every mesh inside `src`
 * into ONE mesh per material (so a whole kart body becomes a handful of draw calls).
 */
function mergeByMaterial(src: THREE.Object3D, dest: THREE.Object3D): void {
  src.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  src.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    const mat = m.material as THREE.Material;
    const list = groups.get(mat);
    if (list) list.push(g); else groups.set(mat, [g]);
  });
  groups.forEach((geos, mat) => {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = !isOutlineMaterial(mat);
    dest.add(mesh);
  });
}

/** What the model needs each frame to animate itself. */
export interface KartVisual {
  speed: number;
  steer: number;        // -1..1, +1 = left
  throttle: boolean;
  braking: boolean;
  drifting: boolean;
  driftDir: number;
  boosting: boolean;
  boostColor: number;   // flame colour
  airborne: boolean;
  vy: number;
  shield: boolean;
}

/**
 * A chunky cartoon kart built from simple shapes, drawn with cel shading and outlines.
 * The kart faces +Z. Wheels spin, front wheels steer, the body leans, bounces,
 * stretches in the air and squashes on landing; the driver's scarf flutters.
 */
export class KartModel {
  readonly root = new THREE.Group();
  readonly spec: KartSpec;
  private readonly body = new THREE.Group();
  private readonly frontPivots: THREE.Group[] = [];
  private readonly spinners: THREE.Group[] = [];
  private readonly scarf: THREE.Group[] = [];
  private readonly flames: THREE.Mesh[] = [];
  private readonly brakeMat: THREE.MeshToonMaterial;
  private readonly bubble: THREE.Mesh;
  private readonly wheelR: number;
  private flameBaseZ = -2;
  private spin = 0;
  private roll = 0;
  private pitch = 0;
  private time = 0;
  private squash = 0;
  private wasAir = false;

  /** detail 'low' skips tiny extras (scarf, glow, steering wheel) for CPU karts on phones. */
  constructor(spec: KartSpec, detail: 'high' | 'low' = 'high') {
    this.spec = spec;
    const high = detail === 'high';
    const stat = new THREE.Group();   // static parts, merged at the end
    const cfg = STYLES[spec.style];
    this.wheelR = cfg.wheelR;
    this.root.add(this.body);

    // Shield bubble (hidden until a shield is active)
    this.bubble = new THREE.Mesh(
      new THREE.SphereGeometry(2.9, 18, 14),
      new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.3, depthWrite: false }),
    );
    this.bubble.position.y = 1.3;
    this.bubble.visible = false;
    this.root.add(this.bubble);

    const bodyMat = toon(spec.bodyColor);
    const accentMat = toon(spec.accentColor);
    const darkMat = toon(0x2a2d3a);
    const whiteMat = toon(0xffffff);
    const chromeMat = toon(0xc9cfdd);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff2a0 });
    this.brakeMat = toon(0x992222, { emissive: 0x220000 });

    const add = (mesh: THREE.Mesh, x: number, y: number, z: number, outline = 0, dynamic = false): THREE.Mesh => {
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      if (outline > 0) addOutline(mesh, outline);
      (dynamic ? this.body : stat).add(mesh);
      return mesh;
    };
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, o = 0, dynamic = false) =>
      add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat), x, y, z, o, dynamic);
    const cyl = (r: number, len: number, mat: THREE.Material, x: number, y: number, z: number, o = 0, axis: 'y' | 'z' = 'y') => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat);
      if (axis === 'z') m.rotation.x = Math.PI / 2;
      return add(m, x, y, z, o);
    };

    // ---- Main body ----
    const half = cfg.half;
    const bodyY = 0.25 + cfg.hy + cfg.lift;
    const top = bodyY + cfg.hy;
    let shell: THREE.Mesh;
    if (cfg.shell === 'capsule') {
      // A rounded capsule lying along Z. Its scale is (width, length, height) before it is rotated flat.
      shell = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 1.9, 6, 14), bodyMat);
      shell.rotation.x = Math.PI / 2;
      shell.scale.set(cfg.sx, cfg.sy, cfg.sz);
    } else if (cfg.shell === 'sphere') {
      shell = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), bodyMat);
      shell.scale.set(0.75 * cfg.sx, cfg.hy, half);
    } else {
      shell = new THREE.Mesh(new THREE.BoxGeometry(1.5 * cfg.sx, cfg.hy * 2, half * 2), bodyMat);
    }
    add(shell, 0, bodyY, 0);
    addOutline(shell, 0.07);

    // Racing stripes
    if (cfg.stripes) for (const x of [-0.24, 0.24]) box(0.16, 0.05, half * 1.2, accentMat, x, top + 0.005, 0.1);

    // Front end
    if (cfg.nose === 'cone') {
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.55, cfg.noseLen, 12), accentMat);
      nose.rotation.x = Math.PI / 2;
      add(nose, 0, bodyY - 0.1, half + cfg.noseLen * 0.3, 0.06);
      if (spec.style === 'racer') box(2.5, 0.1, 0.55, accentMat, 0, 0.3, half + 0.35, 0.04);     // front wing
    } else if (cfg.nose === 'plow') {
      box(2.0, 0.55, 0.25, darkMat, 0, bodyY - 0.05, half + 0.1, 0.04);                          // grille
      for (const x of [-0.7, 0, 0.7]) box(0.12, 0.5, 0.08, chromeMat, x, bodyY - 0.05, half + 0.26);
      const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 1.9, 4, 8), chromeMat);
      bar.rotation.z = Math.PI / 2;
      add(bar, 0, bodyY - 0.45, half + 0.3, 0.04);
    } else if (cfg.nose === 'bumper') {
      const bumper = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 1.6 * cfg.sx, 4, 8), chromeMat);
      bumper.rotation.z = Math.PI / 2;
      add(bumper, 0, bodyY - 0.15, half + 0.05, 0.04);
    }

    // Cockpit
    const seatZ = cfg.seatZ;
    box(1.0, 0.3, 1.0, darkMat, 0, top - 0.05, seatZ);
    box(1.0, 0.8, 0.2, darkMat, 0, top + 0.4, seatZ - 0.5, 0.03);

    // Driver: torso, big helmet with visor and stripe
    box(0.7, 0.55, 0.45, whiteMat, 0, top + 0.45, seatZ - 0.1, 0.03);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.52, 16, 12), accentMat);
    helmet.scale.set(1, 0.95, 1.05);
    add(helmet, 0, top + 1.1, seatZ - 0.1, 0.05);
    box(0.72, 0.24, 0.3, darkMat, 0, top + 1.1, seatZ + 0.32);
    box(0.12, 0.05, 0.9, whiteMat, 0, top + 1.62, seatZ - 0.1);

    // Glass dome (bubble and saucer): a see-through half sphere over the driver
    if (cfg.canopy) {
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(1.1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshToonMaterial({ color: 0xaee7ff, gradientMap: toonGradient(), transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }),
      );
      dome.scale.set(0.95, 1.6, 1.15);
      dome.position.set(0, top - 0.05, seatZ - 0.1);
      this.body.add(dome);
    }

    // Steering wheel
    if (high) {
      const wheelTorus = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.05, 6, 14), darkMat);
      wheelTorus.rotation.x = -0.9;
      add(wheelTorus, 0, top + 0.3, seatZ + 0.7);
    }

    // Scarf: a chain of small pieces that flutter behind the head
    let parent: THREE.Object3D = this.body;
    for (let i = 0; high && i < 3 && !cfg.canopy; i++) {
      const g = new THREE.Group();
      g.position.set(0, i === 0 ? top + 1.0 : 0, i === 0 ? seatZ - 0.55 : -0.42);
      const piece = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 0.45), i % 2 === 0 ? accentMat : whiteMat);
      piece.position.z = -0.21;
      g.add(piece);
      parent.add(g);
      this.scarf.push(g);
      parent = g;
    }

    // Exhaust pipes with flames
    const pipeGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.8, 8);
    const flameGeo = new THREE.ConeGeometry(0.22, 1.4, 8);
    this.flameBaseZ = -(half + 0.15);
    for (const x of [-0.5, 0.5]) {
      const pipe = new THREE.Mesh(pipeGeo, chromeMat);
      pipe.rotation.x = Math.PI / 2;
      add(pipe, x, bodyY + 0.15, -(half - 0.1), 0.03);
      const f = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({ color: 0xff8a1f, transparent: true, opacity: 0.9 }));
      f.rotation.x = -Math.PI / 2;        // tip points backwards
      f.position.set(x, bodyY + 0.15, this.flameBaseZ - 0.7);
      f.visible = false;
      this.body.add(f);
      this.flames.push(f);
    }

    // Lights
    const headGeo = new THREE.SphereGeometry(0.2, 8, 6);
    for (const x of [-cfg.lampX, cfg.lampX]) {
      const h = new THREE.Mesh(headGeo, lightMat);
      h.position.set(x, bodyY + 0.05, half * cfg.lampZ);
      this.body.add(h);
      box(0.4, 0.2, 0.12, this.brakeMat, x, bodyY + 0.2, -half * cfg.lampZ, 0, true);
    }

    // ---- Style-specific parts (the things that make each kart different) ----
    const tz = -(half - 0.25);       // where the rear parts sit
    switch (spec.style) {
      case 'buggy':
        for (const x of [-0.7, 0.7]) box(0.1, 0.7, 0.1, darkMat, x, top + 0.3, tz);
        box(2.1, 0.12, 0.55, accentMat, 0, top + 0.7, tz, 0.04);
        for (const x of [-1.05, 1.05]) box(0.08, 0.4, 0.62, accentMat, x, top + 0.7, tz);
        break;
      case 'racer':
        for (const x of [-0.5, 0.5]) box(0.1, 0.9, 0.1, darkMat, x, top + 0.4, -(half - 0.2));
        box(1.9, 0.1, 0.5, accentMat, 0, top + 0.85, -(half - 0.2), 0.04);
        box(1.9, 0.1, 0.5, bodyMat, 0, top + 0.6, -(half - 0.2), 0.04);
        break;
      case 'cruiser': {
        const bar = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.09, 6, 14, Math.PI), accentMat);
        add(bar, 0, top, -0.95, 0.03);
        break;
      }
      case 'rocket':
        box(0.14, 1.3, 1.0, bodyMat, 0, top + 0.6, -(half - 0.7), 0.05);                  // tall tail fin
        box(1.7, 0.08, 0.55, accentMat, 0, top + 0.25, -(half - 0.35), 0.03);             // stabilisers
        for (const x of [-0.55, 0.55]) cyl(0.2, 1.1, chromeMat, x, bodyY + 0.05, -(half - 0.45), 0.03, 'z');   // booster tubes
        break;
      case 'monster': {
        // Roll cage with a light bar
        for (const x of [-0.85, 0.85]) {
          box(0.12, 1.5, 0.12, chromeMat, x, top + 0.75, seatZ + 0.7);
          box(0.12, 1.5, 0.12, chromeMat, x, top + 0.75, seatZ - 0.75);
          box(0.12, 0.12, 1.6, chromeMat, x, top + 1.5, seatZ - 0.03);
        }
        box(1.8, 0.12, 0.12, chromeMat, 0, top + 1.5, seatZ + 0.7);
        box(1.7, 0.2, 0.22, lightMat, 0, top + 1.66, seatZ + 0.7, 0.03, false);
        break;
      }
      case 'bubble': {
        // A coloured band around the middle, like a beetle
        const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 6, 24), accentMat);
        band.scale.set(0.9, cfg.hy * 0.98, 1);
        add(band, 0, bodyY, -0.15);
        for (const x of [-1, 1]) {
          const mirror = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), chromeMat);
          add(mirror, x * 1.0, top - 0.1, seatZ + 0.55, 0.03);
        }
        break;
      }
      case 'wedge':
        box(2.7, 0.1, 0.7, accentMat, 0, 0.32, half + 0.3, 0.04);                          // splitter
        for (const x of [-1, 1]) box(0.34, 0.45, 1.7, bodyMat, x * (cfg.sx * 0.75 + 0.2), bodyY - 0.05, -0.2, 0.04);   // side pods
        for (const x of [-0.8, 0.8]) box(0.1, 0.75, 0.1, darkMat, x, top + 0.35, tz);
        box(2.7, 0.12, 0.7, accentMat, 0, top + 0.8, tz, 0.04);                            // big wing
        for (const x of [-1.35, 1.35]) box(0.08, 0.4, 0.74, bodyMat, x, top + 0.8, tz);
        break;
      case 'pickup': {
        // Hood at the front, open bed with crates at the back
        box(cfg.sx * 1.15, 0.5, 1.1, bodyMat, 0, top + 0.1, half - 0.75, 0.05);
        box(cfg.sx * 1.15, 0.12, 1.5, darkMat, 0, top + 0.02, -(half - 0.95));
        for (const x of [-1, 1]) box(0.12, 0.5, 1.5, bodyMat, x * (cfg.sx * 0.62), top + 0.25, -(half - 0.95), 0.03);
        box(cfg.sx * 1.25, 0.5, 0.12, bodyMat, 0, top + 0.25, -(half - 0.2), 0.03);
        box(0.55, 0.55, 0.55, accentMat, -0.35, top + 0.35, -(half - 0.85), 0.03);
        box(0.5, 0.45, 0.5, whiteMat, 0.35, top + 0.3, -(half - 0.85), 0.03);
        break;
      }
      case 'hotrod':
        box(0.85, 0.5, 1.0, chromeMat, 0, top + 0.25, half - 0.9, 0.04);                   // blower on the hood
        for (const x of [-0.25, 0.25]) cyl(0.09, 0.7, chromeMat, x, top + 0.8, half - 0.9, 0.02);   // tall stacks
        for (const x of [-1, 1]) {                                                         // flame decals along the sides
          const fl = new THREE.Mesh(new THREE.ConeGeometry(0.2, 1.1, 6), accentMat);
          fl.rotation.x = -Math.PI / 2;
          add(fl, x * (cfg.sx * 0.75 * 0.62), bodyY + 0.02, half - 1.0, 0.0);
        }
        break;
      case 'saucer': {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.1, 6, 28), accentMat);
        ring.rotation.x = Math.PI / 2;
        ring.scale.set(0.75 * cfg.sx, half, 1);
        add(ring, 0, bodyY - 0.05, 0, 0.0);
        break;
      }
    }

    // ---- Wheels (shared geometry = cheaper) ----
    const W = cfg.wheelW;
    const tireMat = toon(0x1c1c22);
    const rimMat = toon(0xf2f2f7);
    const fenderMat = toon(spec.bodyColor, { side: THREE.DoubleSide });
    const geoCache = new Map<number, THREE.BufferGeometry[]>();
    const wheelGeos = (R: number): THREE.BufferGeometry[] => {
      let g = geoCache.get(R);
      if (!g) {
        g = [
          new THREE.CylinderGeometry(R, R, W, 18),
          new THREE.CylinderGeometry(R * 0.6, R * 0.6, W + 0.04, 12),
          new THREE.CylinderGeometry(0.1, 0.1, W + 0.12, 6),
          new THREE.BoxGeometry(W + 0.05, 0.12, R * 1.5),
        ];
        geoCache.set(R, g);
      }
      return g;
    };

    const addWheel = (x: number, z: number, front: boolean) => {
      const R = front ? cfg.wheelR : cfg.wheelR * cfg.rearScale;
      const [tireGeo, rimGeo, boltGeo, markGeo] = wheelGeos(R);
      const pivot = new THREE.Group();
      pivot.position.set(x, R, z);
      const spinner = new THREE.Group();
      const parts = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.rotation.z = Math.PI / 2;
      addOutline(tire, 0.05);
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.rotation.z = Math.PI / 2;
      parts.add(tire, rim);
      if (high) {
        const bolt = new THREE.Mesh(boltGeo, accentMat);
        bolt.rotation.z = Math.PI / 2;
        parts.add(bolt, new THREE.Mesh(markGeo, accentMat));
      } else {
        parts.add(new THREE.Mesh(markGeo, accentMat));   // keeps the wheel spin visible
      }
      mergeByMaterial(parts, spinner);
      pivot.add(spinner);
      this.root.add(pivot);
      this.spinners.push(spinner);
      if (front) this.frontPivots.push(pivot);

      if (cfg.fenders) {
        // Fender: an upside-down half pipe over the wheel
        const fender = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.15, R + 0.15, W + 0.14, 16, 1, true, 0, Math.PI), fenderMat);
        fender.rotation.z = Math.PI / 2;
        fender.position.set(x, R, z);
        stat.add(fender);
      }
    };
    addWheel(-cfg.wheelX, cfg.front, true);
    addWheel(cfg.wheelX, cfg.front, true);
    addWheel(-cfg.wheelX, cfg.rear, false);
    addWheel(cfg.wheelX, cfg.rear, false);

    // All static body parts become a handful of meshes
    mergeByMaterial(stat, this.body);

    // Glowing underside, so the kart looks like it is hovering on its own light
    if (!high) return;
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.wheelX * 2 + 1.2, half * 2 + 1),
      new THREE.MeshBasicMaterial({
        color: spec.accentColor, transparent: true, opacity: 0.3,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.08;
    this.root.add(glow);
  }

  update(dt: number, v: KartVisual): void {
    this.time += dt;
    this.spin = (this.spin + (v.speed / this.wheelR) * dt) % TWO_PI;
    for (const sp of this.spinners) sp.rotation.x = this.spin;
    for (const p of this.frontPivots) p.rotation.y = v.steer * 0.45;

    const speedFactor = Math.min(Math.abs(v.speed) / 30, 1);
    let targetRoll = v.steer * speedFactor * 0.08;
    if (v.drifting) targetRoll += v.driftDir * 0.05;
    let targetPitch = v.braking && v.speed > 1 ? 0.05 : v.throttle ? -0.025 : 0;
    if (v.airborne) targetPitch = Math.max(-0.35, Math.min(0.35, -v.vy * 0.02));
    const k = 1 - Math.exp(-8 * dt);
    this.roll += (targetRoll - this.roll) * k;
    this.pitch += (targetPitch - this.pitch) * k;

    this.body.rotation.z = this.roll;
    this.body.rotation.x = this.pitch;
    this.body.position.y = v.airborne ? 0 : Math.sin(this.time * 22) * 0.03 * speedFactor;

    // Squash and stretch: long in the air, flat on landing
    if (this.wasAir && !v.airborne) this.squash = 1;
    this.wasAir = v.airborne;
    this.squash = Math.max(0, this.squash - dt * 5);
    const stretch = v.airborne ? Math.max(-0.07, Math.min(0.07, v.vy * 0.006)) : 0;
    const sy = 1 + stretch - 0.12 * this.squash;
    this.body.scale.set(1 - (sy - 1) * 0.5, sy, 1 - (sy - 1) * 0.5);

    // Scarf flutter
    this.scarf.forEach((g, i) => {
      g.rotation.y = Math.sin(this.time * 9 + i * 0.8) * (0.12 + 0.45 * speedFactor);
      g.rotation.x = -0.15 * speedFactor;
    });

    this.bubble.visible = v.shield;
    if (v.shield) this.bubble.scale.setScalar(1 + Math.sin(this.time * 8) * 0.05);

    this.brakeMat.emissive.setHex(v.braking ? 0xff2020 : 0x220000);
    this.brakeMat.color.setHex(v.braking ? 0xff4444 : 0x992222);

    for (const f of this.flames) {
      f.visible = v.boosting;
      if (v.boosting) {
        f.scale.y = 0.8 + Math.random() * 0.7;
        f.position.z = this.flameBaseZ - 0.7 * f.scale.y;
        (f.material as THREE.MeshBasicMaterial).color.setHex(v.boostColor);
      }
    }
  }

  dispose(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => x.dispose());
    });
  }
}
