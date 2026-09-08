"use client";

import dynamic from "next/dynamic";

// Three.js touches window/canvas at module init time, so the whole visualizer
// is loaded client-only. `ssr:false` is only permitted inside a Client
// Component, hence this thin wrapper around the actual page.tsx import.
const SkyApp = dynamic(() => import("./SkyApp"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--foreground-faint)]">
      Loading visualizer…
    </div>
  ),
});

export default function SkyAppLoader() {
  return <SkyApp />;
}
