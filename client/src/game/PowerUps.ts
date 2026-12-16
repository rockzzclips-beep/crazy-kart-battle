import * as THREE from 'three';
import { PowerUpCore, POWERUPS } from '@shared/sim/powerupCore';
import type { TrackCore } from '@shared/sim/trackCore';
import { toon, addOutline } from './toon';

export { POWERUPS };
export type { PowerUpType, PUEvent } from '@shared/sim/powerupCore';

const MAX_BANANAS = 8;

/**
 * Item boxes, coins and banana peels as you SEE them. The rules live in PowerUpCore (shared with
 * the server). In a solo race this runs the rules locally; in an online race it only shows
 * what the server reports.
 */
export class PowerUpSystem extends PowerUpCore {
  readonly group = new THREE.Group();
  private readonly boxMesh: THREE.InstancedMesh;
  private readonly coinMesh: THREE.InstancedMesh;
  private readonly bananaMeshes: THREE.Mesh[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly textures: THREE.Texture[] = [];
  private viewTime = 0;

  constructor(track: TrackCore, rnd: () => number = Math.random) {
    super(track, rnd);
    const tex = this.makeBoxTexture();
    this.boxMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.7, 1.7, 1.7), new THREE.MeshBasicMaterial({ map: tex }), Math.max(1, this.boxes.length));
    this.coinMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.7, 0.7, 0.18, 14), toon(0xffc92a, { emissive: 0x6a4a00 }), Math.max(1, this.coins.length));
    this.group.add(this.boxMesh, this.coinMesh);

    const bananaGeo = new THREE.TorusGeometry(0.75, 0.24, 8, 14, Math.PI * 1.25);
    const bananaMat = toon(0xffe033);
    for (let i = 0; i < MAX_BANANAS; i++) {
      const m = new THREE.Mesh(bananaGeo, bananaMat);
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      m.castShadow = true;
      addOutline(m, 0.05);
      this.group.add(m);
      this.bananaMeshes.push(m);
    }
  }

  /** Called every frame to animate boxes, coins and bananas. */
  updateVisuals(dt: number): void {
    this.viewTime += dt;
    const t = this.viewTime;
    const d = this.dummy;
    this.boxes.forEach((b, i) => {
      d.position.set(b.x, 1.5 + Math.sin(t * 2.2 + b.phase) * 0.25, b.z);
      d.rotation.set(0.4, t * 1.6 + b.phase, 0);
      d.scale.setScalar(b.active ? 1 : 0.0001);
      d.updateMatrix();
      this.boxMesh.setMatrixAt(i, d.matrix);
    });
    this.boxMesh.instanceMatrix.needsUpdate = true;

    this.coins.forEach((c, i) => {
      d.position.set(c.x, 1.1, c.z);
      d.rotation.set(Math.PI / 2, 0, t * 3 + c.phase);
      d.scale.setScalar(c.active ? 1 : 0.0001);
      d.updateMatrix();
      this.coinMesh.setMatrixAt(i, d.matrix);
    });
    this.coinMesh.instanceMatrix.needsUpdate = true;

    this.bananaMeshes.forEach((m, i) => {
      const b = this.bananas[i];
      m.visible = !!b;
      if (b) {
        m.position.set(b.x, 0.3, b.z);
        m.rotation.z = b.owner * 1.7 + i;           // each peel lies at its own angle
      }
    });
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && !Array.isArray(mat)) mat.dispose();
    });
    this.textures.forEach((t) => t.dispose());
  }

  private makeBoxTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 128, 128);
    grad.addColorStop(0, '#ff5fa2'); grad.addColorStop(0.35, '#ffd23f'); grad.addColorStop(0.65, '#3bd9ff'); grad.addColorStop(1, '#8f7bff');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.strokeRect(4, 4, 120, 120);
    g.fillStyle = '#ffffff'; g.font = '900 96px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.strokeStyle = '#1b1f3b'; g.lineWidth = 10; g.strokeText('?', 64, 70); g.fillText('?', 64, 70);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tex);
    return tex;
  }
}
