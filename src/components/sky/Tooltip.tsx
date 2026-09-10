"use client";

import { useLayoutEffect, useRef, useState } from "react";

const CURSOR_OFFSET_PX = 14;
const VIEWPORT_MARGIN_PX = 8;

export default function Tooltip({
  x,
  y,
  name,
  distLy,
  epochLabel,
  constellation,
}: {
  x: number;
  y: number;
  name: string;
  distLy: number;
  epochLabel: string | null;
  constellation?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Starts at the naive "below and to the right of the cursor" position and
  // is corrected once the element's real size is known (see the effect
  // below) — Task 5f: the old fixed x+14/y+14 offset ran the tooltip off
  // the right and bottom edges for any star near them.
  const [pos, setPos] = useState({ left: x + CURSOR_OFFSET_PX, top: y + CURSOR_OFFSET_PX });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    // `x`/`y` (SkyRenderer's screenX/screenY) are relative to the canvas's
    // own box, which is also this element's CSS positioning context (the
    // "relative" sky container) — but that box sits below the site's nav
    // bar, so it is shorter than the full window. Clamping against
    // `window.innerWidth`/`innerHeight` instead of the container's own size
    // let the tooltip run past the container's real bottom edge by
    // roughly the nav bar's height. Use the positioned ancestor's own box.
    const bounds = (el.offsetParent as HTMLElement | null)?.getBoundingClientRect();
    const boundsW = bounds?.width ?? window.innerWidth;
    const boundsH = bounds?.height ?? window.innerHeight;
    let left = x + CURSOR_OFFSET_PX;
    let top = y + CURSOR_OFFSET_PX;
    // Flip to the other side of the cursor when the default placement would
    // run past the edge, rather than just clamping in place (which would
    // slide the tooltip under the pointer itself).
    if (left + width > boundsW - VIEWPORT_MARGIN_PX) {
      left = x - CURSOR_OFFSET_PX - width;
    }
    if (top + height > boundsH - VIEWPORT_MARGIN_PX) {
      top = y - CURSOR_OFFSET_PX - height;
    }
    left = Math.max(VIEWPORT_MARGIN_PX, left);
    top = Math.max(VIEWPORT_MARGIN_PX, top);
    setPos({ left, top });
  }, [x, y]);

  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-10 rounded border border-[color:var(--hairline-strong)] bg-[color:var(--background-raised)]/95 px-2.5 py-1.5 text-xs shadow-lg"
      style={{ left: pos.left, top: pos.top }}
    >
      <div className="text-[color:var(--foreground)]">{name}</div>
      <div className="text-[color:var(--foreground-faint)]">
        {distLy.toLocaleString("en-US", { maximumFractionDigits: 1 })} ly
        {constellation ? ` · ${constellation}` : ""}
        {epochLabel ? ` · ${epochLabel}` : ""}
      </div>
    </div>
  );
}
