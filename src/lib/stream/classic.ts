/** Designs 1, 2 and 3 (docs/design/stream): Classic, Classic light touch, Boarding pass. */
import { b, ic, JET, jet, kv, kvs, range, svg, val, type Field, type Kit, type Screens } from "./parts";

/* ---------- 1 Classic ---------- */

const landingCard = (p: Kit, x: number, y: number, w = 400, c = "") =>
  p.fpm ? b(x, y, w, 0, `k-ld k-sm ${c}`, `<div class="k-lh"><b>${p.feel}</b><span>${p.join(p.gText, p.bounce)}</span></div><div class="k-ln">${p.fpm}<i>fpm</i></div>`) : "";

export function classic(p: Kit): Screens {
  const { x, o } = p;
  const air = (s: number) => `${jet(s, "color:var(--kr2)")}${x.airline}<span>${x.flight}</span>`;
  // the gate times on a line: the red part is how far the boarding has got
  const AT = [0, 0.3, 0.6, 0.7, 1];
  const gone = x.step < 0 ? 0 : AT[x.step] + ((AT[x.step + 1] ?? 1) - AT[x.step]) * x.stepPart;
  const times = (w: number) =>
    svg(
      w,
      96,
      `${range(51, (i) => `<path d="M${(i * w) / 50} 30v${i % 5 ? -8 : -16}" stroke="#0c1726" stroke-width="2" opacity=".45"/>`)}<path d="M0 32H${w}" stroke="#0c1726" stroke-width="3"/><path d="M0 32H${w * gone}" stroke="var(--kr)" stroke-width="8"/>${x.steps
        .map((s, i) => {
          const at = AT[i] * w,
            a = i === 4 ? "end" : i ? "middle" : "start",
            tx = i === 2 ? at - 14 : i === 3 ? at + 18 : at;
          return `<circle cx="${at}" cy="32" r="9" fill="${i > x.step ? "#fff" : "var(--kr)"}" stroke="#0c1726" stroke-width="3"/><text x="${tx}" y="64" text-anchor="${a}" font-size="22" fill="#3a4654">${s[0]}</text><text x="${tx}" y="92" text-anchor="${a}" font-size="26" font-weight="600" fill="#0c1726">${s[1]}</text>`;
        })
        .join("")}`,
      "display:block;overflow:visible",
    );
  const strip = () =>
    p.low(b(38, 936, p.W - 76, 108, "k-strip", `<div class="k-id"><b>${x.flight}</b><small>${x.airline}</small></div><div class="k-pr"><b>${x.a}</b>${p.prof(560, 76, x.done, { top: 26 })}<b>${x.b}</b></div>${kvs(x.strip)}${x.eta ? `<div class="k-st"><small>${p.lands}</small><b>${x.eta}</b></div>` : ""}`));
  const pops = () => b(1464, 40 + p.under, 418, 0, "k-to", p.shown((q) => `<div><span>${ic(q.icon, 82)}</span><p><small>${q.name}</small><b>${q.text}</b></p></div>`));
  // the airline's own picture, and where it is best cut; any other airline gets one with no name on it
  const still = x.air === "ba" ? "nose.jpg" : x.air && x.air !== "lx" && x.air !== "ay" && x.air !== "rj" && x.air !== "wz" && x.air !== "hv" ? `ph_${x.air}.webp` : "sky.webp";
  const at = { ba: "30%", u2: "100%", lh: "0%", sk: "10%", sv: "98%", lx: "50%", ay: "50%", rj: "50%", wz: "50%", hv: "50%" }[x.air ?? "lx"];
  const arrived: Field[] = [...p.parked, ...(p.early ? ([["Against the plan", p.early]] as Field[]) : []), ...p.wxShort];
  return {
    S: () =>
      p.photo(still, `left:1010px;width:910px;height:1080px;object-fit:cover;object-position:${at} 50%`) +
      b(0, 0, 1010, 1080, "k-field", `<div style="position:absolute;inset:0;opacity:.55">${p.map(1010, 1080, 0, { fs: 1, r: 0.1, rw: 0.1 })}</div>`) +
      b(1010, 0, 12, 1080, "k-red") +
      b(0, 0, 24, 1080, "k-red") +
      b(84, 64, 860, 0, "k-air fit", air(48)) +
      b(78, 190, 900, 0, "k-dest fit", x.to) +
      b(86, 440, 860, 0, "k-sub fit", `from ${x.from}${p.title}`) +
      b(86, 520, 860, 0, "k-row", kv("Gate", x.gate) + kv("Departs", x.dep) + kv("Arrives", x.arr) + kvs(p.wxField)) +
      b(84, 744, 1752, 264, "k-st k-cd", `<div class="k-c1"><small>${x.count[0]}</small><b class="fit ct" style="max-width:${x.steps.length ? 480 : 1600}px">${x.count[1]}</b></div>${x.steps.length ? `<div style="padding-top:34px">${times(1080)}</div>` : ""}`) +
      (x.air && x.air !== "lx" ? p.credit("right:24px;top:7px") : ""),
    P: () =>
      p.map(1920, 1080, x.done, { grid: 1, fs: 34, rw: 7, r: 13, free: [0.02, 0.02, 0.57, 0.66] }) +
      b(0, 0, 24, 1080, "k-red") +
      b(1130, 64, 726, 0, "k-card", `<div class="k-lh"><b>Your view</b><span>${x.clock} in ${x.from}</span></div><div class="win" style="position:relative;width:686px;height:386px">${p.hole("rock.jpg")}</div>`) +
      b(70, 760, 1786, 256, "k-card k-pv", `<div><div class="k-air">${air(40)}</div><div class="k-dest fit" style="font-size:150px;line-height:1;max-width:820px">${x.to}</div></div><div class="k-row">${kvs(x.pre)}</div><div class="k-st">${x.offBlocks ? `<small>${x.offBlocks}</small>` : ""}<b class="fit" style="max-width:330px">${x.status}</b></div>`),
    F: () => p.live("cruise.jpg", p.slim()),
    I: () => p.live("cruise.jpg", strip()),
    O: () => pops(),
    L: () => p.live("touch.jpg", p.slim() + landingCard(p, 1482, o.strip === "top" ? 900 : 828)),
    C: () => p.live("sunset.jpg", b(70, 730, 1780, 0, "k-dest fit", x.big, "font-size:230px") + b(84, 1000, 1500, 0, "k-sub fit", p.join(p.overOr, p.landing || null))),
    B: () =>
      p.map(1920, 1080, x.done, { fs: 32, js: 0.8, free: [0.7, 0, 1, 0.7] }) +
      b(0, 0, 24, 1080, "k-red") +
      p.win(70, 54, 1240, 698, "wing.jpg", "k-win") +
      b(70, 790, 1240, 236, "k-card k-pv", `<div class="k-dest" style="font-size:112px;line-height:1.1">Be right back</div><div class="k-st">${x.eta ? `<small>${p.lands} ${x.eta}</small>` : ""}<b class="fit" style="max-width:330px">${x.status}</b></div>`) +
      (x.brb.length ? b(1350, 790, 506, 236, "k-card", `<div class="k-row k-g2">${kvs(x.brb)}</div>`) : ""),
    E: () => o.window ?
      b(0, 0, 1920, 1080, "k-field") +
      b(0, 0, 24, 1080, "k-red") +
      b(80, 58, 780, 0, "k-air fit", air(44)) +
      b(76, 150, 790, 0, "k-dest", "Thanks<br>for watching", "font-size:128px;line-height:.98") +
      b(80, 440, 760, 0, "k-row k-g2", kvs(x.sum)) +
      landingCard(p, 80, 690, 560) +
      p.gameWindow("k-win") +
      (p.hasList ? b(900, 634, 960, 0, "k-bd", p.list()) : b(900, 634, 960, 244, "", p.flown())) +
      (arrived.length ? b(80, 912, 1780, 130, "k-st k-arr", arrived.map((v) => `<p><small>${v[0]}</small><b>${v[1]}</b></p>`).join("")) : "")
    :
      p.photo("sunset.jpg", "left:70px") +
      b(0, 0, 760, 1080, "k-field") +
      b(760, 0, 12, 1080, "k-red") +
      b(0, 0, 24, 1080, "k-red") +
      b(80, 58, 660, 0, "k-air fit", air(44)) +
      b(76, 150, 640, 0, "k-dest fit", "Thanks<br>for watching", "font-size:128px;line-height:.98") +
      b(80, 440, 620, 0, "k-row k-g2", kvs(x.sum)) +
      (p.hasList ? b(80, 690, 640, 0, "k-bd", p.list()) : b(80, 680, 620, 340, "k-map", p.map(620, 340, 1, { fs: 24 }))) +
      landingCard(p, 1476, 44) +
      (arrived.length ? b(816, 908, 1060, 130, "k-st k-arr", arrived.map((v) => `<p><small>${v[0]}</small><b>${v[1]}</b></p>`).join("")) : ""),
  };
}

/* ---------- 2 Classic, light touch ---------- */

export function light(p: Kit): Screens {
  const { x } = p;
  const pill = (t: string, y = 40 + p.down) => b(44, y, 0, 0, "l-pill", `<i>${jet(34)}</i><b>${x.flight}</b><span>${t}</span>`, "width:auto");
  const way = `${x.from} to ${x.to}`;
  const over = () => b(48, 884, 1600, 0, "l-cap l-over", p.overOr);
  const strip = () =>
    b(44, 962, p.W - 88, 82, "l-strip", `<div class="l-dest"><small>${x.landed ? "Landed in" : "To"}</small><b>${x.to}</b></div><div class="l-path">${p.prof(560, 54, x.done, { top: 20, ticks: 0, j: 17 })}</div>${kvs(x.strip)}${x.eta ? `<div class="l-eta"><small>${p.lands}</small><b>${x.eta}</b></div>` : ""}`);
  const top = p.o.strip === "top";
  const facts = [p.onStand, p.weather].filter(Boolean);
  const sum: Field[] = [...x.sum, ...(x.eta && x.landed ? ([["Landed", x.eta]] as Field[]) : []), ...p.parked];
  return {
    S: () =>
      p.photo("sunset.jpg") +
      pill(p.join(way, x.gate ? `gate ${x.gate}` : null), 40) +
      b(1500, 40, 376, 0, "l-r", kv(`In ${x.from}`, x.clock)) +
      b(110, 150, 1740, 0, "l-huge fit", x.to) +
      b(40, 850, 1840, 190, "l-bar", `<div class="k-st" style="align-self:stretch"><small>${x.count[0]}</small><b>${x.count[1]}</b></div><div class="l-steps">${x.steps.map((s, i) => `<span class="${i === x.step ? "on" : ""}"><i></i><small>${s[0]}</small><b>${s[1]}</b></span>`).join("")}</div>`),
    P: () =>
      p.live(
        "rock.jpg",
        pill(p.join(x.status, x.offBlocks ? x.offBlocks.toLowerCase() : null), 40) +
          b(1130, 40, 746, 0, "l-card", `<div class="l-map">${p.map(732, 500, x.done, { fs: 26, grid: 1 })}</div><div class="l-in"><div class="l-top" style="font-size:58px"><b class="fit" style="max-width:500px">${x.to}</b>${x.arr ? `<span><b>${x.arr}</b></span>` : ""}</div><div class="k-row" style="justify-content:space-between;gap:0">${kvs(x.pre)}</div></div>`),
      ),
    F: () => p.live("cruise.jpg", p.slim()),
    I: () => p.live("cruise.jpg", pill(way, 40) + p.low(over() + strip())),
    O: () => b(44, (p.o.iconic ? 126 : 40) + p.down, 400, 0, "l-to", p.shown((q) => `<div>${ic(q.icon, 68)}<small>${q.name}</small><b>${q.text}</b></div>`)),
    L: () => p.live("touch.jpg", p.slim() + pill(`Landed in ${x.to}`) + landingCard(p, 38, top ? 900 : 828, 390, "l-sm")),
    C: () => p.live("sunset.jpg", b(110, 60, 1740, 0, "l-huge fit", x.big) + b(126, 372, 1700, 0, "l-cap", p.join(p.overOr, p.landing || null))),
    B: () => p.live("wing.jpg", pill("Be right back", 40) + b(60, 150, 1000, 0, "l-huge", "Back<br>soon", "font-size:200px;line-height:.9") + over() + strip()),
    E: () => p.o.window ?
      p.photo("sky.webp") +
      (p.plane ? b(50, 500, 800, 0, "", `<img src="${p.plane}" alt="" style="width:100%;display:block">`) : "") +
      pill(`${way}, complete`, 40) +
      b(44, 130, 820, 0, "l-huge", "Thanks<br>for watching", "font-size:124px;line-height:.95;color:var(--k4);text-shadow:none") +
      b(52, 386, 800, 0, "l-fx", facts.map((t) => `<p class="fit">${t}</p>`).join("")) +
      landingCard(p, 44, 740, 390, "l-sm") +
      p.gameWindow("l-win") +
      (p.hasList ? b(900, 628, 960, 0, "l-card l-bd", p.list()) : b(900, 628, 960, 276, "l-card", p.flown())) +
      (sum.length ? b(44, 930, 1832, 0, "l-card l-sum", kvs(sum)) : "") +
      p.credit("right:24px;top:7px;--dark:1")
    :
      (x.air === "ba"
        ? p.photo("cloud.jpg", "left:-140px;top:-20px;width:2060px;height:1159px")
        : p.photo("sky.webp") + (p.plane ? b(70, 330, 960, 0, "", `<img src="${p.plane}" alt="" style="width:100%;display:block">`) : "")) +
      b(1060, 60, 840, 0, "l-huge", "Thanks<br>for watching", `font-size:${p.hasList ? 120 : 150}px;line-height:.95;color:var(--k4);text-shadow:none`) +
      pill(`${way}, complete`, 40) +
      landingCard(p, 44, 130, 390, "l-sm") +
      b(1070, p.hasList ? 320 : 390, 800, 0, "l-fx", facts.map((t) => `<p class="fit">${t}</p>`).join("")) +
      (p.hasList ? b(1070, 478, 806, 0, "l-card l-bd", p.list()) : "") +
      (sum.length ? b(44, 930, 1832, 0, "l-card l-sum", kvs(sum)) : "") +
      p.credit("right:24px;top:7px;--dark:1"),
  };
}

/* ---------- 3 Boarding pass ---------- */

// the security pattern printed on the ticket
const PATTERN = (() => {
  let g = "";
  for (let k = 0; k < 26; k++) {
    let d = "";
    for (let x = 0; x <= 1700; x += 14) {
      const y = 330 + Math.sin(x / 95 + k * 0.1) * 120 * Math.sin(x / 410) + Math.cos(x / 47 - k * 0.16) * 34 + (k - 13) * 13;
      d += (x ? "L" : "M") + x + " " + y.toFixed(1);
    }
    g += `<path d="${d}"/>`;
  }
  return `<svg class="t-g" viewBox="0 0 1700 660" preserveAspectRatio="xMidYMid slice">${g}</svg>`;
})();

export function pass(p: Kit): Screens {
  const { x } = p;
  const f = (k: string, v: string | null, c = "") => (v ? `<span class="t-f ${c}"><small>${k}</small><b>${v}</b></span>` : "");
  const fs = (l: Field[]) => l.map((v) => f(v[0], val([v[0], v[1] + (v[2] ? ` ${v[2]}` : ""), "", v[3]]))).join("");
  const ticket = (px: number, y: number, w: number, h: number, cut: number, l: string, r: string, st = "", hd = "Boarding pass") =>
    b(px, y, w, h, "t-sh", `<div class="t-t" style="--cut:${cut}px">${PATTERN}<div class="t-hd">${jet(34)}<b>${x.airline}</b><span>${hd}</span></div><div class="t-l" style="width:${cut}px">${l}</div><div class="t-r" style="left:${cut}px">${r}</div><i class="t-pf"></i></div>`, st);
  // the arrival stamp as a hand-dater: one low rectangle that fits inside the strip
  const dater = p.fpm
    ? `<div class="t-dater">${svg(
        372,
        104,
        `<g fill="none" stroke="currentColor"><rect x="4" y="4" width="364" height="96" rx="10" stroke-width="6"/><rect x="13" y="13" width="346" height="78" rx="5" stroke-width="2"/><path d="M118 13v78" stroke-width="2.500"/></g><g fill="currentColor" font-weight="800"><g transform="translate(40 18) rotate(-20 25 25) scale(.5)"><path d="${JET}"/></g><text x="66" y="84" font-size="19" text-anchor="middle" letter-spacing="1">ARRIVED</text><text x="130" y="65" font-size="${p.fpm.length > 4 ? 44 : 49}" letter-spacing="-2">${p.fpm} fpm</text><text x="132" y="86" font-size="19" letter-spacing=".5">${p.join(p.feel.toUpperCase(), p.gText)}</text></g>`,
        "display:block",
      )}</div>`
    : "";
  const one = (landed: boolean) => {
    const cut = (landed && dater ? 1230 : 1520) + p.W - 1920;
    return p.low(b(38, 936, p.W - 76, 112, "t-sh", `<div class="t-t t-one" style="--cut:${cut}px">${PATTERN}<div class="t-cap">${jet(46)}<p><b>${x.flight}</b><small>${x.airline}</small></p></div><div class="t-row" style="width:${cut - 268}px"><b>${x.a}</b>${p.prof(landed ? 270 : 360, 62, x.done, { top: 24, ticks: 0, j: 20 })}<b>${x.b}</b>${fs(x.strip)}</div><div class="t-stb" style="left:${cut}px">${f(p.lands, x.eta, "xl")}${landed ? dater : ""}</div><i class="t-pf"></i></div>`));
  };
  const arc = (s: string, size: number, max: number) => Math.min(size, (size * max) / Math.max(1, s.length));
  const stamp = (px: number, y: number, s: number, st: string) => {
    if (!p.fpm) return "";
    const top = `${x.to.toUpperCase()} ARRIVAL`,
      low = p.join(p.gText, x.runway ? `RUNWAY ${x.runway}` : null);
    return b(
      px,
      y,
      s,
      s,
      "t-stamp",
      svg(
        400,
        400,
        `<defs><path id="sd-arc" d="M200 200m-150 0a150 150 0 1 1 300 0"/><path id="sd-arb" d="M200 200m-168 0a168 168 0 0 0 336 0"/></defs><g fill="none" stroke="currentColor"><circle cx="200" cy="200" r="190" stroke-width="9"/><circle cx="200" cy="200" r="176" stroke-width="3"/><circle cx="200" cy="200" r="126" stroke-width="3"/><path d="M56 158h288M56 250h288" stroke-width="5"/></g><g fill="currentColor" font-weight="800" text-anchor="middle"><text font-size="${arc(top, 36, 17)}" letter-spacing="3"><textPath href="#sd-arc" startOffset="50%">${top}</textPath></text><text font-size="27" letter-spacing="2"><textPath href="#sd-arb" startOffset="50%">${low}</textPath></text><text x="200" y="228" font-size="${p.fpm.length > 4 ? 58 : 68}" letter-spacing="-3">${p.fpm} fpm</text><text x="200" y="291" font-size="30">${p.feel.toUpperCase()}</text></g><g transform="translate(170 78) rotate(12 30 30) scale(.6)" fill="currentColor"><path d="${JET}"/></g>`,
        "width:100%;height:100%",
      ),
      st,
    );
  };
  const main = () => `<div class="t-big fit"><div><small>From</small><b>${x.from}</b></div>${jet(76, "color:#d0202c")}<div><small>To</small><b>${x.to}</b></div></div>`;
  const sum: Field[] = [...x.sum, ...(x.early != null ? ([["Arrived", x.early === 0 ? "on time" : `${Math.abs(x.early)}m ${x.early > 0 ? "early" : "late"}`]] as Field[]) : []), ...p.wxShort];
  return {
    S: () =>
      p.photo("rock.jpg", "filter:blur(7px) brightness(.8);transform:scale(1.03)") +
      ticket(
        130,
        200,
        1660,
        668,
        1200,
        `${main()}<div class="t-fs" style="margin-top:52px">${f("Flight", x.flight)}${x.gate ? f("Gate", x.gate) : f("Aircraft", x.type)}${f("Departs", x.dep)}${f("Arrives", x.arr)}</div>${x.steps.length ? `<div class="t-ga">${x.steps.map((s, i) => f(s[0], s[1], i === x.step ? "on" : "")).join("")}</div>` : ""}`,
        `<div class="t-f xxl"><small>${x.count[0]}</small><b class="fit ct" style="max-width:372px">${x.count[1]}</b></div>${f(`${x.from} time`, x.clock)}${p.code(370, 234)}`,
        "transform:rotate(-2.500deg)",
      ),
    P: () =>
      b(0, 0, 1920, 1080, "t-desk") +
      p.win(1010, 60, 850, 478, "rock.jpg", "t-win", "transform:rotate(1.200deg)") +
      b(60, 60, 880, 478, "t-mapp", p.map(880, 478, x.done, { grid: 1, fs: 27 })) +
      ticket(60, 618, 1800, 408, 1330, `${main()}<div class="t-fs" style="margin-top:28px">${fs(x.pre)}</div>`, `${f("Off blocks", x.dep, "xl")}${f("Status", x.status, "xl")}`),
    F: () => p.live("cruise.jpg", p.slim()),
    I: () => p.live("cruise.jpg", one(false)),
    O: () => b(1470, 30 + p.under, 410, 0, "t-to", p.shown((q) => `<div class="t-sh"><section><i></i>${ic(q.icon, 84)}<p><small>${q.name}</small><b>${q.text}</b></p></section></div>`)),
    L: () => p.live("touch.jpg", one(true)),
    C: () => p.live("sunset.jpg", ticket(60, 820, 1060, 212, 740, `<div class="t-od" style="padding-top:6px;margin:0"><b class="fit" style="font-size:92px;max-width:360px">${x.big}</b><small class="fit" style="font-size:30px;line-height:1.3;max-width:280px">${x.from} to ${x.to}${x.over ? `<br>Over ${x.over}` : ""}</small></div>`, f(p.lands, x.eta, "xl"))),
    B: () =>
      b(0, 0, 1920, 1080, "t-desk") +
      p.win(60, 50, 1160, 653, "wing.jpg", "t-win", "transform:rotate(-.8deg)") +
      b(1280, 60, 580, 633, "t-mapp", p.map(580, 633, x.done, { fs: 25 })) +
      ticket(60, 740, 1800, 290, 1330, `<div class="t-say">Be right back</div>`, `${f(p.lands, x.eta, "xl")}${fs(x.brb.slice(0, 1))}`, "", "Transit card"),
    E: () => p.o.window ?
      b(0, 0, 1920, 1080, "t-desk") +
      (p.hasList ? b(60, 46, 780, 568, "t-sh", `<div class="t-t t-bd" style="--cut:-60px">${PATTERN}${p.list("", 8)}</div>`) : b(60, 60, 766, 540, "t-mapp", p.map(766, 540, 1, { grid: 1, fs: 27 }))) +
      p.gameWindow("t-win", 14) +
      ticket(60, 650, 1800, 390, 1270, `<div class="t-say fit" style="font-size:150px">Thanks for watching</div><div class="t-fs" style="margin-top:22px">${fs(sum)}</div>`, f("On stand", x.stand, "xl"), "", "Used, thank you") +
      stamp(1512, 684, 336, "transform:rotate(-14deg)")
    :
      p.photo("sunset.jpg", "filter:blur(5px);transform:scale(1.02)") +
      (p.hasList ? b(110, 838, 1700, 186, "t-sh", `<div class="t-t t-bd" style="--cut:-60px">${PATTERN}${p.list("rw")}</div>`) : "") +
      ticket(
        110,
        p.hasList ? 96 : 250,
        1700,
        600,
        1210,
        `<div class="t-say fit" style="margin-top:14px">Thanks for watching</div><div class="t-od" style="margin-top:34px"><b>${x.a}</b>${p.prof(840, 110, 1, { top: 30, j: 26 })}<b>${x.b}</b></div><div class="t-fs" style="margin-top:30px">${fs(sum)}</div>`,
        f("On stand", x.stand, "xl"),
        "transform:rotate(-1.500deg)",
        "Used, thank you",
      ) +
      stamp(1345, p.hasList ? 266 : 420, 420, "transform:rotate(-14deg)"),
  };
}
