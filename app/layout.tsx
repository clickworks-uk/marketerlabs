import type { Metadata } from "next";
import { Inter } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";

/*
 * Retroica — the display face, used for every piece of chrome in the product:
 * space names, page titles, section headings, column headers and figures.
 *
 * It cannot be the only face. The file carries 65 printable characters —
 * A-Z, a-z, 0-9, space, comma and full stop — and nothing else. There is no
 * £, %, &, apostrophe, hyphen, colon, slash, bracket or question mark in it,
 * and this product is full of "£12,400", "63%", "SPF/DKIM/DMARC" and
 * "don't send". Setting it as the body face would hand every one of those
 * characters to a fallback mid-word.
 *
 * So the split is by content, not by taste: Retroica wherever the text is
 * letters, digits and full stops, and Inter for running prose and data values.
 * `fallback` puts Inter directly behind Retroica, so the few characters it
 * lacks come from the face already in use rather than from Arial.
 */
const display = localFont({
  src: "./fonts/Retroica.ttf",
  variable: "--font-display-loaded",
  weight: "400",
  style: "normal",
  display: "swap",
  fallback: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
  adjustFontFallback: false,
});

/* The text face: full punctuation, currency, and tabular numerals for tables. */
const text = Inter({
  variable: "--font-text-loaded",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Marketer Labs — Lead Intelligence",
  description:
    "B2B prospecting, enrichment, outbound and sales intelligence, with provenance and compliance controls built in.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={`${display.variable} ${text.variable} h-full`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
