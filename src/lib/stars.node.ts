/**
 * Node-only star catalog loader. Kept out of `stars.ts` so that file can be
 * safely imported from client components (for `loadStarsBrowser`) without a
 * bundler trying to pull `node:fs`/`node:path` into the browser bundle.
 */
import fs from "node:fs";
import path from "node:path";
import { parseStarsBin, type StarCatalog, type StarsNamesFile } from "./stars";

/** Copy a Node Buffer's exact byte range into a standalone, 4-byte-aligned ArrayBuffer. */
function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

const nodeCache = new Map<string, StarCatalog>();

/**
 * Load the catalog from disk (server/Node only). Cached at module scope,
 * keyed by filename. Defaults to `stars-full.bin` (everything, ~440k stars)
 * since server-side code (e.g. the `/` route) is not bandwidth-constrained
 * the way a browser fetch is; pass `"stars.bin"` to load the same
 * client-subset file the browser gets.
 */
export function loadStarsNode(file = "stars-full.bin"): StarCatalog {
  const cached = nodeCache.get(file);
  if (cached) return cached;

  const binPath = path.join(process.cwd(), "public", "data", file);
  const namesPath = path.join(process.cwd(), "public", "data", "stars-names.json");

  const fileBuf = fs.readFileSync(binPath);
  const namesRaw = fs.readFileSync(namesPath, "utf-8");
  const names = JSON.parse(namesRaw) as StarsNamesFile;

  const catalog = parseStarsBin(toArrayBuffer(fileBuf), names);
  nodeCache.set(file, catalog);
  return catalog;
}
