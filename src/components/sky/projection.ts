import type { ScaleMode } from "./types";

/**
 * Radial projection from a physical distance (ly) to a scene-space radius.
 * The same formula runs on the GPU (vertex shader, for the point cloud) and
 * on the CPU (epoch shells, region markers, event spheres, hover picking) so
 * everything lines up regardless of which representation draws it.
 *
 * linear: r' = r * LINEAR_K
 * log:    r' = log10(1 + r) * LOG_K
 *
 * Constants are chosen so the outer edge of the data (~1,000,000 ly, the
 * deep-epoch boundary and the farthest regions) lands at roughly the same
 * scene radius in both modes, keeping the camera/orbit-controls defaults
 * sane across a mode switch.
 */
export const LINEAR_K = 400 / 1_000_000;
export const LOG_K = 400 / Math.log10(1 + 1_000_000);

export function projectRadius(r: number, mode: ScaleMode): number {
  if (mode === "linear") return r * LINEAR_K;
  return Math.log10(1 + Math.max(r, 0)) * LOG_K;
}

/** Project a physical-space point (ly) to scene-space, preserving direction. */
export function projectPoint(
  x: number,
  y: number,
  z: number,
  mode: ScaleMode,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const r = Math.sqrt(x * x + y * y + z * z);
  if (r < 1e-9) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return out;
  }
  const rp = projectRadius(r, mode);
  const k = rp / r;
  out[0] = x * k;
  out[1] = y * k;
  out[2] = z * k;
  return out;
}

/** Galactic (l, b, distance-ly) -> cartesian ly, matching stars.bin's convention. */
export function galacticToCartesian(lDeg: number, bDeg: number, distLy: number): [number, number, number] {
  const l = (lDeg * Math.PI) / 180;
  const b = (bDeg * Math.PI) / 180;
  const x = distLy * Math.cos(b) * Math.cos(l);
  const y = distLy * Math.cos(b) * Math.sin(l);
  const z = distLy * Math.sin(b);
  return [x, y, z];
}
