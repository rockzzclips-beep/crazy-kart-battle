import * as THREE from 'three';

/** A big gradient dome with a sun (or moon). It follows the camera, so it never gets closer. */
export class Sky {
  readonly group = new THREE.Group();

  constructor(topColor: number, horizonColor: number, sunColor: number, sunDisc: number) {
    const geo = new THREE.SphereGeometry(850, 24, 14);
    const top = new THREE.Color(topColor);
    const hor = new THREE.Color(horizonColor);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, Math.min(1, pos.getY(i) / 850));
      c.copy(hor).lerp(top, Math.pow(t, 0.6));
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false,
    }));
    dome.renderOrder = -10;
    this.group.add(dome);

    if (sunDisc > 0) {
      const dir = new THREE.Vector3(40, 70, 25).normalize().multiplyScalar(780);
      const glow = new THREE.Mesh(new THREE.SphereGeometry(70, 16, 12),
        new THREE.MeshBasicMaterial({ color: sunColor, transparent: true, opacity: 0.28, fog: false, depthWrite: false }));
      glow.position.copy(dir);
      const disc = new THREE.Mesh(new THREE.SphereGeometry(38, 16, 12),
        new THREE.MeshBasicMaterial({ color: sunDisc, fog: false, depthWrite: false }));
      disc.position.copy(dir);
      this.group.add(glow, disc);
    }
  }

  follow(cam: THREE.Vector3): void {
    this.group.position.copy(cam);
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) (m.material as THREE.Material).dispose();
    });
  }
}
