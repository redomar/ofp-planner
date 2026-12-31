/**
 * Livery for Transavia: "Cut paper". Sheets of green and white paper lie on each other, each cut along a coast and
 * casting its shadow on the one below; the page is the top sheet. A paper aircraft crosses them as the flight goes on.
 * On the map the sheets follow the real coast (paper.ts). No logo or lettering of the airline's is copied.
 * (The picture: scripts/craft-textures.py, cut.)
 */
import { PAPER_MAP } from "./paper";
import { b, ic, JET, kv, kvs, svg, val, type Kit, type Screens } from "./parts";

export function transavia(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-hv">${h}</div>`;
  const live = (n: string, h: string) => p.live(n, V(h));
  const boarded = !x.steps.length || x.landed ? 1 : Math.max(0, Math.min(1, (x.step + x.stepPart) / Math.max(1, x.steps.length - 1)));
  const flown = x.landed ? 1 : x.done;

  const white = () => b(0, 0, 1920, 1080, "hv-pg");
  /** The top sheet, `w` wide, its right side cut in a long wave. */
  const page = (w: number, h = 1080) =>
    svg(w + 60, h, `<path d="M0 0H${w}C${w - 45} ${h * 0.28} ${w + 50} ${h * 0.52} ${w} ${h * 0.75}C${w - 20} ${h * 0.84} ${w - 14} ${h * 0.93} ${w + 10} ${h}H0Z" fill="#fdfffd"/>`, "position:absolute;left:0;top:0;overflow:visible", "hv-sh");
  /** The sheets, and the paper aircraft `at` of the way across them. The page lies over the top and one side ("r", "l"), cut in a wave. */
  const art = (l: number, t: number, w: number, h: number, at: number, size = 210, side: "" | "r" | "l" = "") => {
    const X = w * (0.2 + 0.5 * at) - size / 2,
      Y = h * (0.76 - 0.42 * at) - size / 2,
      turn = (Math.atan2(-0.42 * h, 0.5 * w) * 180) / Math.PI;
    const over = side
      ? svg(w, h, `<path d="M-40 -40H${w + 40}V${h + 40}H${w - 34}C${w - 10} ${h * 0.75} ${w - 62} ${h * 0.6} ${w - 40} ${h * 0.38}C${w - 26} ${h * 0.2} ${w - 60} 34 ${w * 0.8} 34C${w * 0.62} 34 ${w * 0.56} 58 ${w * 0.38} 50C${w * 0.2} 42 ${w * 0.14} 16 -40 26Z" fill="#fdfffd"${side === "l" ? ` transform="translate(${w} 0) scale(-1 1)"` : ""}/>`, "position:absolute;left:0;top:0;overflow:visible", "hv-sh")
      : "";
    return b(l, t, w, h, "hv-art", svg(size, size, `<path d="${JET}" transform="scale(${size / 100}) rotate(${turn.toFixed(1)} 50 50)" fill="#fff"/>`, `position:absolute;left:${X.toFixed(1)}px;top:${Y.toFixed(1)}px;overflow:visible`, "hv-jet") + over);
  };
  /** The way flown: a slot cut in the sheet, filled with a bright strip as far as `done`. */
  const way = (w: number, h: number, done: number) => `<span class="hv-wy" style="width:${w}px;height:${h}px"><i style="width:${(done * 100).toFixed(2)}%"></i></span>`;
  const steps = () => `<div class="hv-st">${x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")}</div>`;
  const foot = (h: string, done: number, c = "hv-kv") => b(0, 908, 1920, 172, "hv-ft") + b(84, 896, 1752, 0, "", way(1752, 24, done)) + b(84, 954, 1752, 0, c, h);
  const total = () => kvs(x.sum.length ? x.sum : p.about) + (x.landed ? kv("Landed", x.eta) : "");
  const facts = () => `${p.fpm ? `<p class="hv-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const strip = () =>
    `<div class="slim hv-slim ${p.slimIs}"><b class="s-id">${x.flight}</b><span class="s-pr"><b>${x.a}</b>${way(p.len(x.strip.length > 3 ? 340 : 480), 22, x.done)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${val(v)}</b></span>`).join("")}${p.rad()}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;
  const thanks = (w: number, s: number) => b(80, 56, w, 0, "hv-hx fit", "Thanks<br>for watching", `font-size:${s}px`);
  const c = p.o.paper;
  const paper = c ? `<image class="hv-cut" href="${c.url}" x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" preserveAspectRatio="none"/>` : "";
  const digits = /\d/.test(x.count[1]);

  return {
    S: () =>
      V(
        white() +
          art(860, 0, 1060, 908, 0.08 + boarded * 0.1, 240) +
          page(890) +
          b(84, 70, 760, 0, "hv-la fit", x.count[0]) +
          b(76, digits ? 122 : 156, 770, 0, "hv-hx nu", `<b class="fit">${x.count[1]}</b>`, `font-size:${digits ? 270 : 118}px`) +
          b(78, 512, 770, 0, "hv-hx fit", x.to, "font-size:168px") +
          b(84, 722, 760, 0, "hv-su fit", p.fromAt) +
          b(84, 782, 760, 0, "hv-su dim fit", p.join(x.flight, x.type)) +
          foot(x.steps.length ? steps() : kvs(p.about), boarded, x.steps.length ? "" : "hv-kv"),
      ),
    P: () =>
      V(
        b(860, 0, PAPER_MAP.w, PAPER_MAP.h, "hv-mp", p.map(PAPER_MAP.w, PAPER_MAP.h, x.done, { fs: 42, rw: 11, r: 14, free: PAPER_MAP.free, over: paper })) +
          page(900) +
          b(78, 48, 770, 0, "hv-hx fit", x.to, "font-size:158px") +
          b(84, 242, 760, 0, "hv-su fit", p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)) +
          p.win(84, 326, 744, 418, "rock.jpg", "hv-win") +
          b(84, 800, 744, 0, "hv-kv two", kvs(x.pre)),
      ),
    F: () => live("cruise.jpg", strip()),
    I: () =>
      live(
        "cruise.jpg",
        p.low(
          `<div class="hv-lo">${svg(p.W, 190, `<path d="M0 62C${p.W * 0.18} 14 ${p.W * 0.3} 6 ${p.W * 0.46} 26S${p.W * 0.8} 66 ${p.W} 30V190H0Z" fill="#00a058"/>`, "position:absolute;left:0;top:890px", "hv-sh")}${svg(p.W, 180, `<path d="M0 60C${p.W * 0.2} 18 ${p.W * 0.34} 22 ${p.W * 0.5} 34S${p.W * 0.84} 58 ${p.W} 34V180H0Z" fill="#00d66c"/>`, "position:absolute;left:0;top:900px", "hv-sh")}${svg(p.W, 166, `<path d="M0 46C${p.W * 0.22} 16 ${p.W * 0.36} 22 ${p.W * 0.52} 28S${p.W * 0.86} 44 ${p.W} 28V166H0Z" fill="#fdfffd"/>`, "position:absolute;left:0;top:914px", "hv-sh")}</div>` +
            b(72, 974, 330, 0, "hv-id", `<b class="fit">${x.flight}</b><small>${x.a} ${x.b}</small>`) +
            b(430, 976, 560, 0, "", way(560, 24, x.done)) +
            b(430, 1012, 560, 0, "hv-ov fit", p.overOr) +
            b(1060, 966, p.W - 1132, 0, "hv-kv", kvs(x.strip) + kv(p.lands, x.eta)),
        ),
      ),
    O: () => V(b(1440, 46 + p.under, 430, 0, "hv-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1390, p.down ? 806 : 706, 480, 254, "hv-ld", `<b>${p.fpm}<i>fpm</i></b><p class="fit">${p.join(p.feel, p.gText)}</p>${way(420, 22, 1)}`) : "")),
    C: () => live("sunset.jpg", b(76, 66, 1760, 0, "hv-hx hv-on fit", x.big, "font-size:290px") + b(88, 380, 1700, 0, "hv-su hv-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        white() +
          b(76, 66, 570, 0, "hv-hx", "Be right<br>back", "font-size:142px") +
          art(0, 400, 680, 680, flown, 180, "r") +
          p.win(724, 60, 1136, 639, "wing.jpg", "hv-win") +
          b(724, 748, 1136, 0, "hv-hd fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `, ${p.landing}` : ""}`) +
          b(724, 828, 1136, 0, "", way(1136, 24, flown)) +
          b(724, 880, 1136, 0, "hv-kv", kvs(x.brb)) +
          b(724, 1006, 1136, 0, "hv-ca fit", "Transavia’s first flight left Amsterdam for Naples in November 1966."),
      ),
    E: () => {
      if (p.o.window)
        return V(
          white() +
            art(0, 540, 860, 368, flown, 150, "r") +
            thanks(780, 118) +
            b(84, 322, 770, 0, "hv-fx", facts()) +
            p.gameWindow("hv-win") +
            (p.hasList ? b(900, 626, 960, 0, "hv-bd sm", p.list()) : b(900, 640, 960, 250, "", p.flown())) +
            foot(total(), flown),
        );
      return V(
        white() +
          (p.hasList ? art(930, 484, 990, 424, flown, 160, "l") + b(1010, 56, 850, 0, "hv-bd", p.list("", 6)) : art(900, 0, 1020, 908, flown, 230) + page(940)) +
          thanks(820, 140) +
          b(84, 392, 820, 0, "hv-fx", facts()) +
          (x.eta ? b(84, 624, 400, 0, "hv-la", p.lands) + b(76, 678, 780, 0, "hv-hx nu", x.eta, "font-size:210px") : "") +
          foot(total(), flown),
      );
    },
  };
}
