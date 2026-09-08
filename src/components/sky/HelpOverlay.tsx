"use client";

export default function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded border border-[color:var(--hairline)] bg-[color:var(--background-raised)] p-6 text-sm"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-display text-lg mb-4">Keyboard shortcuts</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[color:var(--foreground-dim)]">
          <dt className="font-mono text-[color:var(--foreground)]">?</dt>
          <dd>Show or hide this help</dd>
          <dt className="font-mono text-[color:var(--foreground)]">R</dt>
          <dd>Reset the camera view</dd>
          <dt className="font-mono text-[color:var(--foreground)]">G</dt>
          <dd>Cycle era rings: flat, in plane, off</dd>
          <dt className="font-mono text-[color:var(--foreground)]">H</dt>
          <dd>Toggle the model haze on or off</dd>
          <dt className="font-mono text-[color:var(--foreground)]">Esc</dt>
          <dd>Clear picked events</dd>
          <dt className="font-mono text-[color:var(--foreground)]">drag</dt>
          <dd>Rotate the view</dd>
          <dt className="font-mono text-[color:var(--foreground)]">scroll</dt>
          <dd>Zoom in or out</dd>
        </dl>
        <button
          onClick={onClose}
          className="mt-5 w-full rounded border border-[color:var(--hairline)] py-1.5 text-[color:var(--foreground-dim)] hover:text-[color:var(--foreground)]"
        >
          Close
        </button>
      </div>
    </div>
  );
}
