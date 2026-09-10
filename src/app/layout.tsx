import type { Metadata } from "next";
import { Geist, Geist_Mono, Newsreader } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const serifDisplay = Newsreader({
  variable: "--font-serif-display",
  subsets: ["latin"],
  style: ["normal", "italic"],
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "Light Horizon",
  description:
    "Light from every moment in Earth's history is still spreading outward. See which real stars its light reaches today.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${serifDisplay.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SiteHeader />
        <div className="flex-1 flex flex-col">{children}</div>
      </body>
    </html>
  );
}

function SiteHeader() {
  return (
    <header className="border-b hairline">
      <div className="page-measure flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4 text-sm">
        <Link href="/" className="font-display text-base tracking-wide">
          Light Horizon
        </Link>
        {/* Labels say what the page is, not what it is called. "Sky" gave no
            hint that it opens a heavy 3D map, and "Method" is the word a
            general reader skips. Wraps rather than crowding on a phone. */}
        <nav className="flex flex-wrap items-center justify-end gap-x-5 gap-y-1 text-[color:var(--foreground-dim)]">
          <Link href="/" className="hover:text-[color:var(--foreground)] transition-colors">
            Today
          </Link>
          <Link href="/next" className="hover:text-[color:var(--foreground)] transition-colors">
            Next 30 days
          </Link>
          <Link href="/sky" className="hover:text-[color:var(--foreground)] transition-colors">
            Sky map
          </Link>
          <Link href="/about" className="hover:text-[color:var(--foreground)] transition-colors">
            How we know
          </Link>
        </nav>
      </div>
    </header>
  );
}
