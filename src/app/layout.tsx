import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, DotGothic16, IBM_Plex_Mono, IBM_Plex_Sans, Inter, Inter_Tight, B612_Mono, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { SiteFooter } from "@/components/SiteFooter";
import { TooltipLayer } from "@/components/TooltipLayer";
import { collapseBootScript } from "@/lib/collapse-boot";
import { THEME_KEY } from "@/lib/keys";

const sans = IBM_Plex_Sans({ variable: "--f-sans", subsets: ["latin"], weight: ["400", "500", "600"] });
const cond = Barlow_Condensed({ variable: "--f-cond", subsets: ["latin"], weight: ["500", "600", "700"] });
const mono = IBM_Plex_Mono({ variable: "--f-mono", subsets: ["latin"], weight: ["400", "500", "600"] });
// 1.17: the departures board's dot matrix (only that view uses it, so it isn't preloaded)
const dot = DotGothic16({ variable: "--f-dot", subsets: ["latin"], weight: "400", preload: false });
// 1.22.1: the HUD's face (the owner's sketch 14G); only the HUD uses it, so it isn't preloaded
const inter = Inter({ variable: "--f-inter", subsets: ["latin"], weight: ["400", "600", "700"], preload: false });
// 1.22.8: the Cinematic scene's face (sketch 12)
// 1.22.9: the Airbus-colours box (sketch 7)
const b612 = B612_Mono({ variable: "--f-b612", subsets: ["latin"], weight: ["400", "700"], preload: false });
// 1.22.11: the split-flap tiles (sketch 4)
const jbm = JetBrains_Mono({ variable: "--f-jbm", subsets: ["latin"], weight: ["700"], preload: false });
const interTight = Inter_Tight({ variable: "--f-intert", subsets: ["latin"], weight: ["400", "600", "800"], preload: false });

export const metadata: Metadata = {
  title: "OFP Planner",
  description: "Find a real airline flight for your sim, roll a random one, and send it to SimBrief. Runs entirely in your browser.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbf9f3" },
    { media: "(prefers-color-scheme: dark)", color: "#121a27" },
  ],
};

const themeScript = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${cond.variable} ${mono.variable} ${dot.variable} ${inter.variable} ${interTight.variable} ${b612.variable} ${jbm.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: collapseBootScript }} />
      </head>
      <body>
        {children}
        <TooltipLayer />
        <SiteFooter />
      </body>
    </html>
  );
}
