// Registers a resolution hook so the plain Node test runner (`pnpm test`)
// can follow the same `@/*` -> `src/*` alias that tsconfig.json and Next's
// bundler already use. Without this, any lib module that imports from
// `@/data/...` (e.g. `src/lib/horizon.ts`) fails to load under
// `node --test`, since Node has no idea what `@/` means on its own.
import { register } from "node:module";

register("./alias-loader-hooks.mjs", import.meta.url);
