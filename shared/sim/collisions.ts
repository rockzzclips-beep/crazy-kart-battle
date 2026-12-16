import type { KartPhysics } from './kartPhysics';

const KART_RADIUS = 1.35;

/**
 * Kart-to-kart bumping with simple circles. No physics engine needed: it is cheap on phones
 * and gives the same result on the server later (important for online races).
 * Returns the strongest closing speed involving kart 0 (the player), or 0 if none.
 */
export function resolveKartCollisions(karts: KartPhysics[]): number {
  let playerHit = 0;
  const minD = KART_RADIUS * 2;
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      if (a.ghost || b.ghost) continue;                            // finished karts are pass-through
      if (a.position.y > 1.2 || b.position.y > 1.2) continue;     // jumping over each other
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2) || 0.001;
      const nx = dx / d, nz = dz / d;                      // from a to b
      const push = (minD - d) / 2;
      a.position.x -= nx * push; a.position.z -= nz * push;
      b.position.x += nx * push; b.position.z += nz * push;

      // How much is each kart driving INTO the other?
      const da = Math.sin(a.yaw) * nx + Math.cos(a.yaw) * nz;           // a heading toward b
      const db = -(Math.sin(b.yaw) * nx + Math.cos(b.yaw) * nz);        // b heading toward a
      const sa = a.speed, sb = b.speed;
      if (da > 0.3 && sa > sb) {
        const t = 0.3 * da * (sa - sb);                    // the one behind loses speed,
        a.speed -= t; b.speed += t * 0.8;                  // the one in front gets pushed
      }
      if (db > 0.3 && sb > sa) {
        const t = 0.3 * db * (sb - sa);
        b.speed -= t; a.speed += t * 0.8;
      }
      // Side bumps scrub a little speed from both
      a.speed *= 1 - 0.03 * Math.abs(da);
      b.speed *= 1 - 0.03 * Math.abs(db);
      if (i === 0) playerHit = Math.max(playerHit, Math.abs(sa - sb));
    }
  }
  return playerHit;
}
