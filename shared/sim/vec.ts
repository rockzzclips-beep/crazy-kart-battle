/** A tiny 3D vector. Works the same in the browser and on the server (no Three.js needed). */
export interface Vec3Like { x: number; y: number; z: number }

export class Vec3 implements Vec3Like {
  constructor(public x = 0, public y = 0, public z = 0) {}
  set(x: number, y: number, z: number): this { this.x = x; this.y = y; this.z = z; return this; }
  copy(v: Vec3Like): this { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone(): Vec3 { return new Vec3(this.x, this.y, this.z); }
  addScaledVector(v: Vec3Like, s: number): this { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  subVectors(a: Vec3Like, b: Vec3Like): this { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
  setY(y: number): this { this.y = y; return this; }
  normalize(): this {
    const l = Math.hypot(this.x, this.y, this.z) || 1;
    this.x /= l; this.y /= l; this.z /= l;
    return this;
  }
  distanceTo(v: Vec3Like): number { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
}
