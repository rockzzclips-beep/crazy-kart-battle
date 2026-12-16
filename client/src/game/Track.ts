import * as THREE from 'three';
import { TrackCore, BRANCH_HALF_WIDTH, RAMP_LENGTH, RAMP_HEIGHT, PAD_LENGTH } from '@shared/sim/trackCore';
import type { Vec3Like } from '@shared/sim/vec';
import type { TrackDef, ObstacleKind } from '@shared/sim/trackDefs';
import { buildScenery } from './tracks/Scenery';
import { toon, addOutline } from './toon';

export type { TrackQuery, Obstacle, BranchQuery } from '@shared/sim/trackCore';

/**
 * The track as you SEE it. The driving data (road, ramps, pads, obstacles) comes from TrackCore,
 * which the server also uses; this class adds the 3D meshes, scenery and animations.
 */
export class Track extends TrackCore {
  readonly group = new THREE.Group();
  private readonly textures: THREE.Texture[] = [];
  private readonly animators: ((dt: number) => void)[] = [];
  private time = 0;

  constructor(def: TrackDef, density = 1) {
    super(def);
    this.buildRoad();
    this.buildBranchMeshes();
    this.buildWalls();
    this.buildCurbs();
    this.buildFlags();
    this.buildStartLine();
    this.buildGrandstands();
    this.buildPads();
    this.buildRamps();
    this.buildObstacles();
    this.group.add(buildScenery(def, this, density));
  }

  /** Called every frame: scrolling boost pads, cheering crowd, spinning landmarks. */
  update(dt: number): void {
    this.time += dt;
    for (const a of this.animators) a(dt);
  }

  addAnimator(fn: (dt: number) => void): void {
    this.animators.push(fn);
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => x.dispose());
    });
    this.textures.forEach((t) => t.dispose());
  }

  private canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d')!);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    this.textures.push(tex);
    return tex;
  }

  /** A ribbon of triangles between two lines of points (A side and B side). */
  private makeStrip(A: THREE.Vector3[], B: THREE.Vector3[], vs: number[], mat: THREE.Material): THREE.Mesh {
    const m = A.length;
    const pos = new Float32Array(m * 6);
    const uv = new Float32Array(m * 4);
    for (let i = 0; i < m; i++) {
      pos.set([A[i].x, A[i].y, A[i].z, B[i].x, B[i].y, B[i].z], i * 6);
      uv.set([0, vs[i], 1, vs[i]], i * 4);
    }
    const idx: number[] = [];
    for (let i = 0; i < m - 1; i++) {
      const a0 = i * 2, b0 = i * 2 + 1, a1 = (i + 1) * 2, b1 = (i + 1) * 2 + 1;
      idx.push(a0, b0, a1, b0, b1, a1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Points offset sideways from the centre line (for ring indices i0..i1, wrapping). */
  private ringPoints(i0: number, i1: number, lat: number, y: number): THREE.Vector3[] {
    const n = this.sampleCount;
    const out: THREE.Vector3[] = [];
    for (let i = i0; i <= i1; i++) {
      const c = this.centers[i % n];
      const r = this.rights[i % n];
      out.push(new THREE.Vector3(c.x + r.x * lat, y, c.z + r.z * lat));
    }
    return out;
  }

  private buildRoad(): void {
    const th = this.def.theme;
    const tex = this.canvasTexture(128, 256, (g) => {
      g.fillStyle = th.roadBase; g.fillRect(0, 0, 128, 256);
      g.fillStyle = th.roadEdge;
      g.fillRect(4, 0, 6, 256);
      g.fillRect(118, 0, 6, 256);
      g.fillStyle = th.roadCenter;
      g.fillRect(61, 0, 6, 120);
    });
    const mat = new THREE.MeshLambertMaterial({
      map: tex, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const n = this.sampleCount;
    const repeats = Math.max(1, Math.round(this.length / 14));
    const vs: number[] = [];
    for (let i = 0; i <= n; i++) vs.push((i / n) * repeats);
    this.group.add(this.makeStrip(
      this.ringPoints(0, n, -this.halfWidth, 0.02),
      this.ringPoints(0, n, this.halfWidth, 0.02), vs, mat,
    ));
  }

  private wallMaterial(): THREE.MeshLambertMaterial {
    const th = this.def.theme;
    const tex = this.canvasTexture(32, 64, (g) => {
      g.fillStyle = th.wallA; g.fillRect(0, 0, 32, 32);
      g.fillStyle = th.wallB; g.fillRect(0, 32, 32, 32);
    });
    const mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
    if (th.wallGlow) { mat.emissive = new THREE.Color(0xffffff); mat.emissiveMap = tex; mat.emissiveIntensity = 0.9; }
    return mat;
  }

  private buildBranchMeshes(): void {
    const th = this.def.theme;
    const pts = this.branch;
    const m = pts.length;
    const rights: { x: number; z: number }[] = [];
    for (let j = 0; j < m; j++) {
      const a = pts[Math.max(0, j - 1)], b = pts[Math.min(m - 1, j + 1)];
      let tx = b.x - a.x, tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l; tz /= l;
      rights.push({ x: -tz, z: tx });
    }
    const side = (lat: number, y: number) =>
      pts.map((p, j) => new THREE.Vector3(p.x + rights[j].x * lat, y, p.z + rights[j].z * lat));

    // Dirt road (slightly below the main road so the main road wins where they overlap)
    const dirtTex = this.canvasTexture(64, 64, (g) => {
      g.fillStyle = th.dirt; g.fillRect(0, 0, 64, 64);
      g.fillStyle = 'rgba(0,0,0,0.12)';
      for (let i = 0; i < 24; i++) g.fillRect((i * 37) % 60, (i * 23) % 60, 4, 4);
    });
    const vs: number[] = [];
    let acc = 0;
    for (let j = 0; j < m; j++) {
      if (j > 0) acc += pts[j].distanceTo(pts[j - 1]);
      vs.push(acc / 8);
    }
    this.group.add(this.makeStrip(
      side(-BRANCH_HALF_WIDTH, 0.01), side(BRANCH_HALF_WIDTH, 0.01), vs,
      new THREE.MeshLambertMaterial({ map: dirtTex, side: THREE.DoubleSide }),
    ));

    // Walls along the shortcut (skipped where they would block the main road)
    const mat = this.wallMaterial();
    const wallLat = BRANCH_HALF_WIDTH + 0.6;
    for (const s of [-1, 1]) {
      const bottom = side(s * wallLat, 0);
      const top = side(s * wallLat, 1.2);
      const visible = bottom.map((p) => this.distToMainRoad(p.x, p.z) > this.halfWidth + 1.2);
      this.addRuns(bottom, top, vs, visible, mat);
    }
  }

  /** Adds wall strips for each run of consecutive visible points. */
  private addRuns(A: THREE.Vector3[], B: THREE.Vector3[], vs: number[], visible: boolean[], mat: THREE.Material, shadow = true): void {
    let start = -1;
    for (let i = 0; i <= A.length; i++) {
      const ok = i < A.length && visible[i];
      if (ok && start < 0) start = i;
      if (!ok && start >= 0) {
        if (i - start >= 2) {
          const mesh = this.makeStrip(A.slice(start, i), B.slice(start, i), vs.slice(start, i), mat);
          mesh.castShadow = shadow;
          this.group.add(mesh);
        }
        start = -1;
      }
    }
  }

  private buildWalls(): void {
    const n = this.sampleCount;
    const mat = this.wallMaterial();
    const repeats = Math.max(1, Math.round(this.length / 8));
    const vs: number[] = [];
    for (let i = 0; i <= n; i++) vs.push((i / n) * repeats);
    const lat = this.halfWidth + 0.6;
    for (const side of [-1, 1]) {
      const bottom = this.ringPoints(0, n, side * lat, 0);
      const top = this.ringPoints(0, n, side * lat, 1.4);
      // On the inner side of the shortcut corner, leave an opening where the shortcut leaves the road.
      const visible = bottom.map((p, i) => {
        if (side !== this.innerSide) return true;
        const w = bottom[i % n];
        return this.distToBranch(w.x, w.z).dist > BRANCH_HALF_WIDTH + 1;
      });
      // Ring n duplicates ring 0, so it shares its visibility
      visible[n] = visible[0];
      this.addRuns(bottom, top, vs, visible, mat);
    }
  }

  private buildStartLine(): void {
    const tex = this.canvasTexture(256, 32, (g) => {
      for (let y = 0; y < 2; y++) {
        for (let x = 0; x < 32; x++) {
          g.fillStyle = (x + y) % 2 === 0 ? '#111111' : '#ffffff';
          g.fillRect(x * 8, y * 16, 8, 16);
        }
      }
    });
    tex.magFilter = THREE.NearestFilter;

    const t = this.tangents[0];
    const holder = new THREE.Group();
    holder.position.copy(this.centers[0]);
    holder.rotation.y = Math.atan2(t.x, t.z);

    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(this.halfWidth * 2, 2.4),
      new THREE.MeshBasicMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    );
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.04;
    holder.add(line);

    const postMat = toon(this.def.theme.rampColor);
    const postGeo = new THREE.BoxGeometry(0.8, 8, 0.8);
    for (const x of [-this.halfWidth - 1.6, this.halfWidth + 1.6]) {
      const p = new THREE.Mesh(postGeo, postMat);
      p.position.set(x, 4, 0);
      p.castShadow = true;
      holder.add(p);
    }
    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(this.halfWidth * 2 + 4, 1.6, 0.6),
      new THREE.MeshLambertMaterial({ map: tex }),
    );
    banner.position.set(0, 8, 0);
    banner.castShadow = true;
    holder.add(banner);
    this.group.add(holder);
  }

  private buildRamps(): void {
    const th = this.def.theme;
    const mat = toon(th.rampColor, { side: THREE.DoubleSide });
    for (const r of this.ramps) {
      const i = Math.floor(r.start);
      const frac = r.start - i;
      const t = this.tangents[i];
      const right = this.rights[i];
      const c = this.centers[i];
      const w = r.w, L = RAMP_LENGTH, H = r.h;
      const A = [-w, 0, 0], B = [w, 0, 0], C = [-w, 0, L], D = [w, 0, L], E = [-w, H, L], F = [w, H, L];
      const tris = [A, B, F, A, F, E, C, D, F, C, F, E, A, C, E, B, F, D];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat()), 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(
        c.x + t.x * frac * this.spacing + right.x * r.lat, 0,
        c.z + t.z * frac * this.spacing + right.z * r.lat,
      );
      mesh.rotation.y = Math.atan2(t.x, t.z);
      this.group.add(mesh);
    }
    void RAMP_HEIGHT;
  }

  private buildObstacles(): void {
    const th = this.def.theme;
    const mat = toon(th.obstacleColor);
    const white = toon(0xffffff);
    const iceMat = toon(th.obstacleColor, { transparent: true, opacity: 0.85 });
    const geos: Record<ObstacleKind, () => THREE.Object3D> = {
      barrel: () => {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1.4, 14), mat);
        body.position.y = 0.7;
        addOutline(body, 0.07);
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.03, 1.03, 0.25, 14), white);
        ring.position.y = 0.7;
        g.add(body, ring);
        return g;
      },
      cone: () => {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.8, 1.5, 12), mat);
        body.position.y = 0.85;
        addOutline(body, 0.07);
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.15, 1.7), white);
        base.position.y = 0.08;
        g.add(body, base);
        return g;
      },
      rock: () => {
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 0), mat);
        m.position.y = 0.8;
        m.scale.y = 0.9;
        addOutline(m, 0.07);
        return m;
      },
      ice: () => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 1.8), iceMat);
        m.position.y = 0.7;
        m.rotation.y = 0.5;
        addOutline(m, 0.07);
        return m;
      },
      candy: () => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 10), mat);
        m.position.y = 0.9;
        m.scale.y = 0.9;
        addOutline(m, 0.07);
        return m;
      },
    };
    for (const o of this.obstacles) {
      const obj = geos[o.kind]();
      obj.position.x += o.x;
      obj.position.z += o.z;
      obj.traverse((c) => { c.castShadow = true; });
      this.group.add(obj);
    }
  }

  /** Red/white (theme coloured) rumble strips along both road edges. */
  private buildCurbs(): void {
    const th = this.def.theme;
    const n = this.sampleCount;
    const tex = this.canvasTexture(32, 64, (g) => {
      g.fillStyle = th.wallA; g.fillRect(0, 0, 32, 32);
      g.fillStyle = th.wallB; g.fillRect(0, 32, 32, 32);
    });
    const mat = new THREE.MeshBasicMaterial({
      map: tex, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    if (th.wallGlow) mat.color.setHex(0xffffff);
    const repeats = Math.max(1, Math.round(this.length / 3));
    const vs: number[] = [];
    for (let i = 0; i <= n; i++) vs.push((i / n) * repeats);
    for (const side of [-1, 1]) {
      const A = this.ringPoints(0, n, side * (this.halfWidth - 1.4), 0.03);
      const B = this.ringPoints(0, n, side * this.halfWidth, 0.03);
      const visible = B.map((p) => side !== this.innerSide || this.distToBranch(p.x, p.z).dist > BRANCH_HALF_WIDTH + 1);
      this.addRuns(A, B, vs, visible, mat, false);
    }
  }

  /** Little flags on poles along both sides: colour and a feeling of speed. */
  private buildFlags(): void {
    const n = this.sampleCount;
    const step = Math.max(1, Math.round(14 / this.spacing));
    const spots: { p: Vec3Like; t: Vec3Like }[] = [];
    for (let i = 0; i < n; i += step) {
      if (Math.min(i, n - i) < 8) continue;           // keep the start line clear
      for (const side of [-1, 1]) {
        const p = this.centers[i].clone().addScaledVector(this.rights[i], side * (this.halfWidth + 2.6));
        if (this.distToBranch(p.x, p.z).dist < BRANCH_HALF_WIDTH + 5) continue;
        spots.push({ p, t: this.tangents[i] });
      }
    }
    if (!spots.length) return;
    const th = this.def.theme;
    const palette = [th.wallA, th.wallB, '#' + th.rampColor.toString(16).padStart(6, '0'), '#' + th.obstacleColor.toString(16).padStart(6, '0')];
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.12, 5, 6), toon(0x2a2d3a), spots.length);
    const flags = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.7, 1.4), toon(0xffffff, { side: THREE.DoubleSide }), spots.length);
    const d = new THREE.Object3D();
    const c = new THREE.Color();
    spots.forEach((s, i) => {
      d.position.set(s.p.x, 2.5, s.p.z);
      d.rotation.set(0, 0, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      poles.setMatrixAt(i, d.matrix);
      d.position.set(s.p.x + s.t.x * 0.75, 4.5, s.p.z + s.t.z * 0.75);
      d.rotation.set(0, Math.atan2(s.t.x, s.t.z), 0);
      d.updateMatrix();
      flags.setMatrixAt(i, d.matrix);
      c.set(palette[i % palette.length]);
      flags.setColorAt(i, c);
    });
    poles.instanceMatrix.needsUpdate = true;
    flags.instanceMatrix.needsUpdate = true;
    if (flags.instanceColor) flags.instanceColor.needsUpdate = true;
    poles.castShadow = true;
    this.group.add(poles, flags);
  }

  /** Stands with a bouncing, cheering crowd on both sides of the start line. */
  private buildGrandstands(): void {
    const th = this.def.theme;
    const t = this.tangents[0];
    const holder = new THREE.Group();
    holder.position.copy(this.centers[0]);
    holder.rotation.y = Math.atan2(t.x, t.z);
    const standMat = toon(th.rampColor);
    const roofMat = toon(th.obstacleColor);
    const crowdPositions: { x: number; y: number; z: number; phase: number }[] = [];
    for (const side of [-1, 1]) {
      // local +x is the LEFT of the road, so right side (lat +) = -x
      const sx = -side;
      for (let tier = 0; tier < 3; tier++) {
        const h = 1.4 * (tier + 1);
        const x = sx * (this.halfWidth + 8 + tier * 3.2);
        const m = new THREE.Mesh(new THREE.BoxGeometry(3.2, h, 26), standMat);
        m.position.set(x, h / 2, 0);
        m.castShadow = true;
        m.receiveShadow = true;
        addOutline(m, 0.06);
        holder.add(m);
        for (let k = 0; k < 14; k++) {
          crowdPositions.push({ x, y: h + 0.45, z: -11.7 + k * 1.8, phase: Math.random() * 6.28 });
        }
      }
      const roof = new THREE.Mesh(new THREE.BoxGeometry(11, 0.4, 26), roofMat);
      roof.position.set(sx * (this.halfWidth + 11.2), 7.4, 0);
      roof.castShadow = true;
      addOutline(roof, 0.05);
      holder.add(roof);
      for (const z of [-12, 12]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7, 0.4), toon(0x2a2d3a));
        post.position.set(sx * (this.halfWidth + 16.5), 3.6, z);
        holder.add(post);
      }
    }
    const crowd = new THREE.InstancedMesh(new THREE.SphereGeometry(0.42, 8, 6), toon(0xffffff), crowdPositions.length);
    const colors = [0xff5a5f, 0xffd23f, 0x3bb4ff, 0x7cf29a, 0xb28cff, 0xff8fc7, 0xffffff];
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    crowdPositions.forEach((c, i) => {
      dummy.position.set(c.x, c.y, c.z);
      dummy.updateMatrix();
      crowd.setMatrixAt(i, dummy.matrix);
      col.setHex(colors[i % colors.length]);
      crowd.setColorAt(i, col);
    });
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    holder.add(crowd);
    this.group.add(holder);

    // Cheering: everyone hops up and down
    this.animators.push(() => {
      for (let i = 0; i < crowdPositions.length; i++) {
        const c = crowdPositions[i];
        dummy.position.set(c.x, c.y + Math.abs(Math.sin(this.time * 4 + c.phase)) * 0.45, c.z);
        dummy.updateMatrix();
        crowd.setMatrixAt(i, dummy.matrix);
      }
      crowd.instanceMatrix.needsUpdate = true;
    });
  }

  /** Glowing arrow strips: drive over one for a speed boost. */
  private buildPads(): void {
    const tex = this.canvasTexture(64, 128, (g) => {
      g.fillStyle = '#1b1f3b'; g.fillRect(0, 0, 64, 128);
      g.strokeStyle = '#ffd23f'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
      for (let k = 0; k < 2; k++) {             // chevrons pointing down the image = forward on the road
        const y = 18 + k * 56;
        g.beginPath(); g.moveTo(10, y); g.lineTo(32, y + 30); g.lineTo(54, y); g.stroke();
      }
    });
    const mat = new THREE.MeshBasicMaterial({
      map: tex, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    const LEN = PAD_LENGTH;
    for (const pad of this.pads) {
      const i = Math.floor(pad.start);
      const t = this.tangents[i];
      const right = this.rights[i];
      const c = this.centers[i];
      const along = (pad.start - i) * this.spacing + LEN / 2;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, LEN), mat);
      mesh.rotation.x = -Math.PI / 2;
      const holder = new THREE.Group();
      holder.position.set(c.x + t.x * along + right.x * pad.lat, 0.045, c.z + t.z * along + right.z * pad.lat);
      holder.rotation.y = Math.atan2(t.x, t.z);
      holder.add(mesh);
      this.group.add(holder);
    }
    this.animators.push((dt) => { tex.offset.y += dt * 1.2; });
  }
}
