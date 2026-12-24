import type { Metadata } from "next";
import { Funnel_Display, Inter, IBM_Plex_Mono, Silkscreen } from "next/font/google";
import "./globals.css";

const funnel = Funnel_Display({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-funnel" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono" });
const silkscreen = Silkscreen({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-silkscreen" });

export const metadata: Metadata = {
  title: { default: "Outto: outbound that sounds like you", template: "%s · Outto" },
  description:
    "Find leads, draft every LinkedIn and email touch with AI, approve before anything sends, and work replies from one inbox.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${funnel.variable} ${inter.variable} ${plexMono.variable} ${silkscreen.variable}`}
    >
      <body className="min-h-screen bg-paper text-ink">{children}</body>
    </html>
  );
}
