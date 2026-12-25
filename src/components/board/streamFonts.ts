/** 1.22.17: the stream designs' own faces, served by this site and fetched only when a design uses them. IBM Plex Sans is in
 *  stream.css: the site uses it too, and here it would change the site's own. */
import { Archivo, Bowlby_One, Commissioner, El_Messiri, Figtree, Hanken_Grotesk, Josefin_Sans, Jost, Marcellus, Overpass, Red_Hat_Mono, Reem_Kufi, Sora, Stardos_Stencil, Ysabeau_Office } from "next/font/google";

// the designs' own weights: with others on offer the browser picks a thinner or thicker one than was drawn
// latin-ext: Malmö, Kraków, İzmir
const archivo = Archivo({ variable: "--s-archivo", subsets: ["latin", "latin-ext"], axes: ["wdth"], preload: false });
const redhat = Red_Hat_Mono({ variable: "--s-redhat", subsets: ["latin", "latin-ext"], weight: ["500", "600"], preload: false });
const hanken = Hanken_Grotesk({ variable: "--s-hanken", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700", "800"], preload: false });
const overpass = Overpass({ variable: "--s-overpass", subsets: ["latin", "latin-ext"], weight: ["400", "600", "700", "800"], preload: false });
const figtree = Figtree({ variable: "--s-figtree", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], preload: false });
const marcellus = Marcellus({ variable: "--s-marcellus", subsets: ["latin", "latin-ext"], weight: "400", preload: false });
const messiri = El_Messiri({ variable: "--s-messiri", subsets: ["latin"], weight: ["500", "600", "700"], preload: false });
const jost = Jost({ variable: "--s-jost", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], preload: false });
const commissioner = Commissioner({ variable: "--s-commissioner", subsets: ["latin", "latin-ext"], weight: ["500", "700", "800"], preload: false });
const sora = Sora({ variable: "--s-sora", subsets: ["latin", "latin-ext"], weight: ["300", "400"], preload: false });
const reem = Reem_Kufi({ variable: "--s-reem", subsets: ["arabic", "latin", "latin-ext"], weight: ["500", "600", "700"], preload: false });
const bowlby = Bowlby_One({ variable: "--s-bowlby", subsets: ["latin"], weight: "400", preload: false });
const josefin = Josefin_Sans({ variable: "--s-josefin", subsets: ["latin", "latin-ext"], weight: ["400", "600", "700"], preload: false });
const ysabeau = Ysabeau_Office({ variable: "--s-ysabeau", subsets: ["latin", "latin-ext"], weight: ["300", "500", "700"], preload: false });
const stencil = Stardos_Stencil({ variable: "--s-stencil", subsets: ["latin"], weight: "700", preload: false });

export const streamFonts = [archivo, redhat, hanken, overpass, figtree, marcellus, messiri, jost, commissioner, sora, reem, bowlby, josefin, ysabeau, stencil].map((f) => f.variable).join(" ");
