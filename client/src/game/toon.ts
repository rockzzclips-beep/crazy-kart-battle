import * as THREE from 'three';

/**
 * Cartoon look: 4-step "cel" shading plus a dark outline around important objects.
 * The outline is a slightly bigger copy drawn from the inside (back faces only).
 */
let gradient: THREE.DataTexture | null = null;
const outlineMats = new Map<number, THREE.MeshBasicMaterial>();

export function toonGradient(): THREE.DataTexture {
  if (!gradient) {
    gradient = new THREE.DataTexture(new Uint8Array([95, 150, 215, 255]), 4, 1, THREE.RedFormat);
    gradient.minFilter = THREE.NearestFilter;
    gradient.magFilter = THREE.NearestFilter;
    gradient.needsUpdate = true;
  }
  return gradient;
}

export function toon(color: number, extra: THREE.MeshToonMaterialParameters = {}): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...extra });
}

function outlineMaterial(color: number): THREE.MeshBasicMaterial {
  let m = outlineMats.get(color);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
    outlineMats.set(color, m);
  }
  return m;
}

/** Adds a dark outline of roughly `thickness` world units around a mesh (centred geometry only). */
export function addOutline(mesh: THREE.Mesh, thickness = 0.05, color = 0x1b1f3b): void {
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const size = new THREE.Vector3();
  geo.boundingBox!.getSize(size);
  const o = new THREE.Mesh(geo, outlineMaterial(color));
  o.scale.set(
    1 + (2 * thickness) / Math.max(size.x, 0.2),
    1 + (2 * thickness) / Math.max(size.y, 0.2),
    1 + (2 * thickness) / Math.max(size.z, 0.2),
  );
  mesh.add(o);
}

export function isOutlineMaterial(m: THREE.Material): boolean {
  for (const v of outlineMats.values()) if (v === m) return true;
  return false;
}
