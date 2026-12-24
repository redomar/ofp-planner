/**
 * Livery for SAS: "Timetable". After the airline's own timetable poster of the late 1990s: the times are the
 * picture, stacked edge to edge on cream, with small print beside them. The stripes of the 1983 aircraft close
 * the Ending. The airline's lettering isn't copied.
 */
import { b, ic, kv, kvs, svg, type Field, type Kit, type Screens } from "./parts";

export function sas(p: Kit): Screens {
  const { x } = p;
  const V = (h: string) => `<div class="v-air a-sk">${h}</div>`;
  const page = () => b(0, 0, 1920, 1080, "ss-pg");
  // the poster's colons are square
  const tt = (s: string) => s.replace(/(\d):(?=\d)/g, '$1<i class="co"></i>');
  /** One line of the timetable: the figures, in one of the three inks, and the small print beside them. */
  const row = (y: number, h: number, w: number, ink: 1 | 2 | 3, big: string, small: string, st = "", sw = 1830 - w) =>
    b(0, y, w, h, `ss-row i${ink}`, `<b class="fit${ink === 1 ? " ct" : ""}${/\d/.test(big) ? "" : " w"}">${tt(big)}</b>`, `font-size:${(h * 1.27).toFixed(0)}px;${st}`) + (small ? b(w + 34, y + 2, sw, 0, sw > 500 ? "ss-no" : "ss-no sm", small) : "");
  const say = (t: string, ...l: (string | null)[]) => `<b class="fit">${t}</b>${l.filter(Boolean).map((s) => `<span class="fit">${s}</span>`).join("")}`;
  const live = (n: string, h: string) => p.live(n, V(h));
  const digits = x.flight.replace(/^\S+\s+/, "");
  const foot = (h: string, y = 980) => b(56, y, 1808, 0, y === 980 ? "ss-ft one" : "ss-ft", h);
  const plane = (l: number, y: number, w: number) => (p.plane ? b(l, y, w, 0, "", `<img src="${p.plane}" alt="" style="width:100%;display:block">`) : "");
  const facts = () => `${p.fpm ? `<p class="ss-vd"><b>${p.feel} landing</b><span>${p.join(`${p.fpm} fpm`, p.gText)}</span></p>` : ""}${[p.onStand, p.weather].filter(Boolean).map((t) => `<p class="fit">${t}</p>`).join("")}`;
  const total = () => kvs(x.sum) + (x.landed ? kv("Landed", x.eta) : "");
  /** The 1983 aircraft's stripes, tail to nose: blue, yellow, red, navy, red, red. */
  const stripes = (l: number, y: number, h: number, k: number) => {
    const S: [string, number][] = [["#085da9", 74], ["#ffcf1d", 40], ["#e40f23", 40], ["#14285f", 14], ["#e40f23", 30], ["#e40f23", 18]];
    let at = 0;
    const lean = h * 0.84;
    const s = S.map(([c, w]) => {
      const d = `<path d="M${at * k} ${h}h${w * k}l${lean} ${-h}h${-w * k}z" fill="${c}"/>`;
      at += w + 9;
      return d;
    }).join("");
    return svg(Math.ceil(at * k + lean), h, s, `position:absolute;left:${l}px;top:${y}px`);
  };
  const strip = () =>
    `<div class="slim ss-slim ${p.o.strip === "top" ? "up" : ""}"><b class="s-id">${x.flight}</b><span class="s-pr"><b>${x.a}</b><i class="s-ln"><u style="width:${(x.done * 100).toFixed(1)}%"></u><em style="left:${(x.done * 100).toFixed(1)}%"></em></i><b>${x.b}</b></span>${x.over && x.done < 0.95 ? `<span class="s-ov">Over ${x.over}</span>` : ""}${x.strip.map((v) => `<span class="s-v"><small>${v[0]}</small><b>${tt(v[1])}${v[2] ? `<i>${v[2]}</i>` : ""}</b></span>`).join("")}${x.eta ? `<span class="s-v s-end"><small>${p.lands}</small><b>${tt(x.eta)}</b></span>` : ""}</div>`;
  const three: Field[] = [...x.strip.slice(0, 2).map((v): Field => (/^FL\d/.test(v[1]) ? ["Flight level", v[1].slice(2)] : v)), ...(x.eta ? [[p.lands, x.eta] as Field] : x.strip.slice(2, 3))];

  return {
    S: () =>
      V(
        page() +
          row(48, 290, 1030, 1, x.count[1], say(x.count[0])) +
          row(358, 290, 1030, 2, x.dep ?? x.a, say(x.from, `${x.dep ? "Departs" : "From"} ${x.a}`, x.flight)) +
          row(668, 290, 1030, 3, x.arr ?? x.b, say(x.to, `${x.arr ? "Arrives" : "To"} ${x.b}`, x.type)) +
          foot(!x.steps.length ? kvs(p.about) : x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><b>${s[1]}</b><small>${s[0]}</small></span>`).join("")),
      ),
    P: () =>
      V(
        page() +
          b(1060, 0, 860, 1080, "ss-mp") +
          // under the sim's window, never behind it: a city in the north sits at the top of the map
          b(1060, 516, 860, 564, "", p.map(860, 564, x.done, { fs: 34, rw: 9, r: 11, free: [0.06, 0.1, 0.94, 0.9] })) +
          row(48, 226, 720, 1, digits, say("Flight", x.flight), "", 270) +
          row(292, 226, 720, 2, x.dep ?? x.a, say(x.a, x.dep ? "Departs" : "From"), "", 270) +
          row(536, 226, 720, 3, x.arr ?? x.b, say(x.b, x.arr ? "Arrives" : "To"), "", 270) +
          b(56, 800, 940, 0, "ss-hd fit", `${x.from} to ${x.to}`) +
          b(56, 872, 940, 0, "ss-su fit", p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null)) +
          p.win(1120, 60, 740, 416, "rock.jpg", "ss-win") +
          b(56, 976, 940, 0, "ss-kv", kvs(x.pre)),
      ),
    F: () => live("cruise.jpg", strip()),
    // three figures along the bottom
    I: () =>
      live(
        "cruise.jpg",
        b(0, 820, 1920, 260, "ss-pg") +
          three.map((v, i) => b(52 + i * 620, 842, 600, 0, `ss-ic i${i + 1}`, `<small>${v[0]}${v[2] ? `, ${v[2]}` : ""}</small><b class="fit">${tt(v[1])}</b>`)).join("") +
          b(52, 758, 700, 62, "ss-tab", `<b>${x.flight}</b><span class="fit">${p.overOr}</span>`),
      ),
    O: () => V(b(1450, 46 + p.down, 430, 0, "ss-to", p.shown((q) => `<div><span>${ic(q.icon, 72)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`))),
    L: () => live("touch.jpg", strip() + (p.fpm ? b(1392, p.down ? 816 : 716, 490, 244, "ss-ld", `<small>${p.join(p.feel, p.gText)}<em>fpm</em></small><b class="fit">${p.fpm}</b>`) : "")),
    C: () => live("sunset.jpg", b(60, 40, 1800, 0, "ss-big fit", tt(x.big), "font-size:330px") + b(78, 356, 1700, 0, "ss-su ss-on", p.join(p.overOr, p.landing || null))),
    B: () =>
      V(
        page() +
          b(56, 44, 620, 0, "ss-hx", "Be<br>right<br>back") +
          p.win(724, 60, 1136, 639, "wing.jpg", "ss-win") +
          b(60, 640, 280, 380, "ss-sa", `<b>Add<br>water.</b><small>2 dl</small>`) +
          b(366, 640, 280, 380, "ss-sa li", `<b>Add<br>coffee.</b><small>1 cup</small>`) +
          b(724, 740, 1136, 0, "ss-hd fit", `${x.status}${x.landed ? "" : `${/ing$/.test(x.status) ? "" : ","} to ${x.to}`}${p.landing ? `, ${p.landing}` : ""}`) +
          b(724, 880, 1136, 0, "ss-kv", kvs(x.brb)),
      ),
    E: () => {
      if (p.o.window)
        return V(
          page() +
            b(56, 40, 800, 0, "ss-hx fit", "Thanks<br>for watching", "font-size:124px") +
            b(60, 310, 790, 0, "ss-fx", facts()) +
            stripes(250, 590, 330, 0.8) +
            plane(36, 560, 810) +
            p.gameWindow("ss-win") +
            (p.hasList ? b(900, 630, 960, 0, "ss-bd", p.list()) : b(900, 626, 960, 250, "", p.flown())) +
            foot(total(), 960) +
            p.credit("left:24px;top:12px;--dark:1"),
        );
      return V(
        page() +
          b(56, 40, p.hasList ? 900 : 1800, 0, "ss-hx fit", p.hasList ? "Thanks<br>for watching" : "Thanks for watching", `font-size:${p.hasList ? 148 : 190}px`) +
          b(62, p.hasList ? 356 : 270, 860, 0, "ss-fx", facts()) +
          (p.hasList ? b(1030, 62, 830, 0, "ss-bd", p.list("", 6)) : "") +
          stripes(p.hasList ? 850 : 900, p.hasList ? 540 : 340, p.hasList ? 400 : 600, p.hasList ? 1 : 1.3) +
          (p.hasList ? plane(880, 560, 1010) : plane(760, 380, 1130)) +
          (x.eta ? row(660, 250, p.hasList ? 800 : 860, 1, x.eta, "") : "") +
          foot(kvs(x.sum) + (x.landed ? kv("Landed", x.runway ? `Runway ${x.runway}` : null) : ""), 960) +
          p.credit("right:24px;top:14px;--dark:1"),
      );
    },
  };
}
