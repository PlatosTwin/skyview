"use client";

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
  return (
    <div
      className="pointer-events-none absolute z-10 rounded border border-[color:var(--hairline-strong)] bg-[color:var(--background-raised)]/95 px-2.5 py-1.5 text-xs shadow-lg"
      style={{ left: x + 14, top: y + 14 }}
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
