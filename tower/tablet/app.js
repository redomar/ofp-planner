/**
 * The tablet's page, served by OFP Tower (tablet_server.py). It changes the same stream settings as
 * the gate screen on the PC: one query string, relayed through OFP Tower. Only the part a control
 * sets is changed; everything else in the string goes back as it came, known here or not.
 * Names and short forms are the site's (src/lib/stream/designs.ts, src/lib/board/hudPrefs.ts,
 * gate.ts); `VERIFY_ONLY=tablet node scripts/verify.mjs` checks that they still agree.
 */
"use strict";
const KEY = "towerToken";
const $ = (id) => document.getElementById(id);

const DESIGNS = [["livery", "Livery"], ["pass", "Boarding pass"], ["poster", "Jet-age poster"], ["chart", "Approach chart"], ["light", "Classic, light touch"], ["classic", "Classic"], ["swiss", "Swiss"]];
const SCENES = { start: "Start", preview: "Flight Preview", share: "Screen Share", flying: "Flying", cinematic: "Cinematic", brb: "BRB", ending: "Ending" };
const STAGES = [["", "Follow the aircraft"], ["ready", "At the gate"], ["taxi", "Taxi"], ["climb", "Climb"], ["cruise", "Cruise"], ["approaching", "Approaching"], ["arrived", "Arrived"]];
const SHOW = [["conn", "Departures card"], ["conn.arr", "Arrivals card"], ["conn.flip", "Both, flipping"], ["fidsw", "Board with window"], ["fids", "Departures board"]];
const HUD_OFF = ["flap", "map", "still"];
const HUD = [
  ["Top bar", [["next", "NEXT", "The next fix on the route."], ["dis", "DIS", "How far it is."], ["eta", "ETA", "When you land."], ["td", "T/D", "Distance and time to the top of descent."], ["xpdr", "Transponder", "The squawk and its mode."], ["txrx", "TX / RX", "Lit while you transmit and while you hear someone."], ["coms", "COM1 / COM2", "The two radio frequencies."], ["stations", "Station names", "Who is on each frequency."]]],
  ["Ticker", [["flight", "Flight", "The callsign, the route and the distance to go."], ["wind", "Wind", "The wind where you are."], ["fuel", "Fuel", "Fuel on board."], ["endurance", "Endurance", "How long the fuel lasts at this flow."], ["vsplan", "Against the plan", "Over or under the SimBrief plan here."], ["wx", "Destination weather", "The weather where you land."], ["log", "What's happened", "Off blocks, airborne, top of climb, and on."], ["clock", "Clock", "UTC, on the right."]]],
  ["Moment signs", [["moments", "All moment signs", "The yellow signs under the bar, at each step of the flight."], ["m_airborne", "Airborne"], ["m_cruise", "Cruise"], ["m_tdwarn", "Descend in …"], ["m_descent", "Descent"], ["m_approach", "Approach"], ["m_goaround", "Go-around"], ["m_touchdown", "Touchdown"], ["m_onblocks", "On blocks"]]],
  ["Lights, pop-ups and extras", [["lamps", "Lights and signs", "The outside lights and cabin signs that are on."], ["toasts", "Cockpit pop-ups", "A short note when flaps, gear, autopilot and so on change."], ["flap", "Split-flap strip", "The bar's facts as split-flap tiles under it."], ["map", "Map in the HUD", "The route and where you are."], ["still", "Nothing moves", "The ticker stands still."]]],
];

/* ---------- the settings, one query string ---------- */

let q = null; // the last settings, as received or sent
let ready = false; // paired and connected
const get = (k) => (q ? new URLSearchParams(q).get(k) : null);
/** Sets parts of the settings (null = leave out) and sends the whole string on. */
function change(parts) {
  if (!ready || q === null) return;
  const p = new URLSearchParams(q);
  for (const [k, v] of Object.entries(parts)) v == null || v === "" ? p.delete(k) : p.set(k, v);
  q = p.toString();
  send({ kind: "settings", q });
  sync();
}

const design = () => (get("sd") || "livery").split(".");
/** Replaces one group of the design's options, e.g. top/icon; other options stay. */
function setDesign(group, value) {
  const [d, ...opts] = design();
  const next = group === "design" ? [value, ...opts] : [d, ...opts.filter((o) => !group.includes(o)), value].filter(Boolean);
  const sd = next.join(".");
  change({ dv: "1", sd: sd === "livery" ? null : sd });
}
const opt = (group) => design().slice(1).find((o) => group.includes(o)) || "";

const hud = () => (get("hud") || "").split(",").filter(Boolean);
const hudOn = (k) => (hud().includes("+" + k) ? true : hud().includes("-" + k) ? false : !HUD_OFF.includes(k));
function setHud(k, on) {
  const rest = hud().filter((t) => t !== "+" + k && t !== "-" + k);
  if (on === HUD_OFF.includes(k)) rest.push((on ? "+" : "-") + k);
  change({ hv: "1", hud: rest.join(",") });
}
const hudOf = (k, def) => (hud().find((t) => t.startsWith(k + "=")) || `=${def}`).split("=")[1];
const setHudOf = (k, v, def) => change({ hv: "1", hud: [...hud().filter((t) => !t.startsWith(k + "=")), ...(v === def ? [] : [`${k}=${v}`])].join(",") });

/** What was put on the stream by hand and is still there: [look, until (ms) or null]. */
function shown() {
  const [look, until] = (get("show") || "").split("!");
  const ms = Number(until) * 1000 || null;
  return look && (!ms || ms > Date.now()) ? [look.replace(/\.(dot|flap|air)$/, ""), ms] : [null, null];
}

/* ---------- the controls: made once, then kept in step by sync() ---------- */

const syncs = [];
const sync = () => syncs.forEach((f) => f());
function el(tag, props = {}, ...kids) {
  const { aria, ...rest } = props;
  const e = Object.assign(document.createElement(tag), rest);
  for (const [k, v] of Object.entries(aria || {})) e.setAttribute(k, v);
  e.append(...kids.filter((k) => k != null));
  return e;
}
const card = (title, note, ...kids) => el("div", { className: "card" }, el("h2", {}, title), note ? el("p", { className: "note" }, note) : null, ...kids);

/** Left, right, up, down, Home and End within a group; `pick` presses the one moved to. */
function arrows(box, pick) {
  box.addEventListener("keydown", (e) => {
    const all = [...box.querySelectorAll("button")];
    const i = all.indexOf(document.activeElement);
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined || i < 0) return;
    e.preventDefault();
    const b = all[(to + all.length) % all.length];
    b.focus();
    pick(b);
  });
}
/** One of several: options [value, name]; `face` draws a button's inside. */
function choice(label, options, value, set, { className = "seg", face = (_, name) => name } = {}) {
  const box = el("div", { className, aria: { role: "radiogroup", "aria-label": label } });
  const all = options.map(([v, name]) => [v, el("button", { type: "button", onclick: () => set(v), aria: { role: "radio" } }, face(v, name))]);
  box.append(...all.map(([, b]) => b));
  arrows(box, (b) => b.click());
  syncs.push(() => {
    const now = value();
    const any = all.some(([v]) => v === now);
    all.forEach(([v, b], i) => {
      b.setAttribute("aria-checked", v === now);
      b.tabIndex = v === now || (!any && i === 0) ? 0 : -1;
    });
  });
  return box;
}
function toggle(name, note, value, set, off) {
  const box = el("input", { type: "checkbox", onchange: () => set(box.checked), aria: { role: "switch" } });
  syncs.push(() => {
    box.checked = value();
    box.disabled = !!off && off();
  });
  return el("label", { className: "sw" }, el("span", {}, name, note ? el("small", {}, note) : null), box);
}

function build() {
  $("p-design").append(
    card(
      "Stream design",
      "One design for every scene. The airline's own shapes in Livery are for British Airways, easyJet, Finnair, Lufthansa, Royal Jordanian, SAS and Saudia; other airlines show Classic there.",
      choice("Stream design", DESIGNS, () => design()[0], (v) => setDesign("design", v), {
        className: "designs",
        face: (v, name) => {
          const f = document.createDocumentFragment();
          f.append(el("img", { src: `img/${v}.webp`, alt: "", width: 480, height: 270 }), el("span", {}, name));
          return f;
        },
      }),
    ),
    el(
      "div",
      { className: "opts" },
      card("Flying", null, choice("Flying", [["", "Strip, bottom"], ["top", "Strip, top"], ["icon", "Iconic"]], () => opt(["top", "icon"]), (v) => setDesign(["top", "icon"], v)), choice("Flying, size", [["", "Smaller"], ["big", "Full size"]], () => opt(["big"]), (v) => setDesign(["big"], v)), toggle("Show each step of the flight", "Taken off, top of descent, on approach and the rest, as they happen.", () => !opt(["nosign"]), (on) => setDesign(["nosign"], on ? "" : "nosign"))),
      card("Radio", "The frequency you talk on, who is there, and TX or RX lit. Top right goes to the bottom when the strip is at the top.", choice("Radio", [["", "In the strip"], ["rown", "Its own line"], ["rtr", "Top right"], ["norad", "Off"]], () => opt(["rown", "rtr", "norad"]), (v) => setDesign(["rown", "rtr", "norad"], v))),
      card("Cinematic", null, choice("Cinematic", [["", "Plain"], ["tapes", "Cockpit view"]], () => opt(["tapes"]), (v) => setDesign(["tapes"], v))),
      card("Ending", null, choice("Ending", [["", "Both, in turn"], ["conn", "Connections"], ["arr", "Arrivals"], ["nolist", "No list"]], () => opt(["conn", "arr", "nolist"]), (v) => setDesign(["conn", "arr", "nolist"], v)), toggle("Show the game in a window on the Ending", "A quarter of the screen. The PC's gate screen says where the game goes in OBS.", () => !!opt(["win"]), (on) => setDesign(["win"], on ? "win" : ""))),
      card("Photos", null, toggle("Show photo credits", "The photos' licences ask for the credit. If you hide it, credit them in your stream's description.", () => !opt(["nocr"]), (on) => setDesign(["nocr"], on ? "" : "nocr"))),
    ),
  );

  const delay = el("output", { className: "big" });
  const late = () => Number(get("late")) || 0;
  const step = (n) => el("button", { type: "button", className: "btn", onclick: () => change({ late: String(Math.max(0, Math.min(600, late() + n)) || "") }) }, `${n > 0 ? "+" : "−"}${Math.abs(n)} min`);
  const less = step(-5);
  syncs.push(() => {
    delay.textContent = late() ? `${late()} min late` : "On time";
    less.disabled = !late();
  });

  let mins = "5";
  const left = el("p", { className: "note" });
  const show = (look) => change({ show: look ? `${look}!${mins ? Math.round(Date.now() / 1000) + mins * 60 : 0}` : null });
  const looks = SHOW.map(([k, name]) => [k, el("button", { type: "button", className: "btn", onclick: () => show(shown()[0] === k ? null : k) }, name)]);
  const hide = el("button", { type: "button", className: "btn", onclick: () => show(null) }, "Hide");
  const showSync = () => {
    const [look, until] = shown();
    // settings from a page before 1.15 leave this out; adding it would empty others
    const old = get("sv") !== "2";
    looks.forEach(([k, b]) => {
      b.setAttribute("aria-pressed", k === look);
      b.disabled = old;
    });
    hide.disabled = !look;
    const s = until && Math.max(0, Math.round((until - Date.now()) / 1000));
    left.textContent = old ? "Change anything once on the gate screen on the PC to use this." : !look ? "Nothing shown by hand." : until ? `On the stream for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} more.` : "On the stream until you hide it.";
  };
  syncs.push(showSync);
  setInterval(showSync, 1000);

  const open = el("ul");
  syncs.push(() => {
    const names = [...screens.values()].map((s) => s.name).sort();
    open.replaceChildren(...(names.length ? names.map((n) => el("li", {}, n)) : [el("li", { className: "note" }, "None has answered yet. A source shows up within 30 seconds of loading.")]));
  });

  $("p-live").append(
    el(
      "div",
      { className: "two" },
      card("Delay", "Moves the boarding times and the departure on every screen.", el("div", { className: "row" }, less, delay, step(5), step(15))),
      card("Open in OBS", "The pages that follow this tablet now.", open),
      card(
        "Show on stream",
        "Departures or arrivals, at your moment. Only on the older sources, not the new scene designs.",
        choice("For how long", [["2", "2 min"], ["5", "5 min"], ["10", "10 min"], ["", "Until hidden"]], () => mins, (v) => {
          mins = v;
          sync();
        }),
        el("div", { className: "row" }, ...looks.map(([, b]) => b), hide),
        left,
      ),
      card(
        "Hold a stage",
        "When the aircraft's stage is wrong. Only on the older sources, not the new scene designs.",
        choice("Stage", STAGES, () => (get("hold") === "flying" ? "cruise" : get("hold") || ""), (v) => change({ hold: v }), { className: "seg wide" }),
      ),
    ),
  );

  $("p-hud").append(
    el("p", { className: "note" }, "What the HUD and its own sources show. The new scene designs don't use these."),
    el(
      "div",
      { className: "two" },
      ...HUD.map(([name, items]) =>
        card(name, null, ...items.map(([k, n, note]) => toggle(n, note, () => hudOn(k), (on) => setHud(k, on), k.startsWith("m_") ? () => !hudOn("moments") : null))),
      ),
      card("Map corner", "Never bottom left: that's where the webcam goes.", choice("Map corner", [["tl", "Top left"], ["tr", "Top right"], ["br", "Bottom right"]], () => hudOf("map", "tl"), (v) => setHudOf("map", v, "tl"))),
      card("Cinematic gradient", "How dark the bottom of the older Cinematic source gets behind its type.", choice("Cinematic gradient", [["0", "None"], ["20", "20 %"], ["40", "40 %"], ["60", "60 %"], ["80", "80 %"]], () => hudOf("d", "40"), (v) => setHudOf("d", v, "40"))),
    ),
  );

  const tabs = [...$("tabs").children];
  const tab = (b) => {
    for (const t of tabs) {
      t.setAttribute("aria-selected", t === b);
      t.tabIndex = t === b ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = t !== b;
    }
    scrollTo(0, 0);
  };
  tabs.forEach((t) => (t.onclick = () => tab(t)));
  arrows($("tabs"), tab);
}

/* ---------- the connection ---------- */

const screens = new Map(); // the OBS pages that answered: id -> {name, seen}
let ws = null;
let timer = 0;
let wait = 1000;
const store = {
  get token() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set token(v) { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* private window: paired until it closes */ } },
};
let token = store.token;

const send = (msg) => ws && ws.readyState === 1 && ws.send(JSON.stringify({ type: "relay", channel: "stream", msg }));
function view(state, text) {
  $("state").textContent = text;
  $("state").classList.toggle("on", state === "on");
  $("pair").hidden = state !== "pair";
  const have = state !== "pair" && q !== null;
  $("tabs").hidden = $("controls").hidden = !have;
  $("controls").disabled = state !== "on";
  $("wait").hidden = state !== "on" || have;
  $("wait").textContent = "Connected. Waiting for the stream settings: change anything once on the gate screen on the PC, and they appear here.";
}

const WHY = { "wrong code": "That code is wrong. Check the six numbers on the PC.", "no code": "That code has run out. Press Pair a tablet on the PC again.", "not paired": "This tablet isn't paired any more. Pair it again." };
function needPair(note) {
  view("pair", "Not paired");
  $("pair-note").textContent = note || "";
}

function connect(first) {
  clearTimeout(timer);
  if (ws) {
    ws.onclose = ws.onmessage = null;
    ws.close();
  }
  ready = false;
  let refused = false;
  const w = (ws = new WebSocket(`ws://${location.host}/ws`));
  const pairing = first.type === "pair";
  w.onopen = () => w.send(JSON.stringify(first));
  w.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === "denied") {
      refused = true;
      if (!pairing && m.reason === "not paired") store.token = token = null;
      needPair(WHY[m.reason] || "The PC refused this tablet. Press Pair a tablet on the PC again.");
      $("code").select();
    } else if (m.type === "paired" || m.type === "authed") {
      if (m.type === "paired") store.token = token = m.token;
      ready = true;
      wait = 1000;
      $("code").value = "";
      view("on", "Connected");
      send({ kind: "who" });
    } else if (ready) read(m);
  };
  w.onclose = () => {
    ready = false;
    if (refused) return;
    if (!token) return needPair("Can't reach OFP Tower. Check that it's running on the PC, then try again.");
    view("off", "Reconnecting");
    timer = setTimeout(again, wait);
    wait = Math.min(8000, wait * 1.5);
  };
}
const again = () => (token ? connect({ type: "auth", token }) : needPair());

function read(m) {
  if (m.type === "relay" && m.channel === "stream" && m.msg) {
    const { kind } = m.msg;
    if (kind === "settings" && typeof m.msg.q === "string") {
      const p = new URLSearchParams(m.msg.q);
      if (!p.get("st") || !p.get("sc")) return; // not a complete message
      q = m.msg.q;
      sync();
      view("on", "Connected");
    } else if (kind === "here" && m.msg.id) {
      const v = String(m.msg.view || "");
      const scene = v.startsWith("scene:") ? SCENES[v.slice(6)] : null;
      screens.set(String(m.msg.id), { name: scene || `${m.msg.as || v.split(/[.~>@|]/)[0] || "A screen"} (older source)`, seen: Date.now() });
      sync();
    }
  } else if (m.type === "plan" || m.type === "summary") {
    const f = m.flight || m;
    if (f.origin && f.destination) $("flight").textContent = `${f.origin} → ${f.destination}`;
  }
}

setInterval(() => {
  if (!ready) return;
  send({ kind: "who" });
  for (const [id, s] of screens) if (Date.now() - s.seen > 65000) screens.delete(id);
  sync();
}, 30000);
// a tablet that slept: its connection may be dead without saying so
let away = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) away = Date.now();
  else if (token && (!ready || Date.now() - away > 5000)) again();
});
addEventListener("online", () => token && !ready && again());

/** What the PC calls this device. An iPad's Safari says it is a Mac; only the iPad has a touch screen. */
function deviceName({ userAgent: ua, maxTouchPoints }) {
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return "iPad";
  return /iPhone/.test(ua) ? "iPhone" : /Macintosh/.test(ua) ? "Mac" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows PC" : "Tablet";
}

$("pair").onsubmit = (e) => {
  e.preventDefault();
  $("pair-note").textContent = "";
  $("state").textContent = "Pairing";
  connect({ type: "pair", code: $("code").value.trim(), name: deviceName(navigator) });
};

build();
sync();
again();
