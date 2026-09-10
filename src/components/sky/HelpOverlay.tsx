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
          <dt className="font-mono text-[color:var(--foreground)]">arrow keys</dt>
          <dd>Rotate the view around Earth</dd>
          <dt className="font-mono text-[color:var(--foreground)]">+ / -</dt>
          <dd>Zoom in or out</dd>
          <dt className="font-mono text-[color:var(--foreground)]">R</dt>
          <dd>Reset to the human-history view</dd>
          <dt className="font-mono text-[color:var(--foreground)]">0</dt>
          <dd>Zoom out to the deep-time view (1,000,000 ly)</dd>
          <dt className="font-mono text-[color:var(--foreground)]">G</dt>
          <dd>Cycle era rings: flat, in plane, off</dd>
          <dt className="font-mono text-[color:var(--foreground)]">H</dt>
          <dd>Toggle the model haze on or off</dd>
          <dt className="font-mono text-[color:var(--foreground)]">Esc</dt>
          <dd>Clear picked events and close any open star card</dd>
          <dt className="font-mono text-[color:var(--foreground)]">drag</dt>
          <dd>Rotate the view</dd>
          <dt className="font-mono text-[color:var(--foreground)]">scroll</dt>
          <dd>Zoom in or out</dd>
          <dt className="font-mono text-[color:var(--foreground)]">tap or click a star</dt>
          <dd>See how far it is, and what year of Earth&rsquo;s history its light left</dd>
        </dl>
        <p className="mt-4 text-[color:var(--foreground-faint)]">
          Full mode shows every star and object at once. Detail mode lets you pick events and see which stars are
          seeing them right now. Log scale squeezes far distances so near and far stars fit on one screen; linear
          scale shows true proportions. Era rings mark how far light has travelled since each period in Earth&rsquo;s
          past. Model haze is a faint background sample from a density model of the galaxy, not real stars.
        </p>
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
