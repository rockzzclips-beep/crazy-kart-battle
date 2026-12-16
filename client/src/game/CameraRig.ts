import * as THREE from 'three';
import { MAX_SPEED } from './KartPhysics';

/** Smooth chase camera that sits behind the kart and widens its view with speed. */
export class CameraRig {
  private readonly desired = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  snap(pos: THREE.Vector3, yaw: number): void {
    this.compute(pos, yaw, 0);
    this.camera.position.copy(this.desired);
    this.currentLook.copy(this.look);
    this.camera.lookAt(this.currentLook);
  }

  update(dt: number, pos: THREE.Vector3, yaw: number, speed: number): void {
    const sf = Math.min(Math.abs(speed) / MAX_SPEED, 1);
    this.compute(pos, yaw, sf);
    this.camera.position.lerp(this.desired, 1 - Math.exp(-6 * dt));
    this.currentLook.lerp(this.look, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.currentLook);

    const targetFov = 62 + sf * 14;
    this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-4 * dt));
    this.camera.updateProjectionMatrix();
  }

  private compute(pos: THREE.Vector3, yaw: number, speedFactor: number): void {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const dist = 9 + speedFactor * 2.5;
    this.desired.set(pos.x - fx * dist, pos.y + 4.2, pos.z - fz * dist);
    this.look.set(pos.x + fx * 6, pos.y + 1.5, pos.z + fz * 6);
  }
}
