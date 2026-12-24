/**
 * Livery for easyJet: "Painted on the side". Its first aircraft (1995) wore the booking number along the
 * fuselage in huge orange figures, over a thin line and the cabin windows. Here the flight's own numbers are
 * painted there, and the window blinds go up as the flight goes on. The airline's lettering isn't copied.
 */
import { b, ic, kv, kvs, range, svg, type Kit, type Screens } from "./parts";

/** Cabin windows, `open` of them with the blind up (the next one is on its way). */
export function windows(w: number, n: number, open: number, h: number): string {
  const step = w / n,
    ww = h * 0.7,
    f = h * 0.075;
  return svg(
    w,
    h,
    range(n, (i) => {
      const x = i * step + (step - ww) / 2,
        up = Math.max(0, Math.min(1, open - i)),
        ih = h - 2 * f,
        iw = ww - 2 * f,
        // a blind that is up still shows its edge
        bh = ih * (1 - up * 0.88);
      const r = iw * 0.44;
      return `<g transform="translate(${x.toFixed(1)} 0)"><rect width="${ww.toFixed(1)}" height="${h}" rx="${(ww * 0.45).toFixed(1)}" class="ez-fr"/><g transform="translate(${f} ${f})"><rect width="${iw.toFixed(1)}" height="${ih.toFixed(1)}" rx="${r.toFixed(1)}" class="ez-sky"/><path d="M0 ${r.toFixed(1)}A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${r.toFixed(1)} 0H${(iw - r).toFixed(1)}A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${iw.toFixed(1)} ${r.toFixed(1)}V${Math.max(r, Math.min(ih - r, bh)).toFixed(1)}${bh > ih - r ? `A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${(iw - r).toFixed(1)} ${ih.toFixed(1)}H${r.toFixed(1)}A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 0 ${(ih - r).toFixed(1)}` : "H0"}z" class="ez-bl"/></g></g>`;
    }),
    "display:block;flex:none",
  );
}

export function easyjet(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-u2">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "ez-pg");
  const rule = (y: number, l = 0, w = 1920) => b(l, y, w, 10, "ez-ru");
  /** The orange over the crown, and the block that runs up into the tail: the two shapes of today's aircraft. */
  const crown = () => svg(1920, 420, `<path d="M1040 0C1330 26 1610 120 1920 344V0z" fill="var(--or)"/>`, "position:absolute;left:0;top:0");
  const slab = (y: number) => b(0, y, 1920, 1080 - y, "ez-sl");
  const plane = (l: number, y: number, w: number) => (p.plane ? b(l, y, w, 0, "", `<img src="${p.plane}" alt="" style="width:100%;display:block">`) : "");
  const by = (st: string) => p.credit(`${st};--dark:1`);
  /** The front door; its window sits in the row of the others. */
  const door = (l: number, y: number, w: number, h: number) => b(l, y, w, h, "ez-dr", "<i></i><u></u>");
  // how far boarding has come: each blind is up by pushback
  const boarded = x.landed ? 1 : x.steps.length ? Math.max(0, Math.min(1, (x.step + x.stepPart) / Math.max(1, x.steps.length - 1))) : 0.5;
  const live = (n: string, h: string) => p.live(n, V(h));
  const facts = () => `${p.fpm ? `<p class="ez-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");
  const strip = () =>
    `<div class="slim ez-slim ${p.o.strip === "top" ? "up" : ""}"><b class="s-id">${x.flight}</b><span class="ez-pr"><b>${x.a}</b>${windows(540, 20, x.done * 20, 36)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${v[1]}${v[2] ? `<i>${v[2]}</i>` : ""}</b></span>`).join("")}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;

  return {
    S: () =>
      V(
        page() +
          crown() +
          b(96, 48, 700, 0, "ez-la", x.count[0]) +
          b(80, 128, 1410, 390, "ez-no", `<b class="fit ct" style="max-width:1410px">${x.count[1]}</b>`) +
          rule(536) +
          b(0, 580, 1920, 128, "", windows(1920, 18, boarded * 18, 128)) +
          door(1540, 150, 262, 706) +
          (x.reg ? b(1540, 872, 262, 0, "ez-rg", x.reg) : "") +
          b(92, 732, 1380, 0, "ez-ci fit", `${x.to}<span>from ${x.from}${x.dep ? ` at ${x.dep}` : ""}</span>`) +
          slab(912) +
          b(96, 938, 1728, 0, x.steps.length ? "ez-st" : "ez-kv", !x.steps.length ? kvs(p.about) : x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")),
      ),
    P: () =>
      V(
        page() +
          b(820, 0, 1100, 790, "ez-mp", p.map(1100, 790, x.done, { fs: 34, free: [0.08, 0.06, 0.96, 0.8], rw: 8, r: 11 })) +
          b(80, 54, 700, 0, "", `<div class="ez-pa fit" style="font-size:150px">${x.to}</div><div class="ez-su fit" style="margin:6px 0 0 6px">${p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)}</div>`) +
          p.win(86, 316, 650, 390, "rock.jpg", "ez-win") +
          rule(782) +
          slab(900) +
          b(86, 926, 1000, 0, "ez-kv", kvs(x.pre)) +
          plane(1110, 700, 790) +
          by("right:24px;top:14px"),
      ),
    F: () => live("cruise.jpg", strip()),
    I: () =>
      live(
        "cruise.jpg",
        svg(1920, 260, `<path d="M0 46C500 6 1420 6 1920 46V260H0z" fill="#fff"/><path d="M0 54C500 14 1420 14 1920 54" fill="none" stroke="var(--or)" stroke-width="16"/>`, "position:absolute;left:0;top:820px") +
          b(60, 866, 700, 0, "ez-pa", x.flight, "font-size:112px") +
          b(560, 886, 1300, 0, "ez-kv ez-ik", `${kvs(x.strip)}${kv(p.lands, x.eta)}`) +
          b(56, 1002, 130, 0, "ez-ap", x.a) +
          b(180, 994, 1560, 62, "", windows(1560, 34, x.done * 34, 62)) +
          b(1734, 1002, 130, 0, "ez-ap r", x.b),
      ),
    O: () => V(b(1450, 46 + p.down, 430, 0, "ez-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1452, p.down ? 836 : 746, 430, 216, "ez-ld", `<b>${p.fpm}<i>fpm</i></b><u></u><p>${p.join(p.feel, p.gText)}</p>`) : "")),
    C: () => live("sunset.jpg", b(84, 56, 1750, 0, "ez-pa ez-on fit", x.big, "font-size:260px") + b(100, 352, 1700, 0, "ez-su ez-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          b(72, 54, 640, 0, "ez-pa", "Back<br>in a bit", "font-size:158px;line-height:.98") +
          b(80, 400, 590, 0, "ez-su fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `,<br>${p.landing}` : ""}`) +
          rule(762) +
          p.win(724, 48, 1136, 639, "wing.jpg", "ez-win big") +
          b(0, 808, 1920, 104, "", windows(1920, 22, x.done * 22, 104)) +
          slab(946) +
          b(96, 962, 1728, 0, "ez-kv", kvs(x.brb)),
      ),
    E: () => {
      if (p.o.window)
        return V(
          page() +
            b(56, 44, 800, 0, "ez-pa fit", "Thanks<br>for watching", "font-size:128px;line-height:1") +
            b(62, 322, 790, 0, "ez-fx", facts()) +
            rule(900, 0, 860) +
            slab(944) +
            plane(20, 588, 850) +
            p.gameWindow("ez-win big", 16) +
            (p.hasList ? b(900, 630, 960, 0, "ez-bd", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            b(96, 960, 1728, 0, "ez-kv", total()) +
            by("left:24px;top:12px"),
        );
      return V(
        page() +
          b(76, 44, p.hasList ? 900 : 1760, 0, "ez-pa fit", p.hasList ? "Thanks<br>for watching" : "Thanks for watching", `font-size:${p.hasList ? 146 : 210}px;line-height:1`) +
          b(84, p.hasList ? 352 : 300, 860, 0, "ez-fx", facts()) +
          (p.hasList ? b(1040, 70, 800, 0, "ez-bd", p.list("", 7)) : "") +
          rule(844) +
          slab(900) +
          (p.hasList ? plane(790, 526, 1100) : plane(700, 440, 1180)) +
          b(96, 938, 1728, 0, "ez-kv", total()) +
          by(p.hasList ? "left:24px;top:14px" : "right:24px;top:14px"),
      );
    },
  };
}
