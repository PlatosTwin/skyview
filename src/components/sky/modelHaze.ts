/**
 * Loader for `public/data/model-stars.bin` — a random sample drawn from the
 * Milky Way density model (thin/thick disk, bulge, halo, LMC, SMC, and other
 * satellites; see `public/data/model-stars.json` and `docs/census-model.md`,
 * produced by a separate workstream), rendered by SkyRenderer as a faint
 * background "haze" layer distinct from the real star catalog. These points
 * are a visualisation of the model, not real stars — see the legend copy in
 * HUD, and `model-stars.json`'s own `description`/`weighting` fields (its
 * radii are deliberately reweighted toward large distances so the haze
 * stays visible out where the real catalog has run out, which is why point
 * *count* per component says nothing about relative real-world abundance).
 *
 * Binary layout (little-endian), per SPEC.md's model-haze contract:
 *   header: 4 bytes ASCII "MODL", uint32 version, uint32 N
 *   then Float32 pos x 3N (galactic xyz, ly), Uint8 component x N
 *
 * `public/data/model-stars.json` gives, per component, `{id, name, n}` —
 * `id` is the byte value stored in the bin file's `component` array, `name`
 * is matched (case-insensitively, by substring) against "disk", "bulge",
 * "halo" and "lmc"/"smc"/"satellite" to pick a tint bucket, and `n` is the
 * per-component point count used in the legend.
 */

export interface ModelHaze {
  n: number;
  /** galactic xyz in ly, length 3n */
  pos: Float32Array;
  /** per-point RGB tint (0..1), derived from `component` */
  tint: Float32Array;
}

export interface ModelHazeComponentMeta {
  id: number;
  name: string;
  n: number;
}

export interface ModelHazeMeta {
  n?: number;
  components?: ModelHazeComponentMeta[];
  [key: string]: unknown;
}

const MAGIC = "MODL";

// Desaturated, dim tints - this layer must read as background haze, never
// mistakable for real stars (which use the much brighter B-V colour LUT).
const TINT_DISK: [number, number, number] = [0.62, 0.58, 0.5]; // warm grey
const TINT_BULGE: [number, number, number] = [0.62, 0.54, 0.4]; // amber-grey
const TINT_HALO: [number, number, number] = [0.5, 0.55, 0.62]; // cool grey
const TINT_SATELLITE: [number, number, number] = [0.55, 0.6, 0.68]; // pale blue-grey (LMC/SMC/other satellites)
const FALLBACK_TINT: [number, number, number] = [0.58, 0.58, 0.58];

function tintForComponentName(name: string): [number, number, number] {
  const n = name.toLowerCase();
  if (n.includes("bulge")) return TINT_BULGE;
  if (n.includes("halo")) return TINT_HALO;
  if (n.includes("disk") || n.includes("disc")) return TINT_DISK;
  if (n.includes("lmc") || n.includes("smc") || n.includes("satellite") || n.includes("globular")) {
    return TINT_SATELLITE;
  }
  return FALLBACK_TINT;
}

/**
 * Exported so the model-stars.json component lookup can be unit tested
 * without a real fetch; mirrors stars.ts's parseStarsBin split.
 */
export function parseModelHaze(buffer: ArrayBuffer, meta: ModelHazeMeta | null): ModelHaze {
  const dv = new DataView(buffer);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== MAGIC) {
    throw new Error(`model-stars.bin: bad magic "${magic}", expected "${MAGIC}"`);
  }
  // Version isn't branched on yet (no format revisions since v1) — read to advance the offset.
  dv.getUint32(4, true);
  const n = dv.getUint32(8, true);

  const pos = new Float32Array(buffer, 12, n * 3);
  const component = new Uint8Array(buffer, 12 + n * 3 * 4, n);

  const tintById = new Map<number, [number, number, number]>();
  for (const c of meta?.components ?? []) {
    tintById.set(c.id, tintForComponentName(c.name));
  }

  const tint = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = tintById.get(component[i]) ?? FALLBACK_TINT;
    tint[i * 3] = c[0];
    tint[i * 3 + 1] = c[1];
    tint[i * 3 + 2] = c[2];
  }

  return { n, pos, tint };
}

/** Load the model-haze point cloud via fetch (browser only). Does not cache. */
export async function loadModelHaze(
  binUrl = "/data/model-stars.bin",
  jsonUrl = "/data/model-stars.json",
): Promise<ModelHaze> {
  const [binRes, jsonRes] = await Promise.all([fetch(binUrl), fetch(jsonUrl)]);
  if (!binRes.ok) throw new Error(`failed to fetch ${binUrl}: ${binRes.status}`);
  const meta = jsonRes.ok ? ((await jsonRes.json()) as ModelHazeMeta) : null;
  const buffer = await binRes.arrayBuffer();
  return parseModelHaze(buffer, meta);
}
