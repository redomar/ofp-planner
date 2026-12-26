/**
 * Livery for Wizz Air: "Roofs of Budapest". The city's great roofs wear glazed tiles fired by Zsolnay in Pécs. Here such
 * a roof is laid in the aircraft's pink, violet and blue, always whole; the sun crosses it as boarding and the flight go
 * on. The group's airlines differ by one figure and one glaze: W6 (Hungary) a green diamond, W4 (Malta) an eight-pointed
 * star in honey, W9 (UK) a pale blue zigzag. No logo or lettering of the airline's is copied. (Tiles: scripts/craft-textures.py)
 */
import { b, duskPath, EUROPE, ic, kv, kvs, range, val, type Kit, type Screens } from "./parts";

export function wizz(p: Kit): Screens {
  const { x } = p;
  const k = /^W([49])\b/.exec(x.flight)?.[1] ?? "6";
  const V = (h: string) => `<div class="v-air a-wz w${k}">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "wz-pg");
  const live = (n: string, h: string) => p.live(n, V(h));
  const boarded = !x.steps.length || x.landed ? 1 : Math.max(0, Math.min(1, (x.step + x.stepPart) / Math.max(1, x.steps.length - 1)));
  const flown = x.landed ? 1 : x.done;

  /** The roof, with the sun `at` of the way across it. It never leaves: at either end it is still on the tiles. */
  const roof = (l: number, t: number, w: number, h: number, at: number) => b(l, t, w, h, "wz-rf", `<i style="--at:${(10 + at * 74).toFixed(1)}%"></i>`);
  /** The way flown: a course of small tiles, in the sun as far as `done`. */
  const way = (w: number, h: number, done: number) => `<span class="wz-wy${done > 0 && done < 1 ? "" : " all"}" style="width:${w}px;height:${h}px"><i style="width:${(done * 100).toFixed(2)}%"></i></span>`;
  const steps = () => `<div class="wz-st">${x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")}</div>`;
  const foot = (h: string, done: number) => b(0, 912, 1920, 168, "wz-ft") + b(0, 906, 1920, 0, "", way(1920, 30, done)) + b(84, 960, 1752, 0, "wz-kv", h);
  const total = () => kvs(x.sum.length ? x.sum : p.about) + (x.landed ? kv("Landed", x.eta) : "");
  const facts = () => `${p.fpm ? `<p class="wz-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const strip = () =>
    `<div class="slim wz-slim ${p.slimIs}"><b class="s-id">${x.flight}</b><span class="s-pr"><b>${x.a}</b>${way(p.len(x.strip.length > 3 ? 340 : 480), 30, x.done)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${val(v)}</b></span>`).join("")}${p.rad()}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;
  /** The land on the map is roofed too. It shines where it is day now, and darkens in steps through the dusk to the night. */
  const tiles = `<svg width="0" height="0" style="position:absolute"><defs><pattern id="wz-pt" width="216" height="177.6" patternUnits="userSpaceOnUse"><image href="/stream/roof-w${k}.webp" width="216" height="177.6" preserveAspectRatio="none" style="filter:brightness(1.4)"/><image href="/stream/shine.webp" width="216" height="177.6" preserveAspectRatio="none" style="mix-blend-mode:screen"/></pattern></defs></svg>`;
  const night = x.utc ? `<g class="wz-nt">${range(18, (i) => `<path d="${duskPath(x.utc!, 2 - i, p.o.proj ?? EUROPE)}" fill-rule="evenodd"/>`)}</g>` : "";
  /** At full night the tiles light up again, each as much as the ground behind it is lit (lights.ts). */
  const l = p.o.lights,
    m = p.o.proj ?? EUROPE;
  const lit = l
    ? `<pattern id="wz-lt" width="216" height="177.6" patternUnits="userSpaceOnUse"><image href="/stream/roof-w${k}.webp" width="216" height="177.6" preserveAspectRatio="none" style="filter:brightness(1.9) saturate(.9)"/><image href="/stream/shine.webp" width="216" height="177.6" preserveAspectRatio="none" style="mix-blend-mode:screen"/><rect width="216" height="177.6" fill="#ffc96b" fill-opacity=".3"/></pattern><mask id="wz-mk" maskUnits="userSpaceOnUse" x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" style="mask-type:alpha"><image href="${l.url}" x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" preserveAspectRatio="none"/></mask><g mask="url(#wz-mk)" class="wz-lit"><use href="#sd-geo" width="${m.w}" height="${m.h}"/></g>`
    : "";
  const thanks = (w: number, s: number) => b(80, 60, w, 0, "wz-hx fit", "Thanks<br>for watching", `font-size:${s}px`);

  return {
    S: () =>
      V(
        page() +
          roof(880, 0, 1040, 912, boarded) +
          b(84, 72, 760, 0, "wz-la fit", x.count[0]) +
          b(78, /\d/.test(x.count[1]) ? 126 : 160, 770, 0, "wz-hx nu", `<b class="fit">${x.count[1]}</b>`, `font-size:${/\d/.test(x.count[1]) ? 270 : 130}px`) +
          b(80, 520, 770, 0, "wz-hx fit", x.to, "font-size:176px") +
          b(84, 724, 760, 0, "wz-su fit", p.fromAt) +
          b(84, 784, 760, 0, "wz-su dim fit", p.join(x.flight, x.type)) +
          b(0, 912, 1920, 168, "wz-ft") +
          b(0, 906, 1920, 0, "", way(1920, 30, boarded)) +
          b(84, 962, 1752, 0, x.steps.length ? "" : "wz-kv", x.steps.length ? steps() : kvs(p.about)),
      ),
    P: () =>
      V(
        page() +
          tiles +
          b(900, 0, 1020, 1080, "wz-mp", p.map(1020, 1080, x.done, { fs: 40, rw: 9, r: 13, free: [0.1, 0.1, 0.9, 0.9], over: night + lit })) +
          b(80, 64, 770, 0, "wz-hx fit", x.to, "font-size:150px") +
          b(84, 244, 760, 0, "wz-su fit", p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)) +
          p.win(84, 330, 744, 418, "rock.jpg", "wz-win") +
          b(84, 806, 744, 0, "wz-kv two", kvs(x.pre)),
      ),
    F: () => live("cruise.jpg", strip()),
    I: () =>
      live(
        "cruise.jpg",
        p.low(
          b(0, 930, p.W, 150, "wz-ft") +
            b(0, 900, p.W, 0, "", way(p.W, 44, x.done)) +
            b(0, 944, 330, 136, "wz-id", `<b class="fit">${x.flight}</b><small>${x.a} ${x.b}</small>`) +
            b(400, 966, p.W - 472, 0, "wz-kv", kvs(x.strip) + kv(p.lands, x.eta)) +
            b(0, 842, 900, 58, "wz-tab", `<span>${p.overOr}</span>`),
        ),
      ),
    O: () => V(b(1440, 46 + p.under, 430, 0, "wz-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1390, p.down ? 806 : 706, 480, 254, "wz-ld", `${way(480, 44, 1)}<b>${p.fpm}<i>fpm</i></b><p class="fit">${p.join(p.feel, p.gText)}</p>`) : "")),
    C: () => live("sunset.jpg", b(76, 66, 1760, 0, "wz-hx wz-on fit", x.big, "font-size:290px") + b(88, 380, 1700, 0, "wz-su wz-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          roof(0, 390, 640, 690, flown) +
          b(80, 76, 560, 0, "wz-hx", "Be right<br>back", "font-size:140px") +
          p.win(724, 60, 1136, 639, "wing.jpg", "wz-win") +
          b(724, 742, 1136, 0, "wz-hd fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `, ${p.landing}` : ""}`) +
          b(724, 818, 1136, 0, "", way(1136, 30, flown)) +
          b(724, 874, 1136, 0, "wz-kv", kvs(x.brb)) +
          b(724, 1002, 1136, 0, "wz-ca fit", "The great roofs of Budapest wear glazed tiles, fired by Zsolnay in Pécs."),
      ),
    E: () => {
      if (p.o.window)
        return V(
          page() +
            roof(0, 560, 840, 352, flown) +
            thanks(780, 118) +
            b(84, 330, 770, 0, "wz-fx", facts()) +
            p.gameWindow("wz-win") +
            (p.hasList ? b(900, 620, 960, 0, "wz-bd sm", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            foot(total(), flown),
        );
      return V(
        page() +
          (p.hasList ? roof(960, 500, 960, 412, flown) + b(1010, 62, 850, 0, "wz-bd", p.list("", 6)) : roof(960, 0, 960, 912, flown)) +
          thanks(840, 146) +
          b(84, 400, 840, 0, "wz-fx", facts()) +
          (x.eta ? b(84, 628, 400, 0, "wz-la", p.lands) + b(78, 684, 780, 0, "wz-hx nu", x.eta, "font-size:220px") : "") +
          foot(total(), flown),
      );
    },
  };
}
