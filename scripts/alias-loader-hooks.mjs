// Module customization hook (see scripts/test-setup.mjs).
//
// Two things Next's bundler (and tsconfig's `moduleResolution: "bundler"`)
// give the app code for free, but plain `node --test` does not:
//   1. the `@/*` -> `src/*` path alias (tsconfig.json `paths`)
//   2. extension-less relative specifiers (`./time` resolving to `./time.ts`)
// Both show up as soon as a test imports a lib module — like horizon.ts —
// that itself imports other lib/data modules using either convention.
import path from "node:path";
import { pathToFileURL } from "node:url";

const SRC_DIR_URL = pathToFileURL(path.resolve(process.cwd(), "src") + "/").href;

export async function resolve(specifier, context, nextResolve) {
  let target = specifier;
  if (target.startsWith("@/")) {
    target = SRC_DIR_URL + target.slice(2);
  }

  try {
    return await nextResolve(target, context);
  } catch (err) {
    if (err?.code === "ERR_MODULE_NOT_FOUND" && !/\.[a-zA-Z]+$/.test(target)) {
      return nextResolve(target + ".ts", context);
    }
    throw err;
  }
}
