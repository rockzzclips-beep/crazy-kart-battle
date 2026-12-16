import { Vec3, type Vec3Like } from './vec';
import type { TrackDef, ObstacleKind } from './trackDefs';

/**
 * Everything about a track that matters for DRIVING (road shape, walls, ramps, pads, obstacles,
 * the shortcut). No drawing code lives here, so the server can run exactly the same track
 * as the game does. The game's Track class adds the 3D meshes on top of this.
 */

/** Result of asking "where is this point relative to the road?" (object is reused each call). */
export interface TrackQuery {
  index: number;               // nearest road sample
  f: number;                   // fractional position along the road (index + a bit)
  lateral: number;             // sideways distance from the centre line (+ = right side)
  right: Vec3;
  tangent: Vec3;
}

export interface Obstacle { x: number; z: number; r: number; h: number; f: number; lat: number; kind: ObstacleKind }
export interface BranchQuery { dist: number; px: number; pz: number }
export interface Ramp { start: number; end: number; lat: number; w: number; h: number }
export interface PadZone { start: number; end: number; lat: number }

export const RAMP_LENGTH = 10;   // world units
export const RAMP_HEIGHT = 2.2;
export const BRANCH_HALF_WIDTH = 5;
export const BRANCH_SAMPLES = 40;
export const PAD_LENGTH = 8;

const OBSTACLE_SIZE: Record<ObstacleKind, { r: number; h: number }> = {
  barrel: { r: 1.0, h: 1.4 },
  cone: { r: 0.9, h: 1.5 },
  rock: { r: 1.1, h: 1.2 },
  ice: { r: 1.3, h: 1.4 },
  candy: { r: 1.1, h: 1.2 },
};

/** A smooth closed curve through the control points, with samples spaced evenly along its length. */
function spacedPoints(pts: [number, number][], n: number): Vec3[] {
  const m = pts.length;
  const dense: Vec3[] = [];
  for (let i = 0; i < m; i++) {
    const p0 = pts[(i - 1 + m) % m], p1 = pts[i], p2 = pts[(i + 1) % m], p3 = pts[(i + 2) % m];
    for (let k = 0; k < 300; k++) {
      const t = k / 300;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
      dense.push(new Vec3(f(p0[0], p1[0], p2[0], p3[0]), 0, f(p0[1], p1[1], p2[1], p3[1])));
    }
  }
  const cum = [0];
  for (let i = 0; i < dense.length; i++) cum.push(cum[i] + dense[i].distanceTo(dense[(i + 1) % dense.length]));
  const total = cum[cum.length - 1];
  const out: Vec3[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = (total * i) / n;
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const u = (target - cum[j]) / (cum[j + 1] - cum[j] || 1);
    const a = dense[j % dense.length], b = dense[(j + 1) % dense.length];
    out.push(new Vec3(a.x + (b.x - a.x) * u, 0, a.z + (b.z - a.z) * u));
  }
  return out;
}

export class TrackCore {
  readonly halfWidth: number;
  readonly sampleCount = 500;
  readonly centers: Vec3[] = [];
  readonly tangents: Vec3[] = [];
  readonly rights: Vec3[] = [];
  readonly checkpointIndices: number[];
  readonly length: number;
  readonly spacing: number;
  readonly obstacles: Obstacle[] = [];
  readonly ramps: Ramp[] = [];
  readonly pads: PadZone[] = [];
  readonly branchHalfWidth = BRANCH_HALF_WIDTH;
  /** Shortcut entry/exit road samples and which side of the road the corner's inside is on. */
  readonly shortcutZone = { a: 0, b: 0, inner: 1 };
  /** Boost pads in road coordinates (f = road sample, lat = sideways offset). */
  readonly padList: { f: number; lat: number }[] = [];
  readonly bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0, cx: 0, cz: 0, radius: 0 };
  /** Centre line of the shortcut dirt road. */
  readonly branch: Vec3[] = [];
  innerSide = 1;
  /** Places scenery must stay away from (road, shortcut, grandstands). */
  protected avoid: Vec3[] = [];

  private readonly q: TrackQuery = { index: 0, f: 0, lateral: 0, right: new Vec3(), tangent: new Vec3() };
  private readonly bq: BranchQuery = { dist: 0, px: 0, pz: 0 };

  constructor(readonly def: TrackDef) {
    this.halfWidth = def.halfWidth;
    const n = this.sampleCount;
    const pts = spacedPoints(def.points, n);
    this.centers.push(...pts);

    let len = 0;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const next = pts[(i + 1) % n];
      const t = new Vec3().subVectors(next, prev).setY(0).normalize();
      this.tangents.push(t);
      this.rights.push(new Vec3(-t.z, 0, t.x));            // tangent x up
      len += pts[i].distanceTo(next);
    }
    this.length = len;
    this.spacing = len / n;
    this.checkpointIndices = [0.25, 0.5, 0.75].map((f) => Math.floor(f * n));

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    const b = this.bounds;
    b.minX = minX; b.maxX = maxX; b.minZ = minZ; b.maxZ = maxZ;
    b.cx = (minX + maxX) / 2; b.cz = (minZ + maxZ) / 2;
    b.radius = Math.max(maxX - minX, maxZ - minZ) / 2;

    this.buildBranchPath();

    // Ramps, pads and obstacles (data only)
    for (const r of def.ramps) {
      const start = r.at * n;
      this.ramps.push({ start, end: start + RAMP_LENGTH / this.spacing, lat: r.lat, w: r.halfWidth, h: RAMP_HEIGHT });
    }
    for (const p of def.pads) {
      const start = p.at * n;
      const end = start + PAD_LENGTH / this.spacing;
      this.pads.push({ start, end, lat: p.lat });
      this.padList.push({ f: (start + end) / 2, lat: p.lat });
    }
    for (const o of def.obstacles) {
      const i = Math.round(o.at * n) % n;
      const p = this.centers[i].clone().addScaledVector(this.rights[i], o.lat);
      const size = OBSTACLE_SIZE[o.kind];
      this.obstacles.push({ x: p.x, z: p.z, r: size.r, h: size.h, f: i, lat: o.lat, kind: o.kind });
    }

    this.avoid = pts.filter((_, i) => i % 3 === 0).concat(this.branch);
    // Keep scenery out of the grandstands at the start line
    for (const side of [-1, 1]) {
      for (const dz of [-10, 0, 10]) {
        this.avoid.push(this.centers[0].clone()
          .addScaledVector(this.rights[0], side * (this.halfWidth + 14))
          .addScaledVector(this.tangents[0], dz));
      }
    }
  }

  /** Grid position (just behind the line) and facing direction. */
  getStart(): { position: Vec3; yaw: number; index: number } {
    const index = this.sampleCount - 12;
    const t = this.tangents[index];
    return { position: this.centers[index].clone(), yaw: Math.atan2(t.x, t.z), index };
  }

  /** Starting grid: two karts per row, rows 2 road samples apart. */
  gridPlace(slot: number): { x: number; z: number; yaw: number; index: number } {
    const n = this.sampleCount;
    const start = this.getStart().index;
    const row = Math.floor(slot / 2);
    const side = slot % 2 === 0 ? -1 : 1;
    const idx = (start - row * 2 + n) % n;
    const c = this.centers[idx], r = this.rights[idx], t = this.tangents[idx];
    return { x: c.x + r.x * side * 3.2, z: c.z + r.z * side * 3.2, yaw: Math.atan2(t.x, t.z), index: idx };
  }

  /** True when (x,z) is at least `minDist` away from the road and the shortcut. */
  farFrom(x: number, z: number, minDist: number): boolean {
    const m2 = minDist * minDist;
    for (const p of this.avoid) {
      const dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz < m2) return false;
    }
    return true;
  }

  /** Nearest road sample, searched around a previous guess (fast). */
  queryNearest(pos: Vec3Like, hint: number, window = 30): TrackQuery {
    const n = this.sampleCount;
    let best = hint;
    let bestD = Infinity;
    for (let k = -window; k <= window; k++) {
      const i = (hint + k + n) % n;
      const c = this.centers[i];
      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    const c = this.centers[best];
    const r = this.rights[best];
    const t = this.tangents[best];
    const along = ((pos.x - c.x) * t.x + (pos.z - c.z) * t.z) / this.spacing;
    this.q.index = best;
    this.q.f = best + Math.max(-1.5, Math.min(1.5, along));
    this.q.lateral = (pos.x - c.x) * r.x + (pos.z - c.z) * r.z;
    this.q.right.copy(r);
    this.q.tangent.copy(t);
    return this.q;
  }

  /** Height of the ground (ramps) at a position given as road coordinates. */
  groundHeight(f: number, lateral: number): number {
    for (const r of this.ramps) {
      if (f >= r.start && f <= r.end && Math.abs(lateral - r.lat) <= r.w) {
        return r.h * (f - r.start) / (r.end - r.start);
      }
    }
    return 0;
  }

  /** True when the position (in road coordinates) is on a boost pad. */
  onBoostPad(f: number, lateral: number): boolean {
    for (const p of this.pads) {
      if (f >= p.start && f <= p.end && Math.abs(lateral - p.lat) <= 3.2) return true;
    }
    return false;
  }

  /** Centre line of the shortcut dirt road (for CPU drivers). */
  get branchPath(): Vec3[] {
    return this.branch;
  }

  /** Distance to the shortcut centre line, plus the nearest point on it. */
  queryBranch(pos: Vec3Like): BranchQuery {
    return this.distToBranch(pos.x, pos.z);
  }

  distToBranch(x: number, z: number): BranchQuery {
    const pts = this.branch;
    let best = Infinity, bx = 0, bz = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      const len2 = abx * abx + abz * abz || 1;
      let u = ((x - a.x) * abx + (z - a.z) * abz) / len2;
      u = Math.max(0, Math.min(1, u));
      const px = a.x + abx * u, pz = a.z + abz * u;
      const d = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d < best) { best = d; bx = px; bz = pz; }
    }
    this.bq.dist = Math.sqrt(best);
    this.bq.px = bx;
    this.bq.pz = bz;
    return this.bq;
  }

  distToMainRoad(x: number, z: number): number {
    let best = Infinity;
    for (const c of this.centers) {
      const dx = x - c.x, dz = z - c.z;
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  private buildBranchPath(): void {
    const n = this.sampleCount;
    const { mid, half, bend } = this.def.shortcut;
    const i = Math.floor(mid * n);
    const a = i - half;
    const b = i + half;
    const t0 = this.tangents[i];
    const t1 = this.tangents[(i + 4) % n];
    const inner = t0.x * t1.z - t0.z * t1.x < 0 ? -1 : 1;
    const lat = (this.halfWidth - 1) * inner;
    const pa = this.centers[a].clone().addScaledVector(this.rights[a], lat);
    const pb = this.centers[b].clone().addScaledVector(this.rights[b], lat);
    const k = pa.distanceTo(pb) * bend;
    const p1 = pa.clone().addScaledVector(this.tangents[a], k);
    const p2 = pb.clone().addScaledVector(this.tangents[b], -k);
    for (let j = 0; j < BRANCH_SAMPLES; j++) {
      const s = j / (BRANCH_SAMPLES - 1);
      const u = 1 - s;
      this.branch.push(new Vec3(
        u * u * u * pa.x + 3 * u * u * s * p1.x + 3 * u * s * s * p2.x + s * s * s * pb.x,
        0,
        u * u * u * pa.z + 3 * u * u * s * p1.z + 3 * u * s * s * p2.z + s * s * s * pb.z,
      ));
    }
    this.innerSide = inner;
    this.shortcutZone.a = a;
    this.shortcutZone.b = b;
    this.shortcutZone.inner = inner;
  }
}
