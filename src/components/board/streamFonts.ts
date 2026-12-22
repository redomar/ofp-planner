/** 1.22.17: the stream designs' own faces, served by this site and fetched only when a design uses them. */
import { Archivo, Bowlby_One, Comic_Relief, El_Messiri, Figtree, Hanken_Grotesk, IBM_Plex_Sans, Josefin_Sans, Marcellus, Outfit, Overpass, Red_Hat_Mono } from "next/font/google";

// the designs' own weights: with others on offer the browser picks a thinner or thicker one than was drawn
// latin-ext: Malmö, Kraków, İzmir
const plex = IBM_Plex_Sans({ variable: "--s-plex", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], preload: false });
const archivo = Archivo({ variable: "--s-archivo", subsets: ["latin", "latin-ext"], axes: ["wdth"], preload: false });
const redhat = Red_Hat_Mono({ variable: "--s-redhat", subsets: ["latin", "latin-ext"], weight: ["500", "600"], preload: false });
const hanken = Hanken_Grotesk({ variable: "--s-hanken", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700", "800"], preload: false });
const overpass = Overpass({ variable: "--s-overpass", subsets: ["latin", "latin-ext"], weight: ["400", "600", "700", "800"], preload: false });
const figtree = Figtree({ variable: "--s-figtree", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], preload: false });
const marcellus = Marcellus({ variable: "--s-marcellus", subsets: ["latin", "latin-ext"], weight: "400", preload: false });
const outfit = Outfit({ variable: "--s-outfit", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], preload: false });
const messiri = El_Messiri({ variable: "--s-messiri", subsets: ["latin"], weight: ["500", "600", "700"], preload: false });
const comic = Comic_Relief({ variable: "--s-comic", subsets: ["latin", "latin-ext"], weight: ["400", "700"], preload: false });
const bowlby = Bowlby_One({ variable: "--s-bowlby", subsets: ["latin"], weight: "400", preload: false });
const josefin = Josefin_Sans({ variable: "--s-josefin", subsets: ["latin", "latin-ext"], weight: ["400", "600", "700"], preload: false });

export const streamFonts = [plex, archivo, redhat, hanken, overpass, figtree, marcellus, outfit, messiri, comic, bowlby, josefin].map((f) => f.variable).join(" ");
