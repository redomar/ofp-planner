/** Designs 6, 7, 8 and 4 (docs/design/stream): Approach chart, Livery, Jet-age poster, Swiss. */
import { b, ic, JET, kv, kvs, range, svg, type AirKey, type Field, type Kit, type Screens } from "./parts";

/* ---------- 6 Approach chart ---------- */

export function chart(p: Kit): Screens {
  const { x } = p;
  const rose = (r: number) =>
    svg(
      r * 2,
      r * 2,
      `<g transform="translate(${r} ${r})" stroke="#1a3557" fill="none"><circle r="${r - 4}" stroke-width="2"/><circle r="${r - 30}" stroke-width="1"/>${range(72, (i) => `<path d="M0 ${-(r - 4)}v${i % 6 ? (i % 2 ? 8 : 13) : 24}" stroke-width="${i % 6 ? 1.2 : 2.4}" transform="rotate(${i * 5})"/>`)}${range(12, (i) => `<text transform="rotate(${i * 30}) translate(0 ${-(r - 52)})" text-anchor="middle" font-size="20" fill="#1a3557" stroke="none">${i * 3 || "N"}</text>`)}<path d="M0 ${-(r - 74)}L11 0 0 ${r - 74} -11 0z" fill="#a3157a" stroke="none" opacity=".85"/><path d="M0 ${-(r - 74)}L11 0H-11z" fill="#1a3557" stroke="none"/></g>`,
    );
  // the final approach from the side (t: 0 at 9.8 nm, 1 on the runway)
  const final = (w: number, h: number, t: number | null, m = 0) => {
    const y0 = h - (m || 46),
      t0 = m ? 0.4 : 0.2;
    const at = (a: number, c: number) => `${(a * w).toFixed(0)} ${(c * y0).toFixed(0)}`,
      hill = `${at(0, 0.93)}C${at(0.1, 0.8)} ${at(0.13, 0.62)} ${at(0.2, 0.8)}S${at(0.3, 0.86)} ${at(0.37, 0.74)} ${at(0.5, 0.9)} ${at(0.62, 0.97)}`;
    return svg(
      w,
      h,
      `<path d="M0 ${y0}L${hill}L${w} ${y0}z" fill="#d9c79c"/><path d="M${hill}" fill="none" stroke="#8d7442" stroke-width="2"/><path d="M0 ${y0 * t0}H${w * 0.3}L${w * 0.86} ${y0 - 2}" fill="none" stroke="#a3157a" stroke-width="5"/><path d="M${w * 0.3} ${y0 * t0 - (m ? 6 : 10)}L${w * 0.86} ${y0 - 6}L${w * 0.3} ${y0 * t0 + (m ? 7 : 12)}z" fill="#a3157a" opacity=".16"/>${(
        [
          [0.3, "9.8"],
          [0.58, "4.9"],
          [0.86, "0"],
        ] as [number, string][]
      )
        .map((q) => `<path d="M${w * q[0]} ${y0 * 0.04}V${y0}" stroke="#1a3557" stroke-width="2" stroke-dasharray="7 6"/><text x="${w * q[0] + (m ? 9 : 0)}" y="${m ? 20 : h - 12}" text-anchor="${m ? "start" : "middle"}" font-size="22" fill="#1a3557" font-weight="600">${q[1]} nm</text>`)
        .join("")}<path d="M${w * 0.84} ${y0}H${w}" stroke="#1a3557" stroke-width="10"/><path d="M0 ${y0}H${w}" stroke="#1a3557" stroke-width="3"/>${t == null ? "" : `<g transform="translate(${w * (0.3 + 0.56 * t)} ${y0 * t0 + (y0 * (1 - t0) - (t > 0.98 ? 14 : 2)) * t}) rotate(${t > 0.98 ? 0 : 5}) scale(.6) translate(-50 -50)" fill="#1a3557" stroke="#fbfaf4" stroke-width="8" paint-order="stroke"><path d="${JET}"/></g>`}`,
      "display:block",
    );
  };
  const tb = (a: Field[], c = "") => (a.length ? `<div class="c-tb ${c}">${a.map((v) => `<span><small>${v[0]}</small><b>${v[1]}${v[2] ? `<i>${v[2]}</i>` : ""}</b></span>`).join("")}</div>` : "");
  const hd = (l: string, r: string) => `<div class="c-hd"><b class="fit" style="max-width:1300px">${l}</b><span>${r}</span></div>`;
  // paper with thickness, another sheet under it, and the print set in from the edge
  const sheet = (px: number, y: number, w: number, h: number, c: string, html: string, st = "", under = "rotate(.35deg) translate(5px,6px)") =>
    (under ? b(px, y, w, h, "c-und", "", `transform:${under}`) : "") + b(px, y, w, h, `c-sh ${c}`, `<div class="c-in">${html}</div>`, st);
  const crease = (v: string, h: string) => `<div class="c-cr" style="position:absolute;inset:0;--v:${v};--h:${h}"></div>`;
  const near = x.landed || (x.toGo != null && x.toGo <= 9.8 && x.done > 0.5);
  const plate = () =>
    sheet(38, 930, 1844, 118, "c-one", `<div class="c-side">${x.eta ? `<b>${x.eta}</b>` : ""}<p>${x.eta ? `<small>${p.lands}</small>` : ""}<small>${x.flight}</small></p></div><div class="c-pf">${near ? final(900, 92, x.landed ? 1 : 1 - (x.toGo ?? 0) / 9.8, 10) : `<em>${x.from}</em>${p.prof(660, 72, x.done, { top: 30, j: 24 })}<em>${x.to}</em>`}</div>${tb(x.strip, "inl")}`, "", "rotate(-.18deg) translate(4px,-6px)");
  const some = (k: string, v: string | null, u?: string): Field[] => (v ? [[k, v, u]] : []);
  const top: Field[] = [...some("Flight", x.flight), ...some("Callsign", x.callsign), ...some("Aircraft", [x.type, x.reg].filter(Boolean).join(" ") || null), ...some("Departs", x.dep), ...some("Arrives", x.arr), ...p.wxField];
  return {
    S: () =>
      b(0, 0, 1920, 1080, "c-pg") +
      sheet(44, 40, 1832, 1000, "c-fr", `${hd(x.to, `${x.from} ${x.clock}`)}${tb(top)}<div class="c-mid"><div>${p.map(1240, 707, x.done, { grid: 1, fs: 34 })}</div><div class="c-r">${rose(188)}<small>${x.count[0]}</small><b class="fit ct" style="max-width:540px">${x.count[1]}</b></div></div>${x.steps.length ? `<div class="c-tb stg">${x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><small>${s[0]}</small><b>${s[1]}</b></span>`).join("")}</div>` : ""}${crease("33.3%", "50%")}`, "", "rotate(-.8deg) translate(-4px,8px)"),
    P: () =>
      p.map(1920, 1080, x.done, { grid: 1, fs: 34, rw: 7, r: 12, free: [0.03, 0.05, 0.62, 0.65] }) +
      b(0, 0, 1920, 1080, "c-ov", crease("20.8%", "50%")) +
      b(40, 690, 336, 336, "c-x", rose(168)) +
      sheet(1196, 26, 690, 1028, "c-fr c-tall", `${hd(x.to, x.flight).replace("max-width:1300px", "max-width:470px")}<div class="win" style="position:relative;height:384px;border-bottom:3px solid #1a3557">${p.hole("rock.jpg")}</div>${tb(x.pre, "two")}${final(660, 200, null)}<div class="c-st">${x.offBlocks ? `<small>${x.offBlocks}</small>` : ""}<b>${x.status}</b></div>`, "transform:rotate(.6deg)", "rotate(1.900deg) translate(8px,6px)"),
    F: () => p.live("cruise.jpg", p.slim()),
    I: () => p.live("cruise.jpg", plate()),
    O: () => sheet(1380, 40 + p.down, 500, 0, "c-to", p.shown((q) => `<div>${ic(q.icon, 64)}<span>${q.name}</span><b>${q.text}</b></div>`), "", ""),
    L: () => p.live("touch.jpg", plate() + (p.fpm ? sheet(1530, 762, 352, 152, "c-fr c-box", `<div class="c-hd"><b>${p.feel}</b><span>${p.gText ?? ""}</span></div><div class="c-ld">${p.fpm}<i>fpm</i></div>`, "transform:rotate(.7deg)", "rotate(2.200deg) translate(6px,5px)") : "")),
    C: () => p.live("sunset.jpg", sheet(60, 858, 1120, 172, "c-cn", `<b class="fit" style="max-width:560px">${x.big}</b><span>${p.overOr}${p.landing ? `<br>${p.cap(p.landing)}` : ""}</span>`, "transform:rotate(-.5deg)")),
    B: () =>
      p.map(1920, 1080, x.done, { grid: 1, fs: 32, rw: 7, r: 12, js: 0.9, free: [0.66, 0.4, 1, 0.74] }) +
      b(0, 0, 1920, 1080, "c-ov", crease("26%", "50%")) +
      sheet(44, 44, 1180, 744, "c-fr", `${hd("Be right back", x.flight)}<div class="win" style="position:relative;height:626px">${p.hole("wing.jpg")}</div>`, "transform:rotate(-.4deg)", "rotate(.9deg) translate(6px,6px)") +
      sheet(1290, 56, 570, 0, "c-fr c-nb", tb([...x.brb, ...some(p.lands, x.eta), ...some("Flight", String(Math.round(x.done * 100)), "%")], "two"), "transform:rotate(1.100deg)", "") +
      sheet(44, 862, 1832, 176, "c-fr", `<div class="c-pf" style="padding:18px 50px;height:100%"><em>${x.from}</em>${p.prof(1300, 116, x.done, { top: 40, j: 32 })}<em>${x.to}</em></div>`),
    E: () => {
      const land: Field[] = [...some("G force", x.g), ...(x.bounces != null ? ([["Bounces", String(x.bounces)]] as Field[]) : []), ...some("Runway", x.runway)];
      const after: Field[] = [...some("On stand", x.stand), ...some("Against plan", p.early), ...p.wxField];
      if (p.o.window)
        return (
          b(0, 0, 1920, 1080, "c-pg") +
          sheet(44, 44, 806, 572, "c-fr", `${hd("Thanks for watching", x.flight).replace("max-width:1300px", "max-width:540px")}<div class="c-er" style="border:0">${p.fpm ? `<div class="c-sm"><b>${p.feel} landing</b><span>${p.fpm} fpm</span></div>` : ""}${tb(land)}${tb(after)}<div style="padding:30px 40px 0;color:#1a3557">${p.scale(690, ["#9cc9b4", "#e9cf8a", "#dd9a8c"])}</div></div>`, "", "rotate(.6deg) translate(-4px,6px)") +
          // the sheet's edge and frame are 16 px, so the window is exactly the shared one
          sheet(884, 44, 992, 572, "c-fr", `<div class="win" style="position:relative;height:540px">${p.hole("wing.jpg")}</div>`, "", "rotate(.5deg) translate(4px,6px)") +
          sheet(44, 652, 1832, 388, "c-fr", `<div class="c-endw"><div class="c-er">${p.hasList ? p.list() : `<div style="padding:70px 50px 0">${p.rwy(840, 180, { road: "#d5dbe2", paint: "#1a3557" })}</div>`}</div><div><div class="c-pr">${p.prof(780, 150, 1, { top: 40, j: 28 })}</div>${tb(x.sum, "two")}</div></div>`, "", "rotate(-.3deg) translate(4px,6px)")
        );
      return (
        b(0, 0, 1920, 1080, "c-pg") +
        sheet(
          44,
          40,
          1832,
          1000,
          "c-fr",
          `${hd("Thanks for watching", x.flight)}<div class="c-end"><div style="position:relative;width:1180px;height:617px;overflow:hidden"><img src="/stream/sunset.jpg" alt=""></div><div class="c-er">${p.fpm ? `<div class="c-sm"><b>${p.feel} landing</b><span>${p.fpm} fpm</span></div>` : ""}${tb(land)}${tb(after)}${p.hasList ? p.list() : `<div style="padding:26px 30px 0">${p.scale(552, ["#9cc9b4", "#e9cf8a", "#dd9a8c"])}<div style="height:30px"></div>${p.rwy(552, 112, { road: "#d5dbe2", paint: "#1a3557" })}</div>`}</div></div><div class="c-end2"><div style="padding:26px 50px;color:#1a3557">${p.prof(1080, 140, 1, { top: 40, j: 30 })}</div>${tb(x.sum, "two")}</div>${crease("66.6%", "50%")}`,
          "",
          "rotate(.7deg) translate(4px,6px)",
        )
      );
    },
  };
}

/* ---------- 7 Livery ---------- */

const ribbon = (id: string) =>
  `<linearGradient id="${id}r" x2="1" y2=".25"><stop stop-color="#a80f1e"/><stop offset=".3" stop-color="#e8283a"/><stop offset=".55" stop-color="#c4162a"/><stop offset="1" stop-color="#ef3b48"/></linearGradient><linearGradient id="${id}n" x2="1" y2=".25"><stop stop-color="#0a1c4a"/><stop offset=".35" stop-color="#1b3b8c"/><stop offset=".6" stop-color="#0e2660"/><stop offset="1" stop-color="#26489c"/></linearGradient><pattern id="${id}w" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(32)"><path d="M0 0H9M0 4.500H9" stroke="#fff" stroke-width=".9" opacity=".2"/></pattern>`;
const wave = (id: string, ink: string, d: string, fold = "") => `<path d="${d}" fill="url(#${id}${ink})"/><path d="${d}" fill="url(#${id}w)"/>${fold ? `<path d="${fold}" fill="#000" opacity=".16"/>` : ""}`;
const full = (h: number, y: number, s: string) => svg(1920, h, s, `overflow:visible;position:absolute;left:0;top:${y}px`);
const grad = (id: string, a: string[]) => `<linearGradient id="${id}" x2="1" y2=".3">${a.map((c, i) => `<stop offset="${i / (a.length - 1)}" stop-color="${c}"/>`).join("")}</linearGradient>`;
const orange = (id: string) => grad(id, ["#e34f00", "#ff6a00", "#ff7d1a", "#f25c00"]);
const navy = (id: string) => grad(id, ["#020b2c", "#05164d", "#0a2a7a", "#05164d"]);
const blue = (id: string) => grad(id, ["#0a0a78", "#1414b4", "#2a2ae0", "#0f0f96"]);
const green = (id: string) =>
  grad(id, ["#033d24", "#06603a", "#0b7a4b", "#04492c"]) +
  `<pattern id="${id}p" width="84" height="84" patternUnits="userSpaceOnUse"><g fill="none" stroke="#e9d3a0" stroke-width="1.600" opacity=".3"><path d="M42 8l10 14 17-3-3 17 14 10-14 10 3 17-17-3-10 14-10-14-17 3 3-17L4 46l14-10-3-17 17 3z"/><path d="M0 0l15 19M84 0L69 19M0 84l15-11M84 84L69 73"/></g></pattern>`;

/** x, y, width and tilt of the aircraft on Start, Preview and Ending. */
type Stand = [number, number, number, number];
interface Shapes {
  S: Stand;
  P: Stand;
  E: Stand;
  /** The airline's shapes on a full page, along the bottom, on a pop-up and on the landing card. */
  big: () => string;
  low: () => string;
  chip: (i: string) => string;
  card: () => string;
}
const SHAPES: Record<Exclude<AirKey, "lx">, Shapes> = {
  ba: {
    S: [-440, 212, 1380, -7],
    P: [60, 712, 760, -5],
    E: [-560, 150, 1500, -7],
    big: () =>
      full(1080, 0, `<defs>${ribbon("ra")}</defs>${wave("ra", "r", "M0 640C330 500 560 560 860 700S1500 900 1920 640V800C1530 990 1160 930 850 820S300 690 0 850z", "M560 598C680 618 770 660 860 700S1100 806 1240 836C1090 850 960 800 860 760S640 640 560 598z")}${wave("ra", "n", "M0 900C300 750 560 790 850 880S1500 1000 1920 850V1080H0z", "M620 822C720 838 790 860 850 880S1040 930 1150 944C1030 966 930 950 850 926S700 866 620 822z")}`),
    low: () =>
      full(330, 750, `<defs>${ribbon("rl")}</defs><g transform="translate(0 -58)">${wave("rl", "r", "M0 60C180 6 380 30 640 110S1120 226 1440 214C1200 262 900 250 620 176S200 90 0 128z")}</g>${wave("rl", "n", "M0 120C300 60 640 96 940 170S1440 290 1760 280C1560 326 1400 330 1300 330H0z", "M560 88C700 108 830 142 940 170S1130 222 1230 244C1100 250 990 222 900 200S680 130 560 88z")}`),
    chip: (i) => `<defs>${ribbon(`rt${i}`)}</defs>${wave(`rt${i}`, "n", "M0 0H70C96 30 74 62 100 92H0z")}`,
    card: () => `<defs>${ribbon("rk")}</defs>${wave("rk", "r", "M0 252C200 214 330 236 470 270S650 300 730 284V314C640 334 560 326 460 302S200 256 0 292z")}${wave("rk", "n", "M0 304C190 270 320 284 460 316S640 346 730 330V400H0z")}`,
  },
  u2: {
    S: [-390, 300, 1330, 0],
    P: [40, 690, 800, 0],
    E: [-540, 360, 1400, 0],
    big: () => full(1080, 0, `<defs>${orange("ua")}</defs><path d="M0 910H1920V1080H0z" fill="url(#ua)"/><path d="M0 889H1920" stroke="#ffa45c" stroke-width="22"/><path d="M0 905H1920" stroke="#fff" stroke-width="10"/>`),
    low: () => full(330, 750, `<defs>${orange("ub")}</defs><path d="M0 180H1920V330H0z" fill="url(#ub)"/><path d="M0 159H1920" stroke="#ffa45c" stroke-width="22"/><path d="M0 175H1920" stroke="#fff" stroke-width="10"/>`),
    chip: (i) => `<defs>${orange(`ut${i}`)}</defs><path d="M0 0H98V92H0z" fill="url(#ut${i})"/>`,
    card: () => `<defs>${orange("uk")}</defs><path d="M0 296H730V400H0z" fill="url(#uk)"/><path d="M0 275H730" stroke="#ffa45c" stroke-width="22"/><path d="M0 291H730" stroke="#fff" stroke-width="10"/>`,
  },
  lh: {
    S: [700, 240, 1290, 0],
    P: [1090, 690, 790, 0],
    E: [960, 330, 1350, 0],
    big: () =>
      full(1080, 0, `<defs>${navy("la")}<clipPath id="lac"><path d="M0 930L1050 860C1300 842 1420 760 1500 600L1700 200H1920V1080H0z"/></clipPath></defs><path d="M0 930L1050 860C1300 842 1420 760 1500 600L1700 200H1920V1080H0z" fill="url(#la)"/><g clip-path="url(#lac)" fill="none" stroke="#fff" opacity=".16">${range(7, (i) => `<circle cx="1760" cy="640" r="${90 + i * 84}" stroke-width="${i ? 2 : 12}"/>`)}</g><path d="M0 914L1050 844C1284 828 1398 750 1476 592L1672 200" fill="none" stroke="#ffad00" stroke-width="9"/>`),
    low: () =>
      full(330, 750, `<defs>${navy("lb")}<clipPath id="lbc"><path d="M0 116H1150C1300 116 1380 190 1500 330H0z"/></clipPath></defs><path d="M0 116H1150C1300 116 1380 190 1500 330H0z" fill="url(#lb)"/><g clip-path="url(#lbc)" fill="none" stroke="#fff" opacity=".16">${range(6, (i) => `<circle cx="1330" cy="330" r="${50 + i * 62}" stroke-width="${i ? 2 : 9}"/>`)}</g><path d="M0 100H1156C1320 100 1408 190 1526 330" fill="none" stroke="#ffad00" stroke-width="7"/>`),
    chip: (i) => `<defs>${navy(`lt${i}`)}</defs><path d="M0 0H62L100 92H0z" fill="url(#lt${i})"/><path d="M68 0L106 92" stroke="#ffad00" stroke-width="5"/>`,
    card: () => `<defs>${navy("lk")}</defs><path d="M0 300H730V400H0z" fill="url(#lk)"/><path d="M0 288H730" fill="none" stroke="#ffad00" stroke-width="6"/>`,
  },
  sk: {
    S: [700, 240, 1290, 0],
    P: [1090, 690, 790, 0],
    E: [960, 330, 1350, 0],
    big: () =>
      full(1080, 0, `<defs>${blue("sa")}</defs><path d="M0 850C700 850 1240 800 1540 540C1650 444 1720 320 1760 180H1920V1080H0z" fill="#d3d0c8"/><path d="M0 900C740 900 1320 850 1620 570C1720 476 1780 340 1810 180H1920V1080H0z" fill="url(#sa)"/><path d="M1150 1080C1500 960 1800 760 1920 480V1080z" fill="#fff" opacity=".07"/>`),
    low: () => full(330, 750, `<defs>${blue("sb")}</defs><path d="M0 92H980C1240 92 1430 190 1560 330H0z" fill="#d3d0c8"/><path d="M0 118H940C1180 118 1360 200 1480 330H0z" fill="url(#sb)"/><path d="M700 330C900 300 1090 230 1180 160 1330 210 1410 262 1480 330z" fill="#fff" opacity=".07"/>`),
    chip: (i) => `<defs>${blue(`st${i}`)}</defs><path d="M0 0H100C100 50 84 76 62 92H0z" fill="#d3d0c8"/><path d="M0 0H88C88 46 72 74 50 92H0z" fill="url(#st${i})"/>`,
    card: () => `<defs>${blue("sc")}</defs><path d="M0 276C300 276 600 272 730 216V400H0z" fill="#d3d0c8"/><path d="M0 300C320 300 620 296 730 246V400H0z" fill="url(#sc)"/>`,
  },
  sv: {
    S: [-360, 330, 1290, 0],
    P: [40, 760, 800, 0],
    E: [-520, 450, 1380, 0],
    big: () => {
      const q = (y: number, h: number) => `M0 ${y}C620 ${y} 1080 ${y - 10} 1420 ${y - 150}S1800 ${y - 420} 1920 ${y - 560}V${y - 560 + h * 1.7}C1800 ${y - 400 + h * 1.4} 1700 ${y - 250 + h} 1430 ${y - 130 + h}S640 ${y + h} 0 ${y + h}z`;
      return full(1080, 0, `<defs>${green("va")}</defs><path d="${q(760, 26)}" fill="#55c15a"/><path d="${q(798, 30)}" fill="#1c6fd0"/><path d="M0 846C620 846 1080 836 1420 696S1800 426 1920 286V1080H0z" fill="url(#va)"/><path d="M0 846C620 846 1080 836 1420 696S1800 426 1920 286V1080H0z" fill="url(#vap)"/>`);
    },
    low: () =>
      full(330, 750, `<defs>${green("vb")}</defs><path d="M0 62H900C1200 62 1440 180 1700 330H1640C1400 190 1180 82 900 82H0z" fill="#55c15a"/><path d="M0 92H890C1160 92 1380 196 1610 330H1540C1330 208 1140 116 890 116H0z" fill="#1c6fd0"/><path d="M0 128H880C1120 128 1310 214 1510 330H0z" fill="url(#vb)"/><path d="M0 128H880C1120 128 1310 214 1510 330H0z" fill="url(#vbp)"/>`),
    chip: (i) => `<defs>${green(`vt${i}`)}</defs><path d="M0 0H66C88 30 88 62 66 92H0z" fill="url(#vt${i})"/><path d="M75 0c22 30 22 62 0 92" fill="none" stroke="#1c6fd0" stroke-width="7"/><path d="M87 0c22 30 22 62 0 92" fill="none" stroke="#55c15a" stroke-width="5"/>`,
    card: () => `<defs>${green("vk")}</defs><path d="M0 250H440C590 250 680 236 730 206" fill="none" stroke="#55c15a" stroke-width="12"/><path d="M0 273H440C590 273 680 259 730 229" fill="none" stroke="#1c6fd0" stroke-width="13"/><path d="M0 294H440C590 294 680 280 730 250V400H0z" fill="url(#vk)"/><path d="M0 294H440C590 294 680 280 730 250V400H0z" fill="url(#vkp)"/>`,
  },
};

/** Where the aircraft stands on the Ending with a window for the game: x, y, width. */
const END_PLANE: Record<Exclude<AirKey, "lx">, [number, number, number]> = { ba: [40, 570, 820], u2: [30, 570, 820], lh: [40, 570, 800], sk: [40, 570, 800], sv: [30, 580, 820] };

export function livery(p: Kit): Screens {
  const { x } = p;
  const key = x.air && x.air !== "lx" ? x.air : "ba";
  const th = SHAPES[key];
  const m = p.facesRight;
  const V = (h: string) => `<div class="v-air a-${key}">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "v-pg");
  const plane = (s: "S" | "P" | "E", sh = "0 40px 30px #0a1c4a4d") => {
    const [px, y, w, r] = th[s];
    return p.plane ? b(px, y, w, 0, "v-pl", `<img src="${p.plane}" alt="" style="width:100%;display:block">`, `transform:rotate(${r}deg);filter:drop-shadow(${sh})`) : "";
  };
  // flipped, the airline's shapes rise behind the aircraft wherever it stands
  const flip = (h: string) => `<div style="position:absolute;inset:0;transform:scaleX(-1)">${h}</div>`;
  const by = (st: string) => p.credit(`${st};--dark:1`);
  const foot = () => th.low() + b(56, 954, 1240, 0, "v-ft", `<b>${x.flight}</b>${kvs(x.strip)}${kv(p.lands, x.eta)}`);
  const live = (n: string, h: string) => p.live(n, V(h));
  // a name with a letter below the line sits higher, so it stays clear of the line under it (easyJet's letters reach lowest)
  const low = /[gjpqyç,]/.test(x.to);
  return {
    S: () => {
      const px = m ? 1030 : 96;
      return V(
        page() +
          (key === "sv" ? flip(th.big()) : th.big()) +
          plane("S") +
          b(px - 12, low ? 16 : 34, 880, 0, "v-h1 fit", x.to, `font-size:${low && key === "u2" ? 210 : 236}px`) +
          b(px, 290, 800, 0, "v-sub fit", `from ${x.from}${x.dep ? ` at ${x.dep}` : ""}`) +
          b(px, 362, 700, 0, "v-cd", `<small>${x.count[0]}</small><b class="fit ct" style="max-width:${m ? 700 : 590}px">${x.count[1]}</b>`) +
          b(px, 966, m ? 800 : 1728, 0, "v-steps", x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")) +
          by(m ? "left:30px;top:30px" : "right:30px;top:30px"),
      );
    },
    P: () => {
      const px = m ? 1240 : 60;
      return V(
        page() +
          b(m ? 0 : 740, 0, 1180, 800, `v-map${m ? "" : " r"}`, p.map(1180, 800, x.done, { fs: 32, grid: 1, free: [0, 0.05, 1, 0.72] })) +
          (m ? th.low() : flip(th.low())) +
          b(px - 4, low ? 48 : 60, 660, 0, "v-h1 fit", x.to, `font-size:${low && key === "u2" ? 134 : 154}px`) +
          b(px + 4, 236, 620, 0, "v-sub fit", p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)) +
          p.win(px, 316, 620, 372, "rock.jpg", "v-win") +
          b(px, 716, 620, 0, "v-kv", kvs(x.pre)) +
          plane("P", "0 26px 18px #0a1c4a66") +
          by(m ? "right:30px;top:20px" : "left:60px;top:20px"),
      );
    },
    F: () => live("cruise.jpg", p.slim()),
    I: () => live("cruise.jpg", foot() + b(1250, 924, 620, 0, "v-over fit", p.overOr)),
    O: () =>
      V(
        b(
          1466,
          46 + p.down,
          414,
          0,
          "v-to",
          p.shown((q) => `<div>${svg(110, 92, th.chip(q.key), "position:absolute;left:0;top:0;overflow:visible")}${ic(q.icon, 74, "position:absolute;left:5px;top:9px;color:#fff")}<p><small>${q.name}</small><b>${q.text}</b></p></div>`),
        ),
      ),
    L: () => live("touch.jpg", p.slim() + (p.fpm ? b(1552, p.down ? 890 : 808, 330, 162, "v-ld", `${svg(730, 400, th.card(), "position:absolute;left:0;bottom:0;width:330px;height:181px")}<b>${p.fpm}<i>fpm</i></b><p>${p.join(p.feel, p.gText)}</p>`) : "")),
    C: () => live("sunset.jpg", b(84, 60, 1760, 0, "v-h1 fit", x.big, "color:#fff;font-size:250px;text-shadow:0 4px 40px #0a1c4a88") + b(98, 340, 1700, 0, "v-sub", p.join(p.overOr, p.landing || null), "color:#fff;text-shadow:0 1px 14px #0a1c4a99")),
    B: () =>
      V(
        page() +
          th.low() +
          p.win(724, 44, 1136, 639, "wing.jpg", "v-win") +
          b(70, 60, 580, 0, "v-h1", "Be<br>right<br>back", "font-size:176px;line-height:.94") +
          b(76, 600, 540, 0, "v-sub fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `,<br>${p.landing}` : ""}`) +
          b(1000, 704, 860, 0, "v-kv", kvs(x.brb)),
      ),
    E: () => {
      const px = m ? 1000 : 96;
      if (p.o.window) {
        // the aircraft and the airline's shapes sit lower, clear of the words and the list
        const [ax, ay, aw] = END_PLANE[key];
        return V(
          page() +
            `<div style="position:absolute;inset:0;transform:translateY(${key === "u2" ? 20 : 60}px)">${th.low()}</div>` +
            (p.plane ? b(ax, ay, aw, 0, "v-pl", `<img src="${p.plane}" alt="" style="width:100%;display:block">`, "filter:drop-shadow(0 26px 18px #0a1c4a4d)") : "") +
            b(56, 50, 800, 0, "v-h1 fit", "Thanks<br>for watching", "font-size:128px;line-height:.96") +
            b(62, 318, 790, 0, "v-fx", `${p.fpm ? `<p class="v-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`) +
            p.gameWindow("v-win") +
            (p.hasList ? b(900, 626, 960, 0, "v-bd", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            b(96, 976, 1728, 0, "v-ft", kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "")) +
            by("left:30px;top:14px"),
        );
      }
      return V(
        page() +
          (key === "ba" && !p.hasList ? th.big() : th.low()) +
          plane("E") +
          (p.hasList ? b(px - 6, 56, 860, 0, "v-h1 fit", "Thanks for watching", "font-size:106px") : b(px - 8, 56, 860, 0, "v-h1 fit", "Thanks<br>for watching", "font-size:160px;line-height:.96")) +
          b(px, p.hasList ? 196 : 400, 860, 0, "v-fx", `${p.fpm ? `<p class="v-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`) +
          (p.hasList ? b(px, 398, 820, 0, "v-bd", p.list()) : "") +
          b(96, 966, 1728, 0, "v-ft", kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "")) +
          by(m ? "left:30px;top:30px" : "right:30px;top:30px"),
      );
    },
  };
}

/* ---------- 8 Jet-age poster ---------- */

export function poster(p: Kit): Screens {
  const { x } = p;
  const BOWL = `style="font-family:var(--s-bowlby),sans-serif"`;
  const star = (r: number, n: number, k: number) => {
    let d = "";
    for (let i = 0; i < n * 2; i++) {
      const a = (i * Math.PI) / n,
        q = i % 2 ? r * k : r;
      d += `${i ? "L" : "M"}${(r + q * Math.sin(a)).toFixed(1)} ${(r - q * Math.cos(a)).toFixed(1)}`;
    }
    return `${d}z`;
  };
  const art = (n: string, px: number, y: number, w: number, h: number, st = "") => b(px, y, w, h, "j-art", `<img src="/stream/${n}" alt="" style="${st}">`);
  const way = `${x.from} to ${x.to}`;
  const badge = (px: number, y: number, d: number) =>
    b(
      px,
      y,
      d,
      d,
      "j-bd",
      svg(
        400,
        400,
        `<defs><clipPath id="sd-jc"><circle cx="200" cy="200" r="134"/></clipPath><path id="sd-ja" d="M200 200m-155 0a155 155 0 0 1 310 0"/><path id="sd-jb" d="M200 200m-178 0a178 178 0 0 0 356 0"/></defs><circle cx="200" cy="200" r="198" fill="#fbe2ae"/><circle cx="200" cy="200" r="188" fill="#0b2e3a"/><image href="/stream/p_rock.webp" x="14" y="60" width="640" height="230" clip-path="url(#sd-jc)"/><path d="M66 224a136 136 0 0 0 268 0z" fill="#0b2e3a"/><circle cx="200" cy="200" r="134" fill="none" stroke="#fbe2ae" stroke-width="5"/><g fill="#fbe2ae" text-anchor="middle" ${BOWL}><text font-size="${Math.min(29, (29 * 21) / way.length)}"><textPath href="#sd-ja" startOffset="50%">${way}</textPath></text><text font-size="${Math.min(30, (30 * 20) / x.airline.length)}" fill="#f5a83d"><textPath href="#sd-jb" startOffset="50%">${x.airline}</textPath></text><text x="200" y="290" font-size="62">${x.b}</text></g>`,
        "width:100%;height:100%",
      ),
    );
  const nm = (px: number, y: number, s: number, t: string, max = 1800, c = "#fbe2ae") => b(px, y, max, 0, "j-nm fit", t, `font-size:${s}px;color:${c};text-shadow:.035em .035em 0 #e8643c`);
  const burst = (px: number, y: number, d: number, r: number) =>
    p.fpm
      ? b(px, y, d, d, "j-st", svg(560, 560, `<path d="${star(280, 28, 0.86)}" fill="#e8643c"/><circle cx="280" cy="280" r="222" fill="none" stroke="#fbe2ae" stroke-width="6"/><g fill="#fbe2ae" text-anchor="middle"><text x="280" y="196" font-size="68" ${BOWL}>${p.feel}</text><text x="280" y="338" font-size="${p.fpm.length > 4 ? 122 : 146}" letter-spacing="-6" ${BOWL}>${p.fpm}</text><text x="280" y="414" font-size="62" font-weight="700">${p.join("fpm", p.gText)}</text></g>`, "width:100%;height:100%"), `transform:rotate(${r}deg)`)
      : "";
  // the sticker on the end of a pennant
  const pennant = () =>
    b(150, 904, 1600, 132, "j-pn", `<div class="j-p1"><span>${x.landed ? `Down in ${x.to}` : p.overOr}</span></div><div class="j-p2">${x.strip.map((v) => `<span><small>${v[0]}</small><b>${v[1]}${v[2] ? `<i>${v[2]}</i>` : ""}</b></span>`).join("")}${x.eta ? `<span><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`) + badge(34, 826, 232);
  const dark = "background:#0b2e3a";
  const INKS = [
    ["#e8643c", "#0b2e3a", "#fbe2ae"],
    ["#14505a", "#f5a83d", "#fbe2ae"],
    ["#f5a83d", "#b02f14", "#0b2e3a"],
  ];
  const board = x.steps[1]?.[1];
  const end: Field[] = [...x.sum, ...(x.stand ? ([["On stand", x.stand]] as Field[]) : []), ...p.wxField];
  return {
    S: () =>
      b(0, 0, 1920, 1080, "j-bg") +
      art("p_rock.webp", 0, 0, 1920, 810, "object-position:12% 50%") +
      b(0, 808, 1920, 272, "", "", dark) +
      b(1130, 728, 790, 90, "", "", dark) +
      // the picture has British Airways written on it
      (x.air === "ba" ? b(810, 30, 1090, 0, "j-pl", `<img src="/stream/p_plane.webp" alt="" style="width:100%">`, "transform:rotate(-9deg)") : "") +
      nm(64, 690, 232, x.to, 1180) +
      b(80, 960, 1160, 0, "j-tx fit", `from ${x.from}${x.dep ? ` at ${x.dep}` : ""} by ${x.airline}`) +
      b(1240, 700, 600, 0, "j-cd", `<small>${x.count[0]}</small><b class="fit ct" style="max-width:600px">${x.count[1]}</b>`) +
      (board ? b(1300, 930, 540, 0, "j-tx", `Boarding from ${board}`, "text-align:right") : ""),
    P: () =>
      b(0, 0, 1920, 1080, "j-bg") +
      b(0, 0, 1920, 1080, "j-map", p.map(1920, 1080, x.done, { fs: 38, rw: 9, r: 15, free: [0, 0.42, 1, 0.7] })) +
      b(0, 0, 1120, 262, "", "", dark) +
      nm(60, 48, 184, x.to, 1010) +
      p.win(1190, 50, 670, 392, "rock.jpg", "j-win") +
      b(70, 860, 1780, 166, "j-tk", `${kvs(x.pre)}<em>${x.status}</em>`),
    F: () => p.live("cruise.jpg", p.slim()),
    I: () => p.live("cruise.jpg", pennant()),
    O: () =>
      b(
        44,
        40 + p.down,
        400,
        0,
        "j-to",
        p.shown((q) => {
          const [k, hi, t] = INKS[q.icon] ?? ["#0b2e3a", "#f5a83d", "#fbe2ae"];
          return `<div style="--k:${k};--hi:${hi};--t:${t}"><span>${ic(q.icon, 88)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`;
        }),
      ),
    L: () => p.live("touch.jpg", p.slim() + burst(1650, p.down ? 820 : 738, 232, -7)),
    C: () => p.live("sunset.jpg", nm(70, 40, 250, x.big) + b(86, 300, 1700, 0, "j-tx", p.join(p.overOr, p.landing || null), "font-size:42px")),
    B: () => b(0, 0, 1920, 1080, "j-bg") + art("p_sun.webp", 0, 0, 1920, 1080) + p.win(716, 60, 1130, 636, "wing.jpg", "j-win") + nm(60, 56, 168, "Back<br>in a<br>jiffy", 640) + b(70, 860, 1780, 166, "j-tk", `${kvs(x.brb)}${x.eta ? `<em>${p.lands} ${x.eta}</em>` : ""}`),
    E: () => p.o.window ?
      b(0, 0, 1920, 1080, "j-bg") +
      art("p_sun.webp", 0, 0, 1920, 1080) +
      nm(64, 40, 122, "Thanks<br>for watching", 780) +
      burst(p.hasList ? 592 : 240, p.hasList ? 290 : 330, p.hasList ? 236 : 440, 8) +
      p.gameWindow("j-win", 14) +
      (p.hasList ? b(64, 538, 776, 0, "j-bdb", p.list()) : "") +
      b(70, 880, 1780, 160, "j-tk j-tk6", `${kvs(end)}${p.early ? `<em>${p.cap(p.early)}</em>` : ""}`)
    :
      b(0, 0, 1920, 1080, "j-bg") +
      art(x.air === "ba" ? "p_nose.webp" : "p_sun.webp", 0, 0, 1920, 1080) +
      nm(64, 40, 150, "Thanks<br>for watching") +
      (p.hasList ? burst(1440, 40, 270, 8) + b(1172, 350, 686, 0, "j-bdb", p.list()) : burst(1480, 330, 320, 8)) +
      b(70, 860, 1780, 166, "j-tk j-tk6", `${kvs(end)}${p.early ? `<em>${p.cap(p.early)}</em>` : ""}`),
  };
}

/* ---------- 4 Swiss ---------- */

export function swiss(p: Kit): Screens {
  const { x } = p;
  const m = p.facesRight;
  // rings that double in thickness, turned against each other; the coloured one is how far the flight has got
  const rings = (s: number, done: number) =>
    svg(
      1000,
      1000,
      `<g fill="none" transform="rotate(-90 500 500)">${(
        [
          [92, 18, 0.62, 0.1],
          [128, 30, 0.5, 0.55],
          [182, 52, 0.38, 0.2],
          [268, 92, done, 0],
          [398, 140, 0.3, 0.42],
        ] as number[][]
      )
        .map((a, i) => `<circle cx="500" cy="500" r="${a[0]}" stroke="${i === 3 ? "var(--hr)" : "#0b0b0b"}" stroke-width="${a[1]}" pathLength="100" stroke-dasharray="${a[2] * 100} 100" transform="rotate(${a[3] * 360} 500 500)"/>`)
        .join("")}</g>`,
      `width:${s}px;height:${s}px;display:block;overflow:visible`,
    );
  const tab = (a: Field[], c = "") => `<div class="h-tab ${c}">${a.map((v) => `<p><small>${v[0]}</small><b>${v[1]}${v[2] ? ` ${v[2]}` : ""}</b></p>`).join("")}</div>`;
  const band = () =>
    b(0, 972, 1920, 108, "h-band", `<b class="h-fl">${x.flight}</b>${x.strip.map((v) => `<span><small>${v[0]}</small><b>${v[1]}${v[2] ? `<i>${v[2]}</i>` : ""}</b></span>`).join("")}${x.eta ? `<span><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}<div class="h-bar"><small>${x.from}</small><small>${x.to}</small><u style="width:${(x.done * 100).toFixed(1)}%"></u></div>`, `grid-template-columns:300px repeat(${x.strip.length + (x.eta ? 1 : 0)},210px) 1fr`);
  const some = (k: string, v: string | null): Field[] => (v ? [[k, v]] : []);
  const boarding = x.step < 0 ? 0 : (x.step + x.stepPart) / 4;
  return {
    S: () => {
      const right = "text-align:right";
      return (
        b(0, 0, 1920, 1080, "h-w") +
        b(m ? 60 : 960, -160, 900, 900, "h-r", rings(900, x.done || boarding)) +
        (p.plane ? b(m ? 30 : 716, x.air === "lx" ? 170 : 220, 1160, 0, "h-pl", `<img src="${p.plane}" alt="" style="width:100%;display:block">`, x.air === "ba" ? "transform:rotate(-12deg)" : "") : "") +
        b(m ? 1394 : 56, 48, 500, 0, "h-cd", `<small>${x.count[0]}</small><b class="fit ct">${x.count[1]}</b>`) +
        b(m ? 1394 : 56, 330, 470, 0, "", tab(x.steps, `on${x.step + 1}`)) +
        b(36, (/[gjpqy]/.test(x.to) ? 640 : 690) - (x.to.length > 6 ? (/[gjpqy]/.test(x.to) ? 75 : 45) : 0), 1828, 0, "h-xl fit", x.to, m ? right : "") +
        b(m ? 56 : 1244, 960, 620, 0, "h-t", `<span class="fit" style="display:block">${x.flight}, from ${x.from}${x.dep ? ` at ${x.dep}` : ""}</span>${p.join(x.airline, x.type)}`, m ? "" : right) +
        p.credit(`${m ? "right" : "left"}:36px;top:1046px;--dark:1`)
      );
    },
    P: () =>
      p.map(1240, 1080, x.done, { fs: 34, rw: 8, r: 13 }) +
      b(1240, 0, 680, 1080, "h-w") +
      p.win(1240, 0, 680, 400, "rock.jpg") +
      b(1284, 424, 600, 0, "h-xl fit", x.to, "font-size:150px") +
      b(1290, 580, 600, 0, "h-t", p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)) +
      b(1290, 686, 580, 0, "", tab([...x.pre, ...some("Arrives", x.arr)])),
    F: () => p.live("cruise.jpg", p.slim()),
    I: () => p.live("cruise.jpg", b(50, 812, 1800, 0, "h-xl h-ov fit", p.overOr) + band()),
    O: () => b(1700, p.o.strip === "top" ? 70 : 0, 220, 0, "h-sq", p.shown((q) => `<div class="${q.icon === 1 ? "r" : ""}">${ic(q.icon, 76)}<p><small>${q.name}</small><b class="fit">${q.text}</b></p></div>`)),
    L: () => p.live("touch.jpg", p.slim() + (p.fpm ? b(1622, p.o.strip === "top" ? 936 : 866, 298, 144, "h-ld", `<b>${p.fpm}<i>fpm</i></b><p>${p.join(p.feel, p.gText)}</p>`) : "")),
    C: () => p.live("sunset.jpg", b(30, 690, 1290, 0, "h-xl h-ov fit", x.big, "font-size:400px") + b(1340, 936, 540, 0, "h-t", `${p.overOr}${p.landing ? `<br>${p.cap(p.landing)}` : ""}`, "color:#fff;text-align:right;text-shadow:0 1px 12px #0008")),
    B: () =>
      b(0, 0, 1920, 1080, "h-w") +
      b(-330, 430, 1000, 1000, "h-r", rings(1000, x.done || boarding)) +
      p.win(760, 0, 1160, 652, "wing.jpg") +
      b(44, 30, 720, 0, "h-xl", "Be<br>right<br>back", "font-size:214px") +
      b(760, 700, 1104, 0, "", tab([...x.brb, ...some(p.lands, x.eta)])),
    E: () => p.o.window ?
      b(0, 0, 1920, 1080, "h-w") +
      b(46, 52, 800, 0, "h-xl", "Thanks<br>for<br>watching", "font-size:140px") +
      (p.fpm ? b(0, 456, 840, 132, "h-red", `<b>${p.fpm}</b><p>feet a minute<br>${p.join(p.feel, p.gText, p.bounce)}</p>`, "padding-left:56px") : "") +
      b(56, 616, 784, 0, "", tab([...x.sum, ...some("Landed", x.landed ? x.eta : null), ...some("On stand", x.stand), ...some("Against the plan", p.early), ...p.wxShort], "sm")) +
      p.gameWindow() +
      (p.hasList ? b(900, 636, 960, 0, "", p.list("", 7)) : p.photo("sunset.jpg", "left:900px;top:640px;width:960px;height:380px;object-position:72% 60%"))
    :
      p.photo("sunset.jpg", `left:0;width:1160px;height:${p.hasList ? 700 : 1080}px;object-position:72% ${p.hasList ? 70 : 50}%`) +
      (p.hasList ? b(0, 700, 1160, 380, "h-w", `<div style="padding:26px 50px 0 56px">${p.list()}</div>`) : "") +
      b(1160, 0, 760, 1080, "h-w", `<div class="h-xl" style="font-size:136px;padding:30px 0 0 46px">Thanks<br>for<br>watching</div>`) +
      (p.fpm ? b(1160, 424, 760, 132, "h-red", `<b>${p.fpm}</b><p>feet a minute<br>${p.join(p.feel, p.gText, p.bounce)}</p>`) : "") +
      b(1210, 590, 660, 0, "", tab([...x.sum, ...some("Landed", x.landed ? x.eta : null), ...some("On stand", x.stand), ...some("Against the plan", p.early), ...p.wxShort], "sm")),
  };
}
