/**
 * Livery for easyJet: "Luton straw". The airline's home town made straw hats for two hundred years, from plait
 * sewn in a coil that starts at the crown. Here the hat grows as the boarding goes on, the map is laid in rows of
 * plait and the way flown is dyed orange. The airline's lettering isn't copied. (The drawing: scripts/craft-textures.py)
 */
import { b, ic, kv, kvs, val, type Kit, type Screens } from "./parts";

export function easyjet(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-u2">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "ez-pg");
  const slab = (y: number) => b(0, y, 1920, 1080 - y, "ez-sl");
  /** The hat from above, sewn as far as `done`: always the crown and its band, then ring by ring to the brim. */
  const hat = (l: number, y: number, w: number, done = 1) => {
    const ring = (25 / 1100) * w,
      r = Math.min(w / 2, Math.ceil((0.49 + 0.51 * done) * (w / 2 / ring)) * ring + ring * 0.2);
    return b(l, y, w, w, "ez-hat", `${done < 1 ? "<u></u>" : ""}<i style="clip-path:circle(${r.toFixed(1)}px)"></i>`);
  };
  /** A length of plait, dyed as far as `done`. */
  const plait = (w: string, h: number, done: number) => `<span class="ez-pl" style="width:${w};height:${h}px"><i style="width:${(done * 100).toFixed(1)}%"></i></span>`;
  // how far boarding has come: the brim is done by pushback
  const boarded = x.landed ? 1 : x.steps.length ? Math.max(0, Math.min(1, (x.step + x.stepPart) / Math.max(1, x.steps.length - 1))) : 0.5;
  const live = (n: string, h: string) => p.live(n, V(h));
  const facts = () => `${p.fpm ? `<p class="ez-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");
  const strip = () =>
    `<div class="slim ez-slim ${p.o.strip === "top" ? "up" : ""}"><b class="s-id">${x.flight}</b><span class="ez-pr"><b>${x.a}</b>${plait(x.strip.length > 3 ? "380px" : "540px", 34, x.done)}<b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${val(v)}</b></span>`).join("")}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${x.eta}</b></span>` : ""}</div>`;

  return {
    S: () =>
      V(
        page() +
          hat(890, -22, 960, boarded) +
          b(86, 52, 700, 0, "ez-la", x.count[0]) +
          b(74, 104, 760, 0, "", `<b class="ez-no fit ct" style="display:block;font-size:${/\d/.test(x.count[1]) ? 330 : 170}px">${x.count[1]}</b>`) +
          b(80, 520, 760, 0, "ez-pa fit", x.to, "font-size:176px") +
          b(88, 734, 760, 0, "ez-su fit", p.fromAt) +
          slab(912) +
          b(96, 938, 1728, 0, x.steps.length ? "ez-st" : "ez-kv", !x.steps.length ? kvs(p.about) : x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")),
      ),
    P: () => {
      const free: [number, number, number, number] = [0.08, 0.08, 0.94, 0.86];
      return V(
        page() +
          b(780, 0, 1140, 900, "ez-mp", `<div class="ez-gr">${p.map(1140, 900, 0, { fs: 1, r: 0.01, rw: 0.01, free })}</div><i></i><div class="ez-ov">${p.map(1140, 900, x.done, { fs: 38, rw: 9, r: 13, free })}</div>`) +
          b(80, 60, 660, 0, "", `<div class="ez-pa fit" style="font-size:150px">${x.to}</div><div class="ez-su fit" style="margin:6px 0 0 6px">${p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)}</div>`) +
          p.win(84, 372, 636, 358, "rock.jpg") +
          slab(900) +
          b(96, 926, 1728, 0, "ez-kv", kvs(x.pre)),
      );
    },
    F: () => live("cruise.jpg", strip()),
    I: () =>
      live(
        "cruise.jpg",
        b(0, 850, 1920, 230, "ez-pg") +
          b(0, 850, 1920, 52, "", plait("1920px", 52, x.done)) +
          b(60, 926, 700, 0, "ez-pa", x.flight, "font-size:96px") +
          b(560, 926, 1300, 0, "ez-kv ez-ik", `<span class="kv"><small>On the way</small><b>${x.a} to ${x.b}</b></span>${kvs(x.strip)}${kv(p.lands, x.eta)}`),
      ),
    O: () => V(b(1450, 46 + p.down, 430, 0, "ez-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1452, p.down ? 836 : 746, 430, 216, "ez-ld", `<b>${p.fpm}<i>fpm</i></b><u></u><p>${p.join(p.feel, p.gText)}</p>`) : "")),
    C: () => live("sunset.jpg", b(84, 56, 1750, 0, "ez-pa ez-on fit", x.big, "font-size:260px") + b(100, 352, 1700, 0, "ez-su ez-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          hat(-150, 470, 800) +
          b(72, 40, 640, 0, "ez-pa", "Back<br>in a bit", "font-size:158px;line-height:.98") +
          b(80, 366, 600, 0, "ez-su fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}`) +
          p.win(724, 60, 1136, 639, "wing.jpg") +
          b(724, 730, 1136, 0, "ez-ca", `Luton made straw hats long before it flew people off to wear them.${p.landing ? ` ${p.cap(p.landing)}.` : ""}`) +
          b(724, 916, 1136, 0, "ez-kv ez-dk", kvs(x.brb)),
      ),
    E: () => {
      if (p.o.window)
        return V(
          page() +
            hat(80, 560, 760) +
            b(56, 44, 800, 0, "ez-pa fit", "Thanks<br>for watching", "font-size:128px;line-height:1") +
            b(62, 316, 790, 0, "ez-fx", facts()) +
            b(884, 600, 1036, 344, "ez-pg") +
            slab(944) +
            p.gameWindow() +
            (p.hasList ? b(900, 630, 960, 0, "ez-bd", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            b(96, 960, 1728, 0, "ez-kv", total()),
        );
      return V(
        page() +
          (p.hasList ? hat(20, 540, 900) : hat(960, 90, 1000)) +
          b(76, 44, p.hasList ? 900 : 900, 0, "ez-pa fit", "Thanks<br>for watching", `font-size:${p.hasList ? 146 : 160}px;line-height:1`) +
          b(84, p.hasList ? 352 : 392, 860, 0, "ez-fx", facts()) +
          (p.hasList ? b(1000, 70, 840, 0, "ez-bd", p.list("", 7)) : "") +
          slab(900) +
          b(96, 938, 1728, 0, "ez-kv", total()),
      );
    },
  };
}
