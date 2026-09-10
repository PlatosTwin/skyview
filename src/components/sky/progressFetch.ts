/**
 * Streams a URL's body via `fetch` + `ReadableStream`, reporting bytes
 * downloaded (and, when the server sends `Content-Length`, a running total)
 * as it goes.
 *
 * Task 4 (12.5 MB before the first pixel): `/sky`'s loading screen used to
 * be the static text "Loading catalog…" with no indication of the several
 * megabytes actually moving — indistinguishable from a hang on a slow
 * connection. This gives SkyApp real numbers to show instead.
 */

export interface ProgressState {
  loaded: number;
  /** Total bytes, or null when the server didn't send a usable Content-Length. */
  total: number | null;
}

export async function fetchWithProgress(
  url: string,
  onProgress?: (state: ProgressState) => void,
): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to fetch ${url}: ${res.status}`);
  const totalHeader = res.headers.get("content-length");
  const total = totalHeader !== null && totalHeader !== "" ? Number(totalHeader) : null;

  if (!res.body) {
    // Streaming isn't available (very old browser) — fall back to a single
    // non-incremental read rather than reporting no progress at all.
    const buffer = await res.arrayBuffer();
    onProgress?.({ loaded: buffer.byteLength, total: total ?? buffer.byteLength });
    return buffer;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.({ loaded, total });
    }
  }

  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

/**
 * Combines several named in-flight downloads' `ProgressState`s into one
 * overall {loaded, total}. `total` comes back null (show bytes, not a
 * percent) if any part's own total is unknown — a partial sum would
 * understate how much is actually left.
 */
export function combineProgress(parts: Map<string, ProgressState>): ProgressState {
  let loaded = 0;
  let total = 0;
  let known = true;
  for (const p of parts.values()) {
    loaded += p.loaded;
    if (p.total === null) known = false;
    else total += p.total;
  }
  return { loaded, total: known ? total : null };
}
