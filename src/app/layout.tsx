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
      <div className="page-measure flex items-center justify-between py-4 text-sm">
        <Link href="/" className="font-display text-base tracking-wide">
          Light Horizon
        </Link>
        <nav className="flex items-center gap-6 text-[color:var(--foreground-dim)]">
          <Link href="/" className="hover:text-[color:var(--foreground)] transition-colors">
            Today
          </Link>
          <Link href="/next" className="hover:text-[color:var(--foreground)] transition-colors">
            Next
          </Link>
          <Link href="/sky" className="hover:text-[color:var(--foreground)] transition-colors">
            Sky
          </Link>
          <Link href="/about" className="hover:text-[color:var(--foreground)] transition-colors">
            Method
          </Link>
        </nav>
      </div>
    </header>
  );
}
