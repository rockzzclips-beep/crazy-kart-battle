import * as THREE from 'three';

/** Falling snow or sprinkles that stay around the camera. */
export class Ambient {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly speed: Float32Array;
  private readonly phase: Float32Array;
  private time = 0;
  private static readonly SIZE = 140;
  private static readonly HEIGHT = 50;

  constructor(kind: 'snow' | 'sprinkles', private readonly count: number) {
    this.pos = new Float32Array(count * 3);
    this.speed = new Float32Array(count);
    this.phase = new Float32Array(count);
    const col = new Float32Array(count * 3);
    const palette = [0xff5fa2, 0x7ad7ff, 0xffd23f, 0xb28cff, 0x7cf29a, 0xffffff];
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this.pos[i * 3] = Math.random() * Ambient.SIZE;
      this.pos[i * 3 + 1] = Math.random() * Ambient.HEIGHT;
      this.pos[i * 3 + 2] = Math.random() * Ambient.SIZE;
      this.speed[i] = kind === 'snow' ? 3 + Math.random() * 3 : 4 + Math.random() * 4;
      this.phase[i] = Math.random() * 6.28;
      c.setHex(kind === 'snow' ? 0xffffff : palette[Math.floor(Math.random() * palette.length)]);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: kind === 'snow' ? 0.6 : 0.75, vertexColors: true, transparent: true,
      opacity: 0.95, depthWrite: false, sizeAttenuation: true,
    }));
    this.points.frustumCulled = false;
  }

  update(dt: number, cam: THREE.Vector3): void {
    this.time += dt;
    const S = Ambient.SIZE, H = Ambient.HEIGHT, half = S / 2;
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      this.pos[j] += Math.sin(this.time * 0.8 + this.phase[i]) * 1.2 * dt;
      this.pos[j + 1] -= this.speed[i] * dt;
      if (this.pos[j + 1] < 0) this.pos[j + 1] += H;
      // wrap around the camera so the weather follows the player
      this.pos[j] = cam.x + mod(this.pos[j] - cam.x + half, S) - half;
      this.pos[j + 2] = cam.z + mod(this.pos[j + 2] - cam.z + half, S) - half;
    }
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

function mod(a: number, m: number): number {
  return ((a % m) + m) % m;
}
