import { Suspense } from "react";
import type { Metadata } from "next";
import SkyAppLoader from "@/components/sky/SkyAppLoader";

export const metadata: Metadata = {
  title: "Sky - Light Horizon",
};

export default function SkyPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--foreground-faint)]">
          Loading visualizer…
        </div>
      }
    >
      <SkyAppLoader />
    </Suspense>
  );
}
