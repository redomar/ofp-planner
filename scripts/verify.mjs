/* eslint-disable @typescript-eslint/no-unused-expressions -- cond ? fail() : pass() reads best here */
// End-to-end check of the production build (out/), in a real browser:
//   pnpm build && pnpm verify            (add --shots to save 2× day/night screenshots)
// Serves out/ on a local port, then for every page at desktop and phone width, day and
// night: console errors, sideways scroll, layout shift (CLS), WCAG text contrast; plus
// the finder's flows (filter, roll, random destination, destinations list, next leg,
// SimBrief link), the brief's weather, and settings (airframes, theme).
// Chromium: Playwright's own, or CHROME_PATH, or the newest cached ms-playwright build.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { gunzipSync, gzipSync } from "node:zlib";
import { chromium } from "playwright";

const OUT = resolve("out");
const SHOTS = process.argv.includes("--shots");
const SHOT_DIR = process.env.SHOT_DIR ?? resolve("..", "ofp-planner-previews", process.env.SHOT_SET ?? "release");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ico": "image/x-icon", ".txt": "text/plain" };

function serve() {
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let p = join(OUT, url);
    // like nginx's try_files $uri $uri.html $uri/: a page beats the folder of the same name
    if (existsSync(p) && statSync(p).isFile());
    else if (existsSync(`${p}.html`)) p = `${p}.html`;
    else if (existsSync(p) && statSync(p).isDirectory()) p = join(p, "index.html");
    if (!existsSync(p)) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": TYPES[extname(p)] ?? "application/octet-stream" });
    res.end(readFileSync(p));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  if (!existsSync(cache)) return undefined;
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs) {
    const app = join(cache, d, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing");
    if (existsSync(app)) return app;
  }
  return undefined;
}

/** In-page: every visible text element whose contrast against its effective background is below AA. */
const CONTRAST = () => {
  const parse = (c) => {
    // color-mix() resolves to color(srgb r g b / a) with 0–1 channels
    const s = c.match(/color\(srgb ([^)]+)\)/);
    if (s) {
      const [r, g, b, a = 1] = s[1].replace("/", " ").split(/\s+/).filter(Boolean).map(Number);
      return [r * 255, g * 255, b * 255, a];
    }
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [r, g, b, a];
  };
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const blend = (top, under) => {
    const a = top[3];
    return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1);
  };
  const bgOf = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== "none" && !cs.backgroundImage.includes("gradient")) return null; // images: skip
      const c = parse(cs.backgroundColor);
      if (c && c[3] > 0) {
        stack.push(c);
        if (c[3] >= 1) break;
      }
    }
    let out = [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i--) out = blend(stack[i], out);
    return out;
  };
  const bad = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const t = walker.currentNode;
    if (!t.textContent.trim()) continue;
    const el = t.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    if (el.closest("svg, .sr-only, [hidden], [aria-hidden='true'], option, .site-footer-dirty")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || Number(cs.opacity) < 0.95) continue;
    let fg = parse(cs.color);
    const bg = bgOf(el);
    if (!fg || !bg) continue;
    if (fg[3] < 1) fg = blend(fg, bg);
    const [L1, L2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    const ratio = (L1 + 0.05) / (L2 + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    // disabled controls are exempt from WCAG 1.4.3
    if (el.closest("[disabled], [aria-disabled='true']")) continue;
    if (ratio < need) bad.push({ text: t.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, need, cls: el.className?.toString().slice(0, 40) });
  }
  return bad;
};

const results = [];
const fail = (msg) => results.push(`FAIL ${msg}`);
const pass = (msg) => results.push(`ok   ${msg}`);

async function run() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: chromePath() });
  if (SHOTS) mkdirSync(SHOT_DIR, { recursive: true });
  let shotNo = 0;

  const open = async (path, { width = 1280, height = 900, theme = "light" } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: theme });
    const page = await ctx.newPage();
    const errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
    // live weather services may rate-limit or be down; the page handles it, so their failures aren't app errors
    page.on("response", (r) => {
      if (r.status() >= 400 && /open-meteo\.com|vatsim\.net/.test(r.url())) errors.push(`__weather_${r.status()}`);
    });
    // an example preferred airframe (the published build ships none), unless a test already changed them
    await page.addInitScript(() => {
      if (!localStorage.getItem("ofp-planner:airframes"))
        localStorage.setItem("ofp-planner:airframes", JSON.stringify({ list: [{ id: "ex", name: "G-ABCD", icao: "A20N", sbType: "123456_1700000000000", note: "example" }], preferred: "ex" }));
    });
    await page.addInitScript(() => {
      window.__cls = 0;
      new PerformanceObserver((l) => {
        for (const e of l.getEntries())
          if (!e.hadRecentInput) {
            window.__cls += e.value;
            (window.__shifts ??= []).push({ v: Math.round(e.value * 1000) / 1000, src: (e.sources ?? []).map((s) => (s.node?.className?.toString?.() || s.node?.nodeName || "?").slice(0, 40)) });
          }
      }).observe({ type: "layout-shift", buffered: true });
    });
    // a busy machine can miss the 30 s window once; a second, longer wait still fails a page that never settles
    try {
      await page.goto(base + path, { waitUntil: "networkidle" });
    } catch (e) {
      if (e?.name !== "TimeoutError") throw e;
      console.log(`note: ${path} slow to settle, retrying once`);
      await page.goto(base + path, { waitUntil: "networkidle", timeout: 90000 });
    }
    return { ctx, page, errors };
  };

  /** For contexts made outside open(): the example airframe (never a real one in a screenshot) and the layout-shift counter. */
  const SEED = () => {
    if (!localStorage.getItem("ofp-planner:airframes"))
      localStorage.setItem("ofp-planner:airframes", JSON.stringify({ list: [{ id: "ex", name: "G-ABCD", icao: "A20N", sbType: "123456_1700000000000", note: "example" }], preferred: "ex" }));
    window.__cls = 0;
    window.__shifts = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        if (!e.hadRecentInput) {
          window.__cls += e.value;
          window.__shifts.push({ at: Math.round(e.startTime), v: +e.value.toFixed(3), src: e.sources.map((x) => `${x.node?.className || x.node?.nodeName || "gone"} ${Math.round(x.previousRect.y)}>${Math.round(x.currentRect.y)}`) });
        }
    }).observe({ type: "layout-shift", buffered: true });
  };

  const checkPage = async (label, page, errors) => {
    await page.waitForTimeout(400);
    const { sw, iw, cls, shifts } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, cls: window.__cls, shifts: window.__shifts ?? [] }));
    sw > iw ? fail(`${label}: sideways scroll (${sw} > ${iw})`) : pass(`${label}: no sideways scroll`);
    cls > 0.02 ? fail(`${label}: layout shift CLS ${cls.toFixed(3)} ${JSON.stringify(shifts.slice(0, 4))}`) : pass(`${label}: CLS ${cls.toFixed(3)}`);
    const bad = await page.evaluate(CONTRAST);
    bad.length ? fail(`${label}: ${bad.length} contrast issues ${JSON.stringify(bad.slice(0, 6))}`) : pass(`${label}: text contrast AA`);
    // drop one "Failed to load resource" per weather-service failure seen, and the markers themselves
    let weatherFails = errors.filter((e) => e.startsWith("__weather_")).length;
    const errs = errors.filter((e) => {
      if (e.startsWith("__weather_")) return false;
      // the board looking for OFP Tower on this machine; none runs here
      if (/WebSocket connection to 'ws:\/\/localhost:47800\/' failed/.test(e)) return false;
      if (weatherFails > 0 && /^Failed to load resource/.test(e)) return (weatherFails--, false);
      return true;
    });
    errs.length ? fail(`${label}: console errors ${JSON.stringify(errs.slice(0, 3))}`) : pass(`${label}: 0 console errors`);
  };
  /** Opens a folded section of the flight panel (Full layout) if it's closed. */
  const openFold = async (page, sec) => {
    const d = page.locator(`.drawer .fc-fold[data-sec="${sec}"]:not([open]) > summary`);
    if (await d.count()) await d.click();
  };
  const shot = async (page, name) => {
    if (!SHOTS) return;
    shotNo++;
    await page.screenshot({ path: join(SHOT_DIR, `${String(shotNo).padStart(2, "0")}-${name}.png`), fullPage: false });
  };

  // VERIFY_ONLY=name runs just the sections whose name contains it (while working on one)
  const section = async (name, fn) => {
    if (process.env.VERIFY_ONLY && !name.includes(process.env.VERIFY_ONLY)) return;
    try {
      await fn();
    } catch (e) {
      fail(`${name}: ${String(e.message ?? e).split("\n")[0]}`);
    }
  };

  /* ---------- finder: flows (desktop, day) ---------- */
  await section("finder flows", async () => {
    const { ctx, page, errors } = await open("/?al=EZY");
    await page.waitForSelector("table.flights tbody tr", { timeout: 20000 });
    const n = await page.locator("table.flights tbody tr").count();
    n > 0 ? pass(`finder: ${n} rows shown`) : fail("finder: no rows");

    // airline tags fit the widest name in the result (no big empty space), and the list scrolls in a full-height box
    const fit = await page.evaluate(() => {
      const tags = [...document.querySelectorAll("table.flights .al-tag")].slice(0, 40);
      const slack = Math.min(...tags.map((t) => t.clientWidth - t.scrollWidth));
      const r = document.createRange();
      const widest = Math.max(...tags.map((t) => (r.selectNodeContents(t), r.getBoundingClientRect().width)));
      const w = tags[0]?.getBoundingClientRect().width ?? 0;
      return { w: Math.round(w), widest: Math.round(widest), slack };
    });
    fit.w - fit.widest <= 18 && fit.slack >= 0 ? pass(`finder: airline tag fits its names (${fit.w}px for ${fit.widest}px of text)`) : fail(`finder: airline tag ${fit.w}px for ${fit.widest}px of text`);
    const box = await page.evaluate(() => {
      const w = document.querySelector(".results .tbl-wrap");
      return { sh: w.scrollHeight, ch: w.clientHeight, vh: window.innerHeight };
    });
    box.sh > box.ch && box.ch <= box.vh ? pass(`finder: table scrolls in a ${box.ch}px box`) : fail(`finder: table box ${JSON.stringify(box)}`);

    // sorting by a column shows Reset sort; it returns to departure time, earliest first
    await page.locator("table.flights thead button.th-sort", { hasText: "Block" }).click();
    const shown = await page.getByRole("button", { name: "Reset sort" }).isVisible();
    await page.getByRole("button", { name: "Reset sort" }).click();
    const sortedCols = await page.locator("table.flights thead th[aria-sort]").count();
    const gone = await page.getByRole("button", { name: "Reset sort" }).count();
    shown && gone === 0 && sortedCols === 0 ? pass("finder: Reset sort appears after sorting and clears it (data order, no column sorted)") : fail(`finder: reset sort (shown ${shown}, gone ${gone}, sorted cols ${sortedCols})`);

    // filter: from LGW via the combobox
    await page.getByLabel("From", { exact: true }).fill("LGW");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    const dep = new URL(page.url()).searchParams.get("dep");
    dep === "EGKK" ? pass("finder: From combobox (LGW → EGKK)") : fail(`finder: From combobox gave ${dep}`);

    // random destination from EGKK
    await page.getByRole("button", { name: "Random destination" }).first().click();
    await page.waitForSelector(".fcard");
    const sb = await page.locator(".fcard a.btn-primary").getAttribute("href");
    const u = new URL(sb);
    u.searchParams.get("orig") === "EGKK" && u.searchParams.get("dest") && u.searchParams.get("fltnum")
      ? pass(`finder: random destination → ${u.searchParams.get("airline")}${u.searchParams.get("fltnum")} ${u.searchParams.get("orig")}-${u.searchParams.get("dest")} type=${u.searchParams.get("type")}`)
      : fail(`finder: bad SimBrief link ${sb}`);
    u.searchParams.get("type") === "123456_1700000000000" || !/A3|A2/.test(await page.locator(".facts dd").first().innerText())
      ? pass("finder: preferred airframe (example G-ABCD) used for A320 family")
      : fail(`finder: expected the example airframe, got type=${u.searchParams.get("type")}`);
    await shot(page, "finder-day");

    // destinations tab
    await page.getByRole("tab", { name: /Destinations/ }).click();
    await page.waitForSelector(".place-list li");
    const sq = page.locator(".place-list .place-al").nth(1);
    await sq.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await sq.hover({ force: true });
    await page.waitForTimeout(150);
    const chipN = await page.locator("#ofp-tip .tip-chips .tip-chip").count();
    chipN > 0 ? pass(`finder: airline squares tooltip shows ${chipN} airline badge(s)`) : fail("finder: no airline badges in squares tooltip");
    await page.mouse.move(0, 0);
    const dn = await page.locator(".place-list li").count();
    dn > 3 ? pass(`finder: ${dn} destinations from EGKK`) : fail(`finder: only ${dn} destinations`);
    await shot(page, "destinations-day");
    // map: hovering a route loops its draw animation; destination codes shown (setting on by default)
    const mbox = await page.locator(".places .map").boundingBox();
    let loop = null;
    for (let i = 0; i < 40 && !loop; i++) {
      await page.mouse.move(mbox.x + mbox.width * (0.15 + i * 0.015), mbox.y + mbox.height * 0.6);
      loop = await page.evaluate(() => { const el = document.querySelector(".places .map-route.hover .map-line"); return el ? getComputedStyle(el).animationIterationCount : null; });
    }
    loop === "infinite" ? pass("map: hovered route replays its draw-in on a loop") : fail(`map: hover loop ${loop}`);
    await page.mouse.move(0, 0);
    // zoom: buttons in, can't go below the fitted view, ⌘/Ctrl+scroll zooms, reset returns
    const hubX = async () => page.locator(".places .map-port.hub").evaluate((g) => Number(g.getAttribute("transform").match(/translate\(([-\d.]+)/)[1]));
    const x0 = await hubX();
    const defDisabled = await page.locator(".places .map-zbtn[aria-label='Default view']").isDisabled();
    await page.locator(".places .map-zbtn[aria-label='Zoom in']").click();
    await page.locator(".places .map-zbtn[aria-label='Zoom in']").click();
    await page.waitForTimeout(300);
    const x1 = await hubX();
    await page.mouse.move(mbox.x + mbox.width / 2, mbox.y + mbox.height / 2);
    await page.mouse.wheel(0, -300); // two-finger scroll up
    await page.waitForTimeout(400);
    const kAfterWheel = await page.locator(".places .map.zoomed").count();
    await page.locator(".places .map-zreset").click();
    await page.waitForTimeout(200);
    const x2 = await hubX();
    // zooming out past the fitted view is allowed; Default view returns again
    await page.locator(".places .map-zbtn[aria-label='Zoom out']").click();
    await page.locator(".places .map-zbtn[aria-label='Zoom out']").click();
    await page.waitForTimeout(200);
    const out = await page.locator(".places .map.zoomed").count();
    await page.locator(".places .map-zreset").click();
    await page.waitForTimeout(200);
    const x3 = await hubX();
    defDisabled && x1 !== x0 && kAfterWheel === 1 && Math.abs(x2 - x0) < 0.5 && out === 1 && Math.abs(x3 - x0) < 0.5
      ? pass(`map: zoom in (+, two-finger scroll) and out past the fitted view; Default view returns (hub x ${x0.toFixed(0)} → ${x1.toFixed(0)} → ${x2.toFixed(0)})`)
      : fail(`map: zoom (default disabled ${defDisabled}, x ${x0} → ${x1} → ${x2} → ${x3}, zoomed ${kAfterWheel}, out ${out})`);
    const codesOn = await page.locator(".places .map-port:not(.hub) text").count();
    codesOn > 10 ? pass(`map: ${codesOn} destination codes shown`) : fail(`map: only ${codesOn} codes`);
    const terrainBands = await page.locator(".places .map-height, .places .map-depth").count();
    terrainBands >= 8 ? pass(`map: terrain drawn (${terrainBands} height/depth bands)`) : fail(`map: terrain bands ${terrainBands}`);
    await page.locator(".place-list .place-main").first().click({ position: { x: 40, y: 12 } });
    const arr = new URL(page.url()).searchParams.get("arr");
    arr ? pass(`finder: picking a destination sets To=${arr}`) : fail("finder: destination pick didn't set To");

    // next leg
    await page.locator("table.flights tbody tr").first().click();
    const firstDest = (await page.locator(".fcard-end.arr .code-flap .flap").getAttribute("aria-label"))?.slice(0, 4);
    // (Full keeps Details folded until opened, 1.8)
    await openFold(page, "details");
    await page.getByRole("button", { name: /^Next leg from/ }).click();
    await page.waitForTimeout(300);
    const dep2 = new URL(page.url()).searchParams.get("dep");
    dep2 === firstDest ? pass(`finder: next leg continues from ${dep2}`) : fail(`finder: next leg from ${dep2}, expected ${firstDest}`);

    // flag hover label: country chip + snapshot figures
    const fl = page.locator(".drawer .fcard-place .flag-tip").first();
    await fl.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await fl.hover();
    await page.waitForTimeout(200);
    const ft = await page.locator("#ofp-tip").innerText();
    /airports? ·.*departing/.test(ft) ? pass(`finder: flag label (${ft.split("\n")[0]}: ${ft.split("\n")[1]?.slice(0, 40)}…)`) : fail(`finder: flag label "${ft}"`);
    await page.mouse.move(0, 0);

    // aircraft badge tooltip: maker chip + full name
    const tb = page.locator(".drawer .tbadge").first();
    await tb.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await tb.hover();
    await page.waitForTimeout(150);
    const tipText = await page.locator("#ofp-tip").innerText();
    /Airbus|Boeing|Embraer|ATR/.test(tipText) ? pass(`finder: type badge tooltip (${tipText.split("\n")[0]})`) : fail(`finder: type tooltip missing maker (${tipText})`);
    await page.mouse.move(0, 0);

    // reload keeps the view
    const before = page.url();
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".fcard");
    page.url() === before ? pass("finder: reload keeps filters and flight") : fail(`finder: reload changed URL ${page.url()}`);

    // add a flight number to a callsign-only flight: shown on the card and in the SimBrief link
    const addBtn = page.locator(".drawer .fn-add", { hasText: "Add flight number" });
    if (await addBtn.count()) {
      await addBtn.click();
      await page.locator(".drawer .fn-edit input").fill("U2 1016");
      await page.locator(".drawer .fn-edit").getByRole("button", { name: "Save" }).click();
      const title = await page.locator(".drawer .fcard-no > span").first().innerText();
      const sbFn = new URL(await page.locator(".drawer a.btn-primary").getAttribute("href")).searchParams.get("fltnum");
      const edit = await page.locator(".drawer .fn-add", { hasText: "your number" }).count();
      /1016$/.test(title) && sbFn === "1016" && edit === 1 ? pass(`finder: added flight number shows as ${title} and goes to SimBrief (fltnum=${sbFn})`) : fail(`finder: added number (title ${title}, fltnum ${sbFn}, edit ${edit})`);
      await page.locator(".drawer .fn-add", { hasText: "your number" }).click();
      await page.locator(".drawer .fn-edit").getByRole("button", { name: "Remove" }).click();
      (await page.locator(".drawer .fn-add", { hasText: "Add flight number" }).count()) === 1 ? pass("finder: removing the added number restores the callsign") : fail("finder: remove didn't restore");
    } else pass("finder: (selected flight already has a flight number)");

    // the card header folds the card (and stays pinned while it scrolls)
    await page.locator(".drawer .fcard-head .fcard-title").click();
    (await page.locator(".drawer .fcard-body").isHidden()) ? pass("finder: clicking the card header folds it") : fail("finder: header click didn't fold");
    await page.locator(".drawer .fcard-head .fcard-title").click();
    await page.locator(".drawer").evaluate((d) => d.scrollTo(0, 600));
    const headTop = await page.locator(".drawer .fcard-head").evaluate((h) => Math.round(h.getBoundingClientRect().top - h.closest(".drawer").getBoundingClientRect().top));
    headTop === 0 ? pass("finder: card header stays pinned when scrolling") : fail(`finder: header moved ${headTop}px`);

    // close the flight card → back to the empty state
    await page.getByRole("button", { name: "Close this flight" }).click();
    (await page.locator(".drawer").count()) === 0 && !new URL(page.url()).searchParams.get("f")
      ? pass("finder: × closes the flight card")
      : fail("finder: close didn't return to No flight picked");

    // clear filters resets the airline as well
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.waitForTimeout(200);
    const p2 = new URL(page.url()).searchParams;
    p2.get("al") === "" && !p2.get("dep") ? pass("finder: Clear filters resets airline to all") : fail(`finder: clear left al=${p2.get("al")} dep=${p2.get("dep")}`);

    errors.length ? fail(`finder flows: console errors ${JSON.stringify(errors.slice(0, 3))}`) : pass("finder flows: 0 console errors");
    await ctx.close();
  });

  /* ---------- airline dropdown counts for an airport ---------- */
  await section("airline counts", async () => {
    const { ctx, page, errors } = await open("/?al=&arr=LTDB");
    await page.waitForSelector("table.flights tbody tr", { timeout: 30000 });
    await page.locator(".filters .multi-btn").first().click();
    await page.waitForSelector(".multi-pop li.first-dim");
    const info = await page.evaluate(() => {
      const lis = [...document.querySelectorAll(".multi-pop li")];
      const flying = lis.filter((l) => !l.classList.contains("dim")).map((l) => [l.querySelector(".multi-label")?.firstChild?.textContent, Number(l.querySelector(".multi-count")?.textContent.replace(/,/g, ""))]);
      const rest = lis.filter((l) => l.classList.contains("dim")).map((l) => Number(l.querySelector(".multi-count")?.textContent));
      return { flying, restCount: rest.length, restMax: Math.max(0, ...rest), note: document.querySelector(".multi-note")?.textContent };
    });
    info.flying.length > 0 && info.flying.every(([, n]) => n > 0) && info.restMax === 0
      ? pass(`airline dropdown for →LTDB: ${info.flying.map(([n, c]) => `${n} ${c}`).join(", ")} · ${info.restCount} others at 0 (${info.note})`)
      : fail(`airline dropdown counts ${JSON.stringify(info)}`);
    await shot(page, "airline-counts-day");
    await checkPage("airline dropdown open 1280 light", page, errors);
    await ctx.close();
  });

  /* ---------- After (Z) filter ---------- */
  await section("after filter", async () => {
    const { ctx, page, errors } = await open("/?al=EZY&dep=EGKK&after=1200&ref=out");
    await page.waitForSelector("table.flights tbody tr");
    const deps = await page.$$eval("table.flights tbody tr td:nth-child(4)", (tds) => tds.map((t) => t.textContent.replace(/VAR|varies|~/g, "").trim()));
    const early = deps.filter((d) => !/^\d\d:\d\d$/.test(d) || d < "12:00");
    deps.length && !early.length ? pass(`after: ${deps.length} flights all off-block ≥ 12:00Z (first ${deps[0]})`) : fail(`after: early or blank rows ${JSON.stringify(early.slice(0, 5))}`);
    // layout checks on load, before the scripted typing (programmatic input isn't "recent input" for CLS)
    await checkPage("after filter 1280 light", page, errors);
    const total = await page.locator(".rollbar-count").innerText();
    // typing a time and switching to ON
    await page.getByLabel("After (Z)").fill("2000");
    await page.getByRole("radio", { name: "ON" }).click();
    await page.waitForTimeout(200);
    const u = new URL(page.url()).searchParams;
    u.get("after") === "2000" && u.get("ref") === "on" ? pass(`after: typed 2000 + ON → URL after=2000&ref=on (${await page.locator(".rollbar-count").innerText()} vs ${total} at 12:00 OUT)`) : fail(`after: URL ${u}`);
    // Clear filters leaves the After controls blank: no time, no OOOI, Scheduled unticked
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.waitForTimeout(150);
    const blank = await page.evaluate(() => ({
      time: document.querySelector(".after-time").value,
      checked: document.querySelectorAll('.seg-btn[aria-checked="true"]').length,
      sched: document.querySelector(".after-sched input").checked,
    }));
    !blank.time && !blank.checked && !blank.sched ? pass("after: Clear filters leaves time, OUT/OFF/ON/IN and Scheduled unselected") : fail(`after: not blank after clear ${JSON.stringify(blank)}`);
    await ctx.close();
  });

  /* ---------- Map tab: Madrid to anywhere in Spain ---------- */
  await section("map tab", async () => {
    const { ctx, page, errors } = await open("/?al=&dep=LEMD&arr=C:ES&view=map");
    await page.waitForSelector(".routes-tbl tbody tr", { timeout: 30000 });
    const rows = await page.$$eval(".routes-tbl tbody tr .route-btn", (bs) => bs.map((b) => b.textContent.replace(/\s+/g, "")));
    const okRows = rows.length > 3 && rows.every((r) => r.startsWith("LEMD→LE") || r.startsWith("LEMD→GC") || r.startsWith("LEMD→GE"));
    okRows ? pass(`map tab: LEMD → Spain lists ${rows.length} routes (${rows.slice(0, 4).join(", ")}…)`) : fail(`map tab rows ${JSON.stringify(rows.slice(0, 8))}`);
    const drawn = await page.locator(".routes-view .map-route").count();
    drawn === rows.length || drawn >= Math.min(rows.length, 400) ? pass(`map tab: ${drawn} routes drawn`) : fail(`map tab: drew ${drawn} of ${rows.length}`);
    await checkPage("map tab 1280 light", page, errors);
    await shot(page, "map-tab-day");
    await page.locator(".routes-tbl tbody tr").first().click();
    const u = new URL(page.url()).searchParams;
    u.get("dep") === "LEMD" && u.get("arr")?.length === 4 && !u.get("view") ? pass(`map tab: picking a route opens its flights (${u.get("dep")}→${u.get("arr")})`) : fail(`map tab: pick gave ${u}`);
    await ctx.close();
  });

  /* ---------- favourites in groups, brief start page ---------- */
  await section("favourites", async () => {
    const { ctx, page, errors } = await open("/brief");
    await page.waitForSelector(".brief-start");
    // make a group, then star a flight in the finder: it goes into that group
    await page.getByLabel("New group name").fill("Alps hops");
    await page.getByRole("button", { name: "Add group" }).click();
    await page.goto(page.url().replace(/\/brief.*$/, "/?al=EZY&dep=EGKK"), { waitUntil: "networkidle" });
    await page.waitForSelector("table.flights tbody tr");
    await page.locator("table.flights tbody tr").nth(1).click();
    await page.getByRole("button", { name: "Add to favourites" }).click();
    const grp = (await page.locator(".fav-group-chip.on").allTextContents()).map((t) => t.replace(/^✓\s*/, "")).join();
    grp === "Alps hops" ? pass("favourites: a new star goes into the last group used") : fail(`favourites: star went to "${grp}"`);
    await page.goto(page.url().replace(/\/\?.*$/, "/brief"), { waitUntil: "networkidle" });
    await page.waitForSelector(".grp .fl-row");
    const inGroup = await page.locator(".grp", { hasText: "Alps hops" }).locator(".fl-row").count();
    inGroup === 1 ? pass("favourites: brief start page lists the group with its flight") : fail(`favourites: ${inGroup} rows in the group`);
    await page.locator(".grp", { hasText: "Alps hops" }).getByRole("button", { name: "Map" }).click();
    await page.waitForSelector(".grp-map .map-route");
    const gm = await page.locator(".grp-map .map-route").count();
    gm === 1 ? pass("favourites: a group opens its routes on a map") : fail(`favourites: group map drew ${gm} routes`);
    await checkPage("brief start page 1280 light", page, errors);
    await shot(page, "brief-start-day");
    await page.locator(".grp .fl-main").first().click();
    await page.waitForSelector(".fcard");
    /\/brief\?f=/.test(page.url()) ? pass("favourites: clicking a favourite opens its brief") : fail(`favourites: url ${page.url()}`);
    await ctx.close();
  });

  /* ---------- flight card: the boarding pass, three styles × theme × width ---------- */
  await section("boarding pass styles", async () => {
    for (const style of ["track", "side", "city"])
      for (const theme of ["light", "dark"])
        for (const width of [1280, 390]) {
          const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, deviceScaleFactor: SHOTS ? 2 : 1 });
          await ctx.addInitScript(SEED);
          await ctx.addInitScript((s) => localStorage.setItem("ofp-planner:display", JSON.stringify({ pass: s })), style);
          const page = await ctx.newPage();
          const errors = [];
          page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
          page.on("pageerror", (e) => errors.push(String(e)));
          // PC1528 LEBL→LTBJ: departure tracked, arrival not → estimated with an EST. badge
          await page.goto(`${base}/?al=PGT&dep=LEBL&arr=LTBJ`, { waitUntil: "networkidle" });
          await page.waitForSelector("table.flights tbody tr");
          await page.locator(width < 640 ? "table.flights tbody .row-btn" : "table.flights tbody tr").first().click();
          await page.waitForSelector(".drawer .fcard");
          await page.waitForTimeout(700);
          const ok = (await page.locator(`.drawer .fcard.bp-${style} .bp-front.bp-f-${style}`).count()) === 1;
          const est = await page.locator(".drawer .rh .est-badge").count();
          const wavy = await page.locator(".drawer .rh").evaluate((el) => el.textContent.includes("≈"));
          ok && est > 0 && !wavy ? pass(`pass ${style} ${theme} ${width}px: shown, ${est} EST. badge(s), no ≈`) : fail(`pass ${style} ${theme} ${width}px: ok ${ok} est ${est} wavy ${wavy}`);
          // nothing in the pass is cut off or spills out of it, and SimBrief is on the first screen above the map
          const fit = await page.evaluate(() => {
            const bp = document.querySelector(".drawer .bp").getBoundingClientRect();
            const spill = [...document.querySelectorAll(".drawer .bp-stub .btn, .drawer .bp-stub select, .drawer .bp-face-front .code-flap, .drawer .bp-face-front .rh-big, .drawer .bp-face-front .bp-ltime")]
              .filter((e) => {
                const r = e.getBoundingClientRect();
                // (a select clips its own text by design, so only its box is checked)
                return r.width > 0 && (r.left < bp.left - 0.5 || r.right > bp.right + 0.5 || (e.tagName !== "SELECT" && e.scrollWidth > e.clientWidth + 1));
              })
              .map((e) => (e.textContent || e.className).trim().slice(0, 20));
            const sb = document.querySelector(".drawer .bp-stub a.btn-primary").getBoundingClientRect().bottom;
            const map = document.querySelector(".drawer .map")?.getBoundingClientRect().top ?? Infinity;
            return { spill, sb: Math.round(sb), above: sb < map };
          });
          fit.spill.length === 0 && fit.above && fit.sb < 900 ? pass(`pass ${style} ${theme} ${width}px: nothing spills, Open in SimBrief at ${fit.sb}px above the map`) : fail(`pass ${style} ${theme} ${width}px: ${JSON.stringify(fit)}`);
          const bad = await page.evaluate(CONTRAST);
          bad.length ? fail(`pass ${style} ${theme} ${width}px: contrast ${JSON.stringify(bad.slice(0, 4))}`) : pass(`pass ${style} ${theme} ${width}px: text contrast AA`);
          const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          sw > 0 ? fail(`pass ${style} ${width}px: sideways scroll ${sw}`) : null;
          errors.length ? fail(`pass ${style}: console errors ${JSON.stringify(errors.slice(0, 2))}`) : null;
          if (width === 1280) await shot(page, `pass-${style}-${theme === "light" ? "day" : "night"}`);
          await ctx.close();
        }
  });

  /* ---------- flight card: band, flip, stamp, tickets, the choice saved before 1.8 ---------- */
  /* ---------- 1.9 feed A: live readings and the phase detector ---------- */
  await section("gate feed", async () => {
    // the detector, straight from the source file, fed the owner's recorded flight (KCLT → KJFK,
    // Fenix A321, recorder v1: starts in cruise, ends parked at the gate)
    const REC = "public/recordings/kclt-kjfk.jsonl";
    if (!existsSync(REC)) console.log(`note gate feed: ${REC} isn't here yet, detector checks NOT run`);
    else {
      const core = await import(join(process.cwd(), "src/lib/feed/core.ts"));
      const rec = core.parseRecording(readFileSync(REC, "utf8"));
      const jfk = { lat: 40.6398, lon: -73.7789, elev: 13 };
      const clt = { lat: 35.214, lon: -80.9431, elev: 748 };
      const states = core.detectAll(rec.samples, { from: clt, to: jfk });
      const seen = [...new Set(states.map((x) => x.phase))];
      const end = states.at(-1);
      const order = ["cruise", "descent", "approach", "landed", "taxiIn", "gate"];
      order.every((p, i) => seen.includes(p) && (i === 0 || seen.indexOf(order[i - 1]) < seen.indexOf(p)))
        ? pass(`gate feed: phases in order (${seen.join(" → ")})`)
        : fail(`gate feed: phases ${seen.join(" → ")}`);
      // 1.11: the grid's stages, approaching cut out of flying (below FL100 on the way down, on approach, landing); 1.14: flying cut into the climb (it starts at FL284 climbing) and the cruise
      const vstages = [...new Set(states.map((x) => core.viewStage(x)))];
      vstages.join(" → ") === "climb → cruise → approaching → arrived"
        ? pass(`gate feed: grid stages ${vstages.join(" → ")}`)
        : fail(`gate feed: grid stages ${vstages.join(" → ")}`);
      // 1.10.3: flight levels from pressure altitude; level at the FMS's cruise level = cruising after 20 s
      const lvl = (ctx, press) => {
        let st = core.startState();
        for (let i = 0; i <= 200; i++) {
          const climbing = i < 160;
          const p = climbing ? 30000 + i * 25 : 34000;
          const r = { lat: 52, lon: i * 0.002, alt: p - 921, gs: 460, hdg: 90, vs: climbing ? 1500 : -80, onGround: false, ...(press ? { pressAlt: p, indAlt: p } : {}) };
          st = core.step(st, core.toSample(r, 1e12 + i * 1000), ctx);
        }
        return st.phase;
      };
      lvl({ cruiseFt: 34000 }, true) === "cruise" && lvl({ cruiseFt: 32000 }, true) === "climb" && lvl({}, false) === "climb"
        ? pass("gate feed: level at the FMS cruise level is cruising after 20 s (else the 2-minute hold)")
        : fail(`gate feed: level-off ${lvl({ cruiseFt: 34000 }, true)} ${lvl({ cruiseFt: 32000 }, true)} ${lvl({}, false)}`);
      const sm = core.toSample({ lat: 50, lon: 6, alt: 33079, pressAlt: 34000, wind: [254, 15], fobKg: 5138, ffKgH: 2102, hdgMag: 287.1 }, 1);
      core.levelFt(sm) === 34000 && sm.wind?.[1] === 15 && sm.fobKg === 5138 && core.levelFt(core.toSample({ lat: 50, lon: 6, alt: 33079 }, 1)) === 33079
        ? pass("gate feed: OFP Tower's pressure altitude, wind and fuel read in; alt without them")
        : fail(`gate feed: sample ${JSON.stringify(sm)}`);
      const pl = core.toPlan({ origin: "EDDM", destination: "EGBB", active: { from: 0, to: 1 }, vSpeeds: { v1: 152, vr: 156, v2: 156 }, legs: [{ id: "LENDO", lat: 50.1, lon: 6.6 }, { id: "DENUT", lat: 50.48, lon: 5.6, eta: "15:09", wind: [250, 40] }] });
      pl?.active?.to === 1 && pl.legs[1].eta === "15:09" && pl.legs[1].wind?.[0] === 250 && pl.vSpeeds?.v1 === 152 && core.toPlan({ origin: "EDDM", destination: "EGBB", active: { from: 0, to: 5 }, legs: [] })?.active === null
        ? pass("gate feed: the FMS plan's active legs, times over the fixes and V-speeds read in (an impossible active is dropped)")
        : fail(`gate feed: plan ${JSON.stringify(pl)}`);
      // 1.17: traffic for the departures board: VATSIM, IVAO and OFP Tower's sim aircraft, merged by callsign
      {
        const tr = await import(join(process.cwd(), "src/lib/feed/traffic.ts"));
        const ap = { icao: "LEMD", lat: 40.4719, lon: -3.5626, elevFt: 1998 };
        const now = Date.UTC(2026, 10, 24, 6, 44);
        const stands = [{ name: "J44", lat: 40.4900, lon: -3.5930, radius: 20 }, { name: "J46", lat: 40.4905, lon: -3.5935, radius: 20 }];
        const vat = tr.fromVatsim({
          pilots: [
            { callsign: "IBE3166", latitude: 40.4905, longitude: -3.5935, altitude: 2000, groundspeed: 0, flight_plan: { departure: "LEMD", arrival: "EGLL", aircraft_short: "A321", deptime: "0655", enroute_time: "0215" } },
            { callsign: "TAP1015", latitude: 40.47, longitude: -3.57, altitude: 2000, groundspeed: 14, flight_plan: { departure: "LEMD", arrival: "LPPT", deptime: "0640" } },
            { callsign: "DLH1112", latitude: 41.2, longitude: -3.0, altitude: 9000, groundspeed: 250, flight_plan: { departure: "EDDF", arrival: "LEMD", deptime: "0430", enroute_time: "0220" } },
            { callsign: "RYR1", latitude: 50, longitude: 0, altitude: 36000, groundspeed: 450, flight_plan: { departure: "LEMD", arrival: "EGSS", deptime: "0300" } },
            { callsign: "XXX9", latitude: 0, longitude: 0, altitude: 0, groundspeed: 0, flight_plan: { departure: "EGLL", arrival: "EDDF" } },
          ],
          prefiles: [{ callsign: "UAE142", flight_plan: { departure: "LEMD", arrival: "OMDB", deptime: "0710" } }],
        }, ap, now, stands);
        const iv = tr.fromIvao({ clients: { pilots: [
          { callsign: "KLM1700", lastTrack: { latitude: 40.48, longitude: -3.58, altitude: 2000, groundSpeed: 0, onGround: true, state: "Boarding" }, flightPlan: { departureId: "LEMD", arrivalId: "EHAM", departureTime: 24600, aircraft: { icaoCode: "B738" } } },
          { callsign: "IBE3166", lastTrack: { latitude: 40.4905, longitude: -3.5935, onGround: true, state: "Boarding" }, flightPlan: { departureId: "LEMD", arrivalId: "EGLL", departureTime: 25000 } },
        ] } }, ap, now, stands);
        const tw = tr.fromTower({ type: "traffic", airport: "LEMD", aircraft: [
          { callsign: "AEA6001", from: "LEMD", to: "LEPA", etd: now / 1000 + 2400, parking: "Gate J 41, RAMP lrg (18m)", state: "sleep", lat: 40.49, lon: -3.59, onGround: true },
          { callsign: "VLG7721", to: "EBBR", from: "LEMD", state: "push back 1", onGround: true, src: "SKY" },
          { callsign: "IBE3166", from: "LEMD", to: "EGLL", parking: "Gate J 46", onGround: true, state: "preflight support" },
          { callsign: "SWR2014", from: "LSZH", to: "LEMD", state: "landing", lat: 40.40, lon: -3.50, gs: 140 },
        ] }, ap, now, stands);
        const all = tr.mergeTraffic(vat, iv, tw);
        const by = Object.fromEntries(all.map((r) => [r.callsign, r]));
        const deps = tr.boardRows(all, "dep", now - 15 * 60_000, now + 120 * 60_000, now, 10);
        const hm = (t) => new Date(t).toISOString().slice(11, 16);
        const ok =
          by.IBE3166?.src === "VAT" && by.IBE3166.gate === "J46" && by.IBE3166.status === "AT GATE" && hm(by.IBE3166.t) === "06:55" &&
          by.TAP1015?.status === "TAXIING" && by.DLH1112?.side === "arr" && by.DLH1112.status === "EN ROUTE" && by.DLH1112.t > now &&
          !by.RYR1 && !by.XXX9 && by.UAE142?.status === "SCHEDULED" && hm(by.UAE142.t) === "07:10" &&
          by.KLM1700?.src === "IVAO" && by.KLM1700.status === "BOARDING" && hm(by.KLM1700.t) === "06:50" && by.KLM1700.type === "B738" &&
          by.AEA6001?.src === "AI" && by.AEA6001.gate === "J41" && !by.AEA6001.snapped && by.AEA6001.status === "AT GATE" &&
          by.VLG7721?.src === "SKY" && by.VLG7721.status === "PUSHBACK" && by.SWR2014?.status === "APPROACH" &&
          tr.parkingName("Gate G 4, RAMP lrg (18m)") === "G4" && tr.parkingName("Parking 12") === "12" && tr.parkingName("RAMP GA small") === null &&
          deps.every((r) => r.side === "dep") && deps[0].callsign === "TAP1015" && deps.map((r) => r.callsign).join() === "TAP1015,KLM1700,IBE3166,UAE142,AEA6001,VLG7721" &&
          // the board's airport: on the ground near either end, that one; otherwise the origin until take-off
          tr.atOriginOf({ lat: 60.19, lon: 11.1 }, { lat: 55.618, lon: 12.656 }, { lat: 55.629, lon: 12.648, gs: 0, onGround: true }, "ready") === false &&
          tr.atOriginOf({ lat: 60.19, lon: 11.1 }, { lat: 55.618, lon: 12.656 }, { lat: 60.2, lon: 11.09, gs: 0, onGround: true }, "arrived") === true &&
          tr.atOriginOf({ lat: 60.19, lon: 11.1 }, { lat: 55.618, lon: 12.656 }, { lat: 58, lon: 12, gs: 450, onGround: false }, "flying") === false &&
          tr.atOriginOf({ lat: 60.19, lon: 11.1 }, { lat: 55.618, lon: 12.656 }, null, null) === true &&
          tr.airlineOf("EZY7340", [{ icao: "EZY", operators: ["EZY", "EJU"] }])?.icao === "EZY" && tr.airlineOf("EJU12", [{ icao: "EZY", operators: ["EZY", "EJU"] }])?.icao === "EZY" && tr.airlineOf("GABCD", [{ icao: "GAB" }]) === null &&
          tr.fromTower({ airport: "EGLL", aircraft: [{ callsign: "X1", from: "LEMD" }] }, ap, now).length === 0;
        ok
          ? pass("gate feed: traffic: VATSIM (gate from the stand it's on, taxiing, the filed time, a prefile; ones gone and others' left out), IVAO's own states and times, OFP Tower's sim aircraft (the sim's gate, AI states, SkyNet), one row per callsign with a network over the sim, the board's window in time order (untimed last), its airport by where the aircraft sits")
          : fail(`gate feed: traffic ${JSON.stringify({ all: all.map((r) => [r.callsign, r.src, r.side, r.status, r.gate, r.t && hm(r.t)]), deps: deps.map((r) => r.callsign) })}`);
      }
      // 1.17.6: EFHK after landing (24 Nov): a sim stand is its nose point, the aircraft's position 15–35 m behind,
      // so a stand within its radius + 35 m; one aircraft per stand (parked before moving); a registration with no route left out
      {
        const tr = await import(join(process.cwd(), "src/lib/feed/traffic.ts"));
        const ap = { icao: "EFHK", lat: 60.3172, lon: 24.9633, elevFt: 179 };
        const m = 1 / 111_200;
        const S = { lat: 60.318, lon: 24.964 };
        const stands = [{ name: "30", lat: S.lat, lon: S.lon, radius: 18 }, { name: "29", lat: S.lat, lon: S.lon + 45 * m * 2, radius: 18 }];
        const at = (dn, de, extra) => ({ src: "SI", lat: S.lat + dn * m, lon: S.lon + de * m * 2, alt: 170, onGround: true, gs: 0, ...extra });
        const rows = tr.fromTower({ type: "traffic", airport: "EFHK", aircraft: [
          { callsign: "FIN2PD", ...at(-45, 0) },
          { callsign: "FIN07RT", ...at(0, 40, { gs: 3 }) },
          { callsign: "FIN6G", ...at(-30, 45) },
          { callsign: "FIN9XX", ...at(-200, 0) },
          { callsign: "GENDD", ...at(-400, 0, { src: "AI" }) },
          { callsign: "OHABC", ...at(-400, 40, { from: "EFHK", to: "EFTU" }) },
        ] }, ap, Date.UTC(2026, 10, 24, 12, 30), stands);
        const by = Object.fromEntries(rows.map((r) => [r.callsign, r]));
        by.FIN2PD?.gate === "30" && by.FIN2PD.status === "AT GATE" && by.FIN6G?.gate === "29" && by.FIN07RT?.gate === null && by.FIN07RT.status === "TAXIING" &&
        by.FIN9XX?.gate === null && !by.GENDD && by.OHABC?.side === "dep"
          ? pass("gate feed: sim stands at EFHK: an aircraft 45 m behind its stand's nose point gets it, one aircraft per stand (the parked one over one moving past), a registration with no route left out")
          : fail(`gate feed: sim stands ${JSON.stringify(rows.map((r) => [r.callsign, r.status, r.gate]))}`);
      }
      // 1.17.7: a board that flips (departures, then arrivals, every so many seconds) and the ending's board setting
      {
        const lk = await import(join(process.cwd(), "src/lib/board/looks.ts"));
        const f = lk.lookFrom("conn.flip.f30");
        const ok =
          f.side === "flip" && f.flipS === 30 && lk.lookTo(f) === "conn.flip.f30" && lk.lookTo(lk.lookFrom("conn.flip")) === "conn.flip" && lk.lookTo(lk.lookFrom("fidsw.flip.f20")) === "fidsw.flip" &&
          lk.lookFrom("conn.flip.f1").flipS === 5 && lk.lookTo(lk.lookFrom("ending.arr.flap")) === "ending.arr.flap" && lk.lookTo(lk.look("ending")) === "ending" && lk.look("ending").style === "dot" &&
          lk.sideAt({ side: "flip", flipS: 20 }, 0) === "dep" && lk.sideAt({ side: "flip", flipS: 20 }, 20_000) === "arr" && lk.sideAt({ side: "flip", flipS: 20 }, 40_000) === "dep" && lk.sideAt({ side: "arr", flipS: 20 }, 0) === "arr";
        ok
          ? pass("gate feed: a board that flips (conn.flip.f30; 20 s by default; departures, then arrivals), the ending's board in dot matrix by default")
          : fail(`gate feed: flip board ${JSON.stringify(f)}`);
      }
      // 1.17.4: the next stream's stub in a colour that contrasts with the airline's
      {
        const co = await import(join(process.cwd(), "src/lib/colors.ts"));
        const h = (p, q) => co.highlightFor(p, q);
        const ok = h("#000DB5", "#6E7681") === "#FFD400" && h("#FF6600", "#FFFFFF") === "#22C7E8" && h("#073590", "#F1C933") === "#F1C933" && h("#075AAA", "#EB2226") === "#EB2226" && h("#00A1DE", "#003145") === "#FF8A00" && h("#FFCC00", "#4D4D4F") === "#2F6BFF" && h("#6b7a90", null) === "#FFD400";
        ok
          ? pass("gate feed: the next stream's stub contrasts with the airline: SAS blue → yellow, easyJet orange → cyan, Ryanair's own yellow, BA's own red, KLM → orange, Vueling yellow → blue, grey → yellow")
          : fail(`gate feed: highlightFor ${JSON.stringify([h("#000DB5", "#6E7681"), h("#FF6600", "#FFFFFF"), h("#073590", "#F1C933"), h("#075AAA", "#EB2226"), h("#00A1DE", "#003145"), h("#FFCC00", "#4D4D4F"), h("#6b7a90", null)])}`);
      }
      // 1.17.3: the traffic looks' options in tokens; a recording's FMS plan lines read for replays
      {
        const lk = await import(join(process.cwd(), "src/lib/board/looks.ts"));
        const a = lk.lookFrom("conn.arr.flap.s.br");
        const rec = core.parseRecording([JSON.stringify({ v: 2, kind: "ofp-recording", started: 1e12 }), JSON.stringify({ t: 1e12, zulu: 100, lat: 51, lon: 0, alt: 3000 }), JSON.stringify({ type: "plan", zulu: 100.5, origin: "ENGM", destination: "EKCH", legs: [{ id: "A", lat: 60, lon: 11 }, { id: "B", lat: 56, lon: 12 }] }), JSON.stringify({ t: 1e12 + 1000, zulu: 101, lat: 51.01, lon: 0, alt: 3000 })].join("\n"));
        const ok =
          a.v === "conn" && a.side === "arr" && a.style === "flap" && a.size === "s" && lk.lookTo(a) === "conn.s.br.arr.flap" &&
          lk.lookFrom("fids").style === "dot" && lk.lookTo(lk.lookFrom("fids.dot")) === "fids" && lk.lookTo(lk.lookFrom("fids.air")) === "fids.air" && lk.lookFrom("fids.air").style === "brand" && lk.lookFrom("conn").style === "brand" && lk.lookFrom("fidsw").side === "dep" &&
          lk.lookTo(lk.lookFrom("strip.arr")) === "strip" && lk.lookFrom("g7b.brr.bo").backs.join() === "route" && lk.lookTo(lk.lookFrom("g7b.brr.bo")) === "g7b.brr.bo" && lk.lookFrom("card.br").pos === "br" && lk.lookTo({ ...lk.look("g7b"), backs: ["route"] }) === "g7b.brr" && lk.overSim([lk.lookFrom("fidsw")]) && !lk.overSim([lk.lookFrom("fids")]) &&
          rec.plans.length === 1 && rec.plans[0].plan.origin === "ENGM" && rec.plans[0].t > rec.samples[0].t && rec.plans[0].t <= rec.samples[1].t;
        ok
          ? pass("gate feed: traffic looks take departures/arrivals and a style in their tokens (dot matrix the board's own, the airline's the card's), the window board leaves the sim showing; a recording's FMS plan lines come with it, on its clock")
          : fail(`gate feed: traffic tokens / recorded plans ${JSON.stringify({ a, to: lk.lookTo(a), plans: rec.plans })}`);
      }
      // 1.17.2: the first reading already parked at the destination (OFP Tower started after the flight): over, not
      // boarding, and no times made up; parked at the origin it's still boarding; a flight seen landing gets its IN
      {
        const ctx = { from: { lat: 60.2, lon: 11.08, elev: 681 }, to: { lat: 55.618, lon: 12.656, elev: 17 } };
        const park = (lat, lon, i) => core.toSample({ lat, lon, alt: 20, gs: 0, onGround: true, engines: [false, false], parkBrake: true, doors: [100, 0, 0, 0] }, 1e12 + i * 1000);
        const atDest = core.detectAll([0, 1, 2].map((i) => park(55.62791, 12.646174, i)), ctx).at(-1);
        const atOrigin = core.detectAll([0, 1].map((i) => park(60.19, 11.1, i)), ctx).at(-1);
        atDest.stage === "arrived" && atDest.phase === "gate" && atDest.stamps.in == null && atDest.stamps.on == null && atOrigin.stage === "ready" && atOrigin.phase === "boarding"
          ? pass("gate feed: a feed that starts parked at the destination is arrived (no IN or ON made up); parked at the origin it's boarding")
          : fail(`gate feed: joined at the gate ${JSON.stringify({ dest: [atDest.stage, atDest.phase, atDest.stamps], origin: [atOrigin.stage, atOrigin.phase] })}`);
      }
      // 1.16.6: EZY889 LXGB → GCTS, 22 Nov: DIR TO TNR made the FROM leg "IN-BND" (kind Inbound) 500 nm back
      // along the course, in the Pyrenees; drawn, it ran a line north over Spain. Left out; a close one stays
      {
        const ib = (lat, lon) => core.toPlan({ origin: "LXGB", destination: "GCTS", active: { from: 0, to: 1 }, legs: [{ id: "IN-BND", kind: "Inbound", via: "DCT", lat, lon, passed: true }, { id: "TNR", lat: 35.7246, lon: -5.9183 }, { id: "BAROK", lat: 33.5, lon: -8.6 }, { id: "GCTS", lat: 28.0445, lon: -16.5725 }] });
        const far = ib(42.737099, -0.075489);
        const near = ib(35.9, -5.7);
        // OFP Tower 1.16.7 puts it where the aircraft was: drawn even far from the next fix (a DIR TO 200 nm on)
        const moved = core.toPlan({ origin: "LXGB", destination: "GCTS", active: { from: 0, to: 1 }, legs: [{ id: "IN-BND", kind: "Inbound", lat: 36.0, lon: -2.0, positionFrom: "lastPresentPosition", fmsLat: 42.737099, fmsLon: -0.075489 }, { id: "TNR", lat: 35.7246, lon: -5.9183 }] });
        const tnrNm = core.distNm({ lat: 42.737099, lon: -0.075489 }, { lat: 35.7246, lon: -5.9183 });
        const skipBad = core.toPlan({ origin: "LXGB", destination: "GCTS", active: { from: 1, to: 2 }, legs: [{ id: "A", lat: 0, lon: 0 }, { id: "B", lat: 36, lon: -5.5 }, { id: "TNR", lat: 35.7246, lon: -5.9183 }] });
        tnrNm > 450 && far?.legs.map((l) => l.id).join() === "TNR,BAROK,GCTS" && far.active?.to === 0 && far.legs[far.active.to].id === "TNR" &&
        near?.legs[0].id === "IN-BND" && near.active?.to === 1 && moved?.legs[0].id === "IN-BND" && moved.legs[0].lat === 36 && moved.active?.to === 1 &&
        skipBad?.legs.length === 2 && skipBad.active?.to === 1 && skipBad.legs[skipBad.active.to].id === "TNR"
          ? pass("gate feed: a DIR TO's IN-BND leg far back along the course (EZY889: 500 nm, over the Pyrenees) is left out and the active leg still points at TNR; a close one, or one OFP Tower moved to the aircraft's position, stays; legs left out keep the active leg on the right fix")
          : fail(`gate feed: IN-BND ${JSON.stringify({ tnrNm, far: [far?.legs.map((l) => l.id), far?.active], near: [near?.legs.map((l) => l.id), near?.active], moved: [moved?.legs.map((l) => l.id), moved?.active], skipBad: [skipBad?.legs.map((l) => l.id), skipBad?.active] })}`);
      }
      // 1.12.2: the landing time is the FMS's time at the runway (EGKK → EICK at 21:25Z: the MCDU's DEST
      // line said 22:02, the distance at cruise speed 21:54); midnight wraps; no time when the route stops short
      {
        const eick = { lat: 51.8413, lon: -8.4911 };
        const t = Date.UTC(2026, 10, 11, 21, 25);
        const mk = (legs) => core.toPlan({ origin: "EGKK", destination: "EICK", legs });
        const full = mk([{ id: "DECEL", lat: 51.75, lon: -7.9, eta: "21:54" }, { id: "EICK34", lat: 51.83, lon: -8.49, eta: "22:02" }, { id: "CRK", lat: 51.84, lon: -8.6, eta: "22:09", missed: true }]);
        const late = mk([{ id: "EICK34", lat: 51.83, lon: -8.49, eta: "00:10" }]);
        const short = mk([{ id: "NUMPO", lat: 51.4, lon: -5.5, eta: "21:40" }, { id: "BANBA", lat: 51.6, lon: -6.6, eta: "21:48" }]);
        const min = (pl, at = t) => { const x = core.fmsArrival(pl, eick, at); return x == null ? null : Math.round((x - at) / 60000); };
        min(full) === 37 && min(late, Date.UTC(2026, 10, 11, 23, 50)) === 20 && min(short) === null && min(mk([{ id: "EICK34", lat: 51.83, lon: -8.49 }, { id: "X", lat: 51.9, lon: -8.4 }])) === null
          ? pass("gate feed: the landing time is the FMS's at the runway (37 min, not the cruise-speed 29), across midnight, none for a route that stops short")
          : fail(`gate feed: FMS arrival ${min(full)} ${min(late, Date.UTC(2026, 10, 11, 23, 50))} ${min(short)}`);
      }
      // 1.12.5 (LHBP → LIMC, 12 Nov): before take-off the F-PLN TIME column is time since take-off
      // ("00:00" … "01:28"), not UTC; it turns UTC at Takeoff. The Fenix rounds 19:57 / 19:58 every 10 s.
      {
        const legs = [{ id: "LHBP31L", lat: 47.43, lon: 19.26, eta: "00:00" }, { id: "LIMC35R", lat: 45.62, lon: 8.72, eta: "01:28" }];
        const pre = core.toPlan({ origin: "LHBP", destination: "LIMC", phase: "PreFlight", legs });
        const off = core.toPlan({ origin: "LHBP", destination: "LIMC", phase: "Takeoff", legs: legs.map((l, i) => ({ ...l, eta: ["18:22", "19:50"][i] })) });
        const T = Date.UTC(2026, 10, 12, 18, 48);
        const m = (hhmm) => core.utcAt(hhmm, T);
        const seq = [];
        // 19:57 / 19:58 every 10 s, then 19:58 holds 30 s, then a jump to 20:01
        [["19:57", 0], ["19:58", 10], ["19:57", 20], ["19:58", 30], ["19:58", 40], ["19:58", 50], ["19:58", 60], ["20:01", 70]].forEach(([h, sec]) => seq.push(core.steadyTime("t-LHBP-LIMC", m(h), T + sec * 1000)));
        const shown = seq.map((x) => new Date(x).toISOString().slice(11, 16)).join(" ");
        const cleared = core.steadyTime("t-LHBP-LIMC", null, T + 80_000) === null && core.steadyTime("t-LHBP-LIMC", m("20:05"), T + 90_000) === m("20:05");
        pre?.legs.every((l) => l.eta === null) && off?.legs[1].eta === "19:50" && shown === "19:57 19:57 19:57 19:57 19:57 19:57 19:58 20:01" && cleared
          ? pass("gate feed: no pre-flight elapsed times as clock times; the FMS minute holds 30 s against rounding, jumps of 2+ min at once")
          : fail(`gate feed: pre-flight eta ${pre?.legs.map((l) => l.eta)} / ${off?.legs[1].eta}; held ${shown} ${cleared}`);
      }
      // 1.13: the countdown to the stream (go=): from the page loading, a clock time, the off-block; fallbacks in order
      {
        const cd = await import(join(process.cwd(), "src/lib/board/countdown.ts"));
        const T = Date.UTC(2026, 10, 12, 18, 40);
        const std = Date.UTC(2026, 10, 12, 19, 30);
        const z = (x) => (x == null ? null : new Date(x).toISOString().slice(11, 16));
        const clean = [cd.goParam("5M"), cd.goParam("std-30, 5m"), cd.goParam("soon"), cd.goParam("19:30Z,xx,std+5,3m,1m")].join("|");
        const at = [
          z(cd.goTarget("5m", T, std, T)),
          z(cd.goTarget("19:30z", T, std, T)),
          z(cd.goTarget("00:10z", T, std, T)), // after midnight: tomorrow's
          z(cd.goTarget("std-30", T, std, T)),
          z(cd.goTarget("std-30,5m", T, null, T)), // no schedule: the fallback
          z(cd.goTarget("25:00z,5m", T, std, T)),
          z(cd.goTarget("std-30,5m", T, std - 24 * 3600000, T)), // yesterday's OFP: the fallback
          z(cd.goTarget("std-30,5m", T, Date.UTC(2026, 10, 12, 17, 0), T)), // gone 1h10: "Starting now" stays
          String(cd.goTarget(null, T, std, T)),
        ].join(" ");
        clean === "5m|std-30,5m||19:30z,std+5,3m" && at === "18:45 19:30 00:10 19:00 18:45 18:45 18:45 16:30 null" && cd.goTarget("00:10z", T, std, T) - T === 330 * 60000
          ? pass("gate feed: the countdown's start from go= (5m from load, 19:30Z, std-30, fallbacks in order, past midnight)")
          : fail(`gate feed: countdown ${clean} / ${at}`);
      }
      // 1.13: OFP Tower's summary and track; the ending's numbers and how the landing felt; the airline's own names
      {
        const end = await import(join(process.cwd(), "src/lib/board/ending.ts"));
        const nm = await import(join(process.cwd(), "src/lib/board/naming.ts"));
        const now = Date.UTC(2026, 10, 12, 20, 30);
        const out = now - 137 * 60000, off = out + 9 * 60000, on = off + 94 * 60000, inn = on + 8 * 60000;
        const sum = core.toSummary({ type: "summary", v: 1, flight: { origin: "LHBP", destination: "LIMC", reg: "G-ABCD" }, times: { out, off, on, in: inn }, runways: { departure: "13l", arrival: "35L" }, landing: { fpm: -600, tdSim: -511, peakG: 1.59, bounces: 1 }, maxAltFt: 34000, maxGsKt: 437, distanceNm: 542, fuel: { tripKg: 4018, cruiseFfKgH: 2349 }, complete: true }, now);
        const bad = core.toSummary({ type: "summary", v: 1, times: { off: 5, on: "x" }, landing: { fpm: 90000 }, runways: { departure: "99" } }, now);
        const trk = core.toTrack({ type: "track", points: [[72000, 47.4, 19.2, 0], [71000, 47.5, 19.0, 3000], ["x"], [71500, 0, 0, 0]] }, now);
        const merged = core.mergeTrail([{ t: 1000, lon: 0, lat: 0 }, { t: 40000, lon: 1, lat: 0 }], [{ t: 1500, lon: 0.001, lat: 0 }, { t: 20000, lon: 0.5, lat: 0 }]);
        const f = { source: "simbrief", from: { icao: "LHBP" }, to: { icao: "LIMC" }, stdMs: out - 5 * 60000, block: 110, airline: "Wizz Air", flightNo: "W6 5PL" };
        const x = end.endStats(f, null, sum, null);
        const rec = end.endingRecord(f, null, sum, [[19.2, 47.4], [8.7, 45.6]], now);
        const back = end.readEnding(JSON.stringify(rec), f, now + 3600000);
        const other = end.readEnding(JSON.stringify(rec), { from: { icao: "EGKK" }, to: { icao: "EICK" } }, now);
        const stale = end.readEnding(JSON.stringify(rec), f, now + 25 * 3600000);
        const feels = [[-80, 1.1, 0], [-150, 1.2, 0], [-300, 1.3, 0], [-450, 1.4, 0], [-600, 1.59, 1], [-250, 1.85, 0]].map(([a, g, b]) => end.landingFeel(a, g, b).word).join(",");
        const named = nm.namedFlight(f, "Wizz Air Malta", "W4");
        const ok =
          sum.depRunway === "13L" && sum.arrRunway === "35L" && sum.fpm === -600 && sum.complete && bad.off === null && bad.fpm === null && bad.depRunway === null &&
          trk.length === 2 && trk[0].t < trk[1].t && merged.length === 3 &&
          x.block === 111 && x.air === 94 && x.late === 6 && x.tripKg === 4018 &&
          back?.summary?.fpm === -600 && back.trail.length === 2 && other === null && stale === null &&
          feels === "Butter,Smooth,Normal,Firm,Hard,Hard" && end.landingFeel(-600, 1.59, 1).line.includes("bounce") &&
          named.airline === "Wizz Air Malta" && named.flightNo === "W4 5PL" && nm.namedFlight(f, "", "") === f;
        ok
          ? pass("gate feed: OFP Tower's summary and track read, the ending kept per flight for 24 h, block 1h51 / air 1h34 / 6 min late, landings Butter → Hard, the airline renamed (W4 5PL)")
          : fail(`gate feed: ending ${JSON.stringify({ sum: sum && [sum.depRunway, sum.arrRunway, sum.fpm], bad: bad && [bad.off, bad.fpm, bad.depRunway], trk: trk.length, merged: merged.length, x: [x.block, x.air, x.late], back: !!back, other, stale, feels, named: [named.airline, named.flightNo] })}`);
      }
      // 1.22.16: at the gate after a flight, when the next one begins, and when it doesn't
      {
        const A = { lat: 49.62, lon: 6.2 }, B = { lat: 43.63, lon: 1.36 }, C = { lat: 43.66, lon: 7.22 };
        const run = (list) => {
          let t = 1e12, st = core.startState();
          for (const [dt, o, ctx] of list) st = core.step(st, { t: (t += dt * 1000), alt: 500, pressAlt: null, indAlt: null, gs: 0, vs: 0, hdg: 90, onGround: true, parkBrake: true, engines: [false, false], beacon: false, doors: null, seatbelts: false, landingRate: null, tdSim: null, ...B, ...o }, ctx);
          return { ...st, t };
        };
        const ab = { from: A, to: B }, bc = { from: B, to: C }, on = { engines: [true, true], parkBrake: false };
        const flight = (ctx) => [[1, { alt: 2000, gs: 140, onGround: false, vs: -700, ...on }, ctx], [5, { gs: 120, landingRate: -200, ...on }, ctx], [60, { gs: 15, ...on }, ctx], [60, {}, ctx], [20, {}, ctx]];
        const k = (x) => `${x.phase}/${x.stamps.on != null ? "on" : "-"}/${x.flights ?? 0}`;
        const got = {
          stays: k(run([...flight(ab), [900, {}, ab]])),
          loaded: k(run([...flight(ab), [60, {}, bc]])),
          elsewhere: k(run([...flight(ab), [60, {}, { from: C, to: A }]])),
          forgotten: k(run([...flight(ab), [60, {}, {}]])),
          back: k(run([...flight(bc), [60, {}, bc]])),
          nudge: k(run([...flight(ab), [60, { gs: 3 }, ab]])),
          later: run([...flight(ab), [60, { gs: 3 }, ab], [900, {}, ab], [10, { gs: 3, ...on }, ab]]),
          quick: run([...flight(ab), [60, { gs: 3, ...on }, ab], [120, { gs: 15, ...on }, ab], [60, { gs: 150, alt: 900, vs: 2000, onGround: false, ...on }, ab]]),
        };
        const { later, quick } = got;
        const ok =
          got.stays === "gate/on/0" && got.loaded === "boarding/-/1" && got.elsewhere === "gate/on/0" && got.forgotten === "gate/on/0" && got.back === "gate/on/0" && got.nudge === "gate/on/0" &&
          later.flights === 1 && later.stamps.out === later.t && later.stamps.off == null &&
          quick.flights === 1 && quick.stamps.out === quick.t - 180_000 && quick.stamps.off === quick.t && !quick.goArounds;
        ok
          ? pass("gate feed: the next flight starts over when it's loaded from here, leaves after a turnaround or takes off; not on a nudge, a forgotten OFP, a flight from elsewhere or a return to the departure airport")
          : fail(`gate feed: next flight ${JSON.stringify({ ...got, later: [k(later), later.stamps], quick: [k(quick), quick.stamps, quick.goArounds] })}`);
      }
      // 1.16: the cockpit (the probe's fields as EICK → EGBB showed them, 13 Nov) and the MCDU pages
      // (the Fenix's rows as recorded: lower-case letters are colour and size codes)
      {
        const dk = await import(join(process.cwd(), "src/lib/feed/deck.ts"));
        const init = ["INIT FUEL PREDICTION £¢", "sTAXI           ZFW/ZFWCG", "cs0.2lw          c 53.2/w c27.9w", "sTRIP/TIME          BLOCK", "gs  1.8l/s0047lw           c4.6w", "sRTE RSV/%", "c  0.6/s5.0lw", "sALTN/TIME      TOW/   LW", "cs0.9lw/gs0020lw    gs57.6lw/ gs55.8lw", "sFINAL/TIME     TRIP WIND", "c  c1.0csc/0028clw         csHDl000w", "sMIN DEST FOB  EXTRA/TIME", "sc1.9wl         gs  0.1/0002lw"];
        const crz = ["gCRZ", "sACT MODE   UTC DEST wEFOBw", "gMANAGEDw   g2321w       g2.8w", "s CI", "c15w              sTOl g(T/D)w", "s MANAGED   UTC      DIST", "g s.76lw      g2255        25w", "s", "s          DES CABIN RATE", "sc-350wFT/MNl", "sc ACTIVATEw          NEXT", "c£APPR PHASEw       PHASE>"];
        const des = ["DES", "sACT MODE   UTC DEST wEFOBw", "gMANAGEDw   g2320w       g2.8w", "s CI", "c15w", "s MANAGED", "c s.78l/s268lw", "s", "s", "s PREV              NEXT", "<PHASE            PHASE>"];
        const fpl = ["sFROMl          sTST123l £¢", "s         UTC  SPD/ALT", "gBANBA  wg 2245w g    gl lg FL305w", "s        BRG105°  s20     l", "DIQSE   s2250l  ss.76slwl/lw sFL350l", "s                 sg34w     l", 'g(T/D)  wg s2255lw  gs " l/s   "  lw', "s DEST    UTC  DIST  EFOB", "EGBB15  s2320l   s181   2.8l"];
        const P = (r, t = 1) => dk.mcduPage(1, t, r);
        const fi = dk.pageFigures(P(init));
        const fc = dk.pageFigures(P(crz));
        const fd = dk.pageFigures(P(des));
        const ff = dk.pageFigures(P(fpl));
        const all = dk.fmsFigures([P(init, 1), P(fpl, 2), P(crz, 3)]);
        const runs = dk.mcduRuns("cs0.2lw          c 53.2/w c27.9w");
        const probe = { "L:S_OH_EXT_LT_BEACON": 1, "L:S_OH_EXT_LT_STROBE": 2, "L:S_OH_EXT_LT_NAV_LOGO": 1, "L:S_OH_EXT_LT_LANDING_BOTH": 2, "L:S_OH_EXT_LT_NOSE": 2, "L:S_FC_FLAPS": 1, "L:S_MIP_GEAR": 1, "L:A_FC_SPEEDBRAKE": 0, "L:I_MIP_AUTOBRAKE_MAX_L": 1, "L:I_FCU_ATHR": 1, "L:I_FCU_AP1": 0, "L:S_ENG_MASTER_1": 1, "L:S_ENG_MASTER_2": 1, "TRANSPONDER CODE:1": 6205, "L:S_XPDR_OPERATION": 2, "KOHLSMAN SETTING MB:1": 1019, "TOTAL WEIGHT": 127000 };
        const a = dk.aircraftStatus(probe);
        const later = dk.aircraftStatus(dk.mergeProbe(probe, { "L:S_FC_FLAPS": 0, "L:S_MIP_GEAR": 0, "L:A_FC_SPEEDBRAKE": 2.4, "KOHLSMAN SETTING MB:1": 1013.25, "L:S_OH_EXT_LT_STROBE": 1, bad: { x: 1 } }));
        const none = dk.aircraftStatus(null);
        const pages = dk.keepPages(dk.keepPages(dk.keepPages([], P(crz, 1)), P(des, 2)), P(crz, 3));
        const rec = core.parseRecording([JSON.stringify({ v: 2, kind: "ofp-recording", started: 1e12 }), JSON.stringify({ t: 1e12, zulu: 100, lat: 51, lon: 0, alt: 3000 }), JSON.stringify({ type: "probe", t: 1e12 + 400, zulu: 101, v: { "L:I_FCU_AP1": 1 } }), JSON.stringify({ type: "mcdu", t: 1e12 + 500, zulu: 101, unit: 1, title: "gCRZ", text: crz }), JSON.stringify({ t: 1e12 + 1000, zulu: 101, lat: 51.01, lon: 0, alt: 3000 })].join("\n"));
        const ok =
          fi.trip === 1.8 && fi.tripTime === "00:47" && fi.block === 4.6 && fi.tow === 57.6 && fi.lw === 55.8 && fi.extra === 0.1 &&
          fc.phase === "CRZ" && fc.utcDest === "23:21" && fc.efob === 2.8 && fc.costIndex === 15 && fc.tdUtc === "22:55" && fc.tdNm === 25 && fc.managed === ".76" &&
          fd.utcDest === "23:20" && fd.managed === ".78/268" && ff.destNm === 181 && ff.efob === 2.8 && ff.tdUtc === "22:55" && P(fpl).kind === "fpln" && P(fpl).title === "FROM TST123" &&
          all.utcDest === "23:21" && all.trip === 1.8 && all.tdNm === 25 &&
          runs[0].colour === "c" && runs[0].small && runs[0].text === "0.2" && runs.some((r) => r.text.includes("53.2") && r.colour === "c" && !r.small) && dk.mcduPlain("c£APPR PHASEw") === "<APPR PHASE" &&
          a.lights.strobe === "on" && a.lights.landing === "on" && a.lights.nose === "to" && a.flaps === "1" && a.gear === "down" && a.speedbrake === "armed" && a.autobrake === "MAX" && a.athr === true && a.ap1 === false && a.xpdrCode === "6205" && a.xpdrOn === true && a.baro === 1019 && a.weightKg === 57600 && a.engines.join() === "true,true" &&
          later.flaps === "UP" && later.gear === "up" && later.speedbrake === 70 && later.baro === "STD" && later.lights.strobe === "auto" && none.any === false && none.flaps === null &&
          pages.length === 2 && pages.at(-1).title === "CRZ" && pages.at(-1).t === 3 && dk.deckPage(pages)?.title === "CRZ" &&
          rec.samples.length === 2 && rec.probes.length === 1 && rec.probes[0].t === rec.samples[1].t && rec.mcdu.length === 1 && rec.mcdu[0].unit === 1;
        // 1.16.5: the iniBuilds A350 (LSGG → LSZH, 19 Nov 2026): its L:INI_ fields and the standard ones; the Fenix's read 0
        {
          const zero = Object.fromEntries(Object.keys(probe).filter((x) => x.startsWith("L:")).map((x) => [x, 0]));
          const appr = { ...zero, "LIGHT BEACON": 1, "LIGHT STROBE": 1, "LIGHT NAV": 1, "LIGHT LANDING": 1, "LIGHT TAXI": 0, "FLAPS HANDLE INDEX": 4, "GEAR HANDLE POSITION": 1, "GEAR TOTAL PCT EXTENDED": 1, "AUTOPILOT MASTER": 0, "SPOILERS ARMED": 0, "L:INI_SPOILERS_ARMED": 1, "L:INI_SPOILERS_HANDLE_POSITION": 0, "L:INI_AUTOBRAKE_ARMED": 1, "L:INI_ap1_on": 1, "L:INI_ap2_on": 1, "L:INI_ATHR_LIGHT": 1, "TURB ENG N1:1": 34.4, "TURB ENG N1:2": 33.9, "L:INI_APU_MASTER_SWITCH": 0, "L:INI_GPU_AVAIL": 0, "L:INI_CHOCKS_ENABLED": 0, "L:INI_SEATBELTS_ON": 1, "L:INI_GEAR1_WHEEL0_BRAKE_TEMP": 100, "L:INI_GEAR2_WHEEL0_BRAKE_TEMP": 86, "TRANSPONDER CODE:1": 1000 };
          const x = dk.aircraftStatus(appr);
          const gate = dk.aircraftStatus(dk.mergeProbe(appr, { "FLAPS HANDLE INDEX": 0, "L:INI_SPOILERS_ARMED": 0, "L:INI_SPOILERS_HANDLE_POSITION": 0.4, "L:INI_AUTOBRAKE_ARMED": 0, "L:INI_ap1_on": 0, "L:INI_ap2_on": 0, "TURB ENG N1:1": 2, "TURB ENG N1:2": 18, "GENERAL ENG COMBUSTION:2": 0, "L:INI_APU_MASTER_SWITCH": 1, "L:INI_SEATBELTS_ON": 0, "L:INI_CHOCKS_ENABLED": 1, "L:INI_GEAR1_WHEEL0_BRAKE_TEMP": 368, "L:INI_GEAR2_WHEEL0_BRAKE_TEMP": 354 }));
          const ev = dk.statusEvents(x, gate, 1).map((e) => e.text).join("|");
          // the switch positions (0 ON, 1 AUTO, 2 OFF; nose 0 T.O, 1 TAXI, 2 OFF) over the standard lit/unlit
          const sw = dk.aircraftStatus({ ...appr, "L:INI_LIGHTS_STROBE": 1, "L:INI_LIGHTS_NOSE": 0, "L:INI_LIGHTS_NAV": 2, "L:INI_LIGHTS_BEACON": 0, "L:INI_LIGHTS_LANDING": 1 }).lights;
          const swOk = sw.strobe === "auto" && sw.nose === "to" && sw.nav === false && sw.beacon === false && sw.landing === "on";
          const a350Ok =
            dk.isA350Probe(appr) && !dk.isA350Probe(probe) && x.flaps === "FULL" && x.gear === "down" && x.speedbrake === "armed" && x.autobrake === "ARMED" && x.ap1 && x.ap2 && x.athr && x.engines.join() === "true,true" && x.lights.beacon && x.lights.landing === "on" && x.lights.nose === "off" && x.lights.turnoff === null && x.brakesC === 100 && x.seatbelts === true && x.chocks === false && x.xpdrCode === "1000" && x.engMode === null &&
            gate.flaps === "UP" && gate.speedbrake === 40 && gate.autobrake === "off" && gate.engines.join() === "false,false" && gate.apu === true && gate.brakesC === 368 &&
            /Seatbelts OFF/.test(ev) && /Chocks IN/.test(ev) && /AP1 OFF/.test(ev) && /Autobrake OFF/.test(ev) && /APU ON/.test(ev) && /Engine 1 OFF/.test(ev) && /Engine 2 OFF/.test(ev) &&
            a.brakesC === null && a.seatbelts === null && swOk;
          a350Ok
            ? pass("gate feed: the iniBuilds A350's cockpit from its L:INI_ fields (AP1/AP2, A/THR, spoilers and autobrake armed, APU, chocks, seatbelts, brakes 100 → 368 °C) and the standard lights, flaps, gear and squawk; the Fenix's L:vars at 0 aren't read")
            : fail(`gate feed: A350 ${JSON.stringify({ x, gate, ev, sw })}`);
        }
        // 1.18.2: a page reloaded in cruise gets OUT/OFF from OFP Tower's summary, never over its own, never from a landed one
        {
          const T = 1_800_000_000_000;
          const st0 = { ...core.startState(), airborne: true, phase: "cruise" };
          const sum = (x) => ({ out: null, off: null, on: null, in: null, complete: false, ...x });
          const a = core.withSummaryTimes(st0, sum({ out: T - 3_600_000, off: T - 3_000_000 }), T);
          const b = core.withSummaryTimes({ ...st0, stamps: { ...st0.stamps, off: T - 2_000_000 } }, sum({ out: T - 3_600_000, off: T - 3_000_000 }), T);
          const c = core.withSummaryTimes(st0, sum({ out: T - 9e6, off: T - 8e6, on: T - 1e6 }), T);
          const d = core.withSummaryTimes(st0, sum({ out: T - 2 * 86_400_000 }), T);
          // 1.22.2: OFP Tower started mid-flight took the bounce for a take-off: a time after this page's landing isn't used
          const landed = { ...st0, stamps: { ...st0.stamps, on: T - 10_000 } };
          const e = core.withSummaryTimes(landed, sum({ out: T - 9_000, off: T - 9_000 }), T);
          // 1.22.3: ones taken before the page saw the landing are dropped once it does (the contact's own sample too)
          const took = core.withSummaryTimes({ ...st0, stamps: { ...st0.stamps, out: T - 10_000, off: T - 9_000, on: T - 10_000 } }, null, T);
          a.stamps.out === T - 3_600_000 && a.stamps.off === T - 3_000_000 && b.stamps.off === T - 2_000_000 && b.stamps.out === T - 3_600_000 && c === st0 && d.stamps.out == null && e.stamps.out == null && e.stamps.off == null && took.stamps.out == null && took.stamps.off == null
            ? pass("gate feed: a page reloaded in flight takes OUT and OFF from OFP Tower's summary; its own times win; a landed summary (maybe the last flight's), day-old times and times after the landing this page saw aren't used")
            : fail(`gate feed: summary times ${JSON.stringify([a.stamps, b.stamps, c === st0, d.stamps.out])}`);
        }
        // 1.24.9: a page loaded after the landing: at the destination, this route's landed summary is this flight
        {
          const T = 1_800_000_000_000, A = { lat: 50.033, lon: 8.571, icao: "EDDF" }, B = { lat: 39.489, lon: -0.482, icao: "LEVC" }, C = { lat: 51.47, lon: -0.46, icao: "EGLL" };
          const smp = (p, x = {}) => core.toSample({ lat: p.lat, lon: p.lon, alt: 240, gs: 0, onGround: true, engines: [false, false], parkBrake: true, ...x }, T);
          const sum = { origin: "EDDF", destination: "LEVC", flightNumber: "DLH64U", callsign: null, out: T - 172 * 6e4, off: T - 160 * 6e4, on: T - 11 * 6e4, in: T - 4 * 6e4, fpm: -290, tdSim: null, peakG: 1.2, bounces: 0, skips: 0, complete: true };
          const go = (p, ctx, x = {}, s = sum, st = core.startState()) => core.withSummaryTimes(core.step(st, smp(p, x), ctx), s, T, ctx);
          const r = go(B, { from: A, to: B });
          // the flight came after the first reading, and the aircraft was thought to be at its gate
          const late = go(B, { from: A, to: B }, {}, sum, core.step(core.startState(), smp(B), {}));
          const taxi = go(B, { from: A, to: B }, { gs: 12, engines: [true, true], parkBrake: false }, { ...sum, in: null, complete: false });
          const held = core.step(taxi, { ...smp(B, { engines: [true, true], parkBrake: false }), t: T + 5000 }, { from: A, to: B });
          const inn = core.step(taxi, { ...smp(B), t: T + 60_000 }, { from: A, to: B });
          // the next flight's gate, its way back, another route's or an old summary, a next flight begun, one seen off by this page: not this landing
          const no = [
            go(B, { from: B, to: C }), go(A, { from: A, to: B }), go(B, { from: C, to: B }), go(B, { from: A, to: B }, {}, { ...sum, on: T - 2 * 86_400_000, in: null }),
            go(B, { from: A, to: B }, {}, sum, { ...core.startState(), flights: 1 }), go(B, { from: A, to: B }, { gs: 5 }, { ...sum, in: T - 20 * 6e4 }), go({ lat: 45, lon: 4 }, { from: A, to: B }, { onGround: false, gs: 400, alt: 30_000 }),
          ];
          const ok = [r, late].every((s) => s.phase === "gate" && s.stage !== "ready" && s.stamps.on === sum.on && s.stamps.in === sum.in && s.stamps.off === sum.off && s.stamps.landingRate === -290) &&
            taxi.phase === "taxiIn" && taxi.stamps.on === sum.on && taxi.stamps.in == null && held.phase === "taxiIn" && inn.phase === "gate" && inn.stamps.in === T + 60_000 && no.every((s) => s.stamps.on == null);
          ok ? pass("gate feed: a page loaded after the landing takes it from OFP Tower's summary, parked or taxiing in; not at the next flight's gate, nor from another route's, an old one or once a next flight has begun")
            : fail(`gate feed: loaded after the landing ${JSON.stringify([r, late, taxi, held, inn].map((s) => [s.phase, s.stamps]))} | ${no.map((s) => s.stamps.on == null)}`);
        }
        // 1.18.1: the PMDG 777 (OFP Tower 1.18.0 sends its SDK figures on each sample as "pmdg")
        {
          const pm = { flt: "SVA802", crzFt: 33000, v1: 152, vr: 158, v2: 164, toFlaps: 15, vref: 142, ldgFlaps: 30, thrLim: "CLB 1", todNm: 1820.4, destNm: 2493.1, perfDone: true, flaps: 0, gearDown: false, speedbrake: 0, autobrake: 1, ap: true, at: true, lnav: true, vnav: false, mcpAlt: 33000, mcpHdg: 90, mcpSpd: 0.84, apu: false, chocks: false, fuelKg: 61234, lights: { land: false, taxi: false, strobe: true, nav: true, logo: false, wing: false, rwyTurnoff: false }, doorsAll: [1, 1], junk: { x: 1 } };
          const smp = core.toSample({ lat: 30, lon: 60, alt: 33000, gs: 520, onGround: false, beacon: true, seatbelts: false, pmdg: pm }, 1e12);
          const fenixZeros = { "L:I_FCU_AP1": 0, "L:S_FC_FLAPS": 0, "L:S_OH_EXT_LT_STROBE": 0, "TURB ENG N1:1": 88.2, "TURB ENG N1:2": 88.4, "TRANSPONDER CODE:1": 2345, "TRANSPONDER STATE:1": 4, "GEAR TOTAL PCT EXTENDED": 0 };
          const pr = dk.mergeProbe(dk.mergeProbe(null, fenixZeros), dk.pmdgProbe(smp.pmdg, smp));
          const b = dk.aircraftStatus(pr);
          const down = dk.aircraftStatus(dk.mergeProbe(pr, dk.pmdgProbe({ ...smp.pmdg, flaps: 20, gearDown: true, autobrake: 4, ap: false, lnav: false, speedbrake: 25 }, smp)));
          const ev = dk.statusEvents(b, down, 9).map((e) => e.text).sort().join(",");
          const fig = dk.pmdgFigures(pr, "CRZ", Date.UTC(2026, 11, 8, 13, 0), 520);
          const rows = dk.deckRows(fig, { arrival: "17:17", efob: 9.8, tdUtc: null, tdNm: null, fob: null, crzFl: "FL330" }).map((r) => `${r.k}=${r.v}`).join("|");
          const gnd = dk.deckRows(dk.pmdgFigures(pr, "PRE", null, 0), { arrival: null, efob: null, tdUtc: null, tdNm: null, fob: 61.2, crzFl: "FL330" }).map((r) => `${r.k}=${r.v}`).join("|");
          const pg = dk.mcduPage(1, 5, ["          lwACT RTE 1 LEGS   1/3", "swORIGIN", "lcOEJN"], true);
          const pg2 = dk.mcduPage(1, 6, ["      lwACT ECON CRZ   1/1"], true);
          const pg3 = dk.mcduPage(1, 7, ["          lwMENU"], true);
          // 1.18.2: the active waypoint from LEGS page 1 (first large magenta row; course and distance on the row above)
          const legs1 = dk.mcduPage(1, 8, ["     lwACT RTE 1 LEGS   1/3", "sw091°    174NM", "lmDEMKI        sw.832/FL350", "sw095°    62NM", "lwPAXIM        sw.832/FL350"], true);
          const legs2 = dk.mcduPage(1, 9, ["     lwACT RTE 1 LEGS   2/3", "sw095°    62NM", "lmPAXIM"], true);
          const act = dk.activeLeg777([legs1]);
          const prog = dk.mcduPage(1, 10, ["       lwPROGRESS     1/3", "swLAST     ALT   ATA   FUEL", "lgDEMKI    FL350 1302Z 45.6", "swTO        DTG  ETA   FUEL", "lmPAXIM     62  1310Z 44.9", "swDEST", "lwVGHS     1331  1840Z  9.8"], true);
          const actOk = act?.id === "DEMKI" && act.nm === 174 && dk.activeLeg777([legs2]) === null && dk.activeLeg777([pg3]) === null &&
            dk.progressEta777([prog, legs1], "VGHS")?.hhmm === "18:40" && dk.progressEta777([legs1], "VGHS") === null && dk.progressEta777([prog], "OMDB") === null;
          const ok777 =
            smp.pmdg && !("junk" in smp.pmdg) && !("doorsAll" in smp.pmdg) && smp.pmdg.lights.strobe === true &&
            b.boeing && b.ap1 === true && b.athr === true && b.lnav === true && b.vnav === false && b.ap2 === null && b.flaps === "UP" && b.gear === "up" && b.autobrake === "off" &&
            b.lights.strobe === "on" && b.lights.landing === "off" && b.lights.beacon === true && b.n1[0] === 88 && b.xpdrCode === "2345" && b.seatbelts === false &&
            down.flaps === "20" && down.gear === "down" && down.autobrake === "2" && down.speedbrake === "armed" &&
            ev === "A/P OFF,Autobrake 2,Flaps 20,Gear DOWN,LNAV OFF,Spoilers ARMED" &&
            rows === "Arrival · est=17:17Z|Fuel at arrival · est=9.8 t|Top of descent=16:30Z · 1820 nm|Levels=FL330" &&
            gnd === "V1 / VR / V2=152 / 158 / 164|Take-off=Flaps 15 · CLB 1" &&
            pg.kind === "fpln" && pg.b777 && pg2.kind === "perf" && pg3.kind === "other" && Object.keys(dk.pageFigures(pg)).length === 0 && actOk;
          ok777
            ? pass("gate feed: the PMDG 777's figures from OFP Tower: A/P, A/T, LNAV, VNAV, flaps in degrees, gear, autobrake 1–4, spoilers armed, its lights; the Fenix L:vars at 0 aren't read; pop-ups say A/P and LNAV; the Flight deck's top of descent, levels and V-speeds from its FMC; its CDU pages kept by their Boeing titles, no Airbus figures read from them; the active waypoint from LEGS page 1 (DEMKI, 174 nm); the destination's ETA from PROGRESS page 1 (VGHS 1840Z)")
            : fail(`gate feed: 777 ${JSON.stringify({ pmdg: smp.pmdg, b, down: [down.flaps, down.gear, down.autobrake, down.speedbrake], ev, rows, gnd, kinds: [pg?.kind, pg2?.kind, pg3?.kind], act })}`);
        }
        // 1.20.1: the flight computer's own top of descent (Fenix MCDU, 777 FMC), the board's estimate only without one
        {
          const t0 = Date.UTC(2026, 11, 8, 22, 40);
          const sm = { t: t0, gs: 480 };
          const fresh = dk.fmsTd(sm, "cruise", [dk.mcduPage(1, t0 - 60_000, crz)], null);
          const old = dk.fmsTd(sm, "cruise", [dk.mcduPage(1, t0 - 30 * 60_000, crz)], null);
          const fplOnly = dk.fmsTd(sm, "climb", [dk.mcduPage(1, t0 - 30 * 60_000, fpl)], null);
          const desc = dk.fmsTd(sm, "descent", [dk.mcduPage(1, t0 - 60_000, crz)], null);
          const b777 = dk.fmsTd(sm, "cruise", [dk.mcduPage(1, t0 - 60_000, crz)], { "PMDG:todNm": 300 });
          const none = dk.fmsTd(sm, "cruise", [], null);
          fresh?.fms && Math.abs(fresh.nm - 17) < 0.01 && old?.fms && Math.abs(old.nm - 120) < 0.01 && Math.abs(old.min - 15) < 0.01 && fplOnly?.fms && Math.abs(fplOnly.nm - 120) < 0.01 &&
          desc === null && b777?.nm === 300 && none === null
            ? pass("gate feed: the top of descent from the flight computer: the Fenix's PERF CRZ distance flown on since it was read (25 nm a minute ago at 480 kt: 17 nm), else its (T/D) time (22:55, 15 min: 120 nm), on F-PLN too; the 777's FMC distance; none in the descent or without pages")
            : fail(`gate feed: fmsTd ${JSON.stringify({ fresh, old, fplOnly, desc, b777, none })}`);
        }
        // pop-ups: what changed (not what was unknown before), 30 s, the newest of each kind; the look's option in links
        const evs = dk.statusEvents(a, later, 5000);
        const texts = evs.map((e) => e.text).join("|");
        const kept = dk.keepEvents(dk.keepEvents([], evs, 5000), [{ key: "flaps", text: "Flaps 2", tone: "on", t: 9000 }], 9000);
        const lk = await import(join(process.cwd(), "src/lib/board/looks.ts"));
        const popOk =
          /Flaps UP/.test(texts) && /Gear UP/.test(texts) && /Speedbrake OUT/.test(texts) && /Baro STD/.test(texts) && /Strobe AUTO/.test(texts) && !/AP1/.test(texts) && dk.statusEvents(none, a, 1).length === 0 &&
          kept.filter((e) => e.key === "flaps").length === 1 && kept.at(-1).text === "Flaps 2" &&
          dk.showEvents(kept, 9000 + 29_000).length === 1 && dk.showEvents(kept, 9000 + 31_000).length === 0 && dk.showEvents(kept, 9000).length === 3 &&
          lk.lookFrom("strip.nl").notify === "l" && lk.lookTo(lk.lookFrom("pill.nx")) === "pill.nx" && lk.lookTo(lk.lookFrom("strip")) === "strip" && lk.lookFrom("card.nl").notify === "l" && lk.lookTo(lk.lookFrom("card.nl")) === "card";
        ok && popOk
          ? pass("gate feed: the cockpit from the probe (lights, flaps, gear, speedbrake, autobrake, AP/ATHR, engines, transponder, baro, weight) and the FMS from the MCDU (INIT FUEL PRED 1.8 t/00:47, CRZ 23:21Z 2.8 t T/D 22:55 25 nm, F-PLN 181 nm), codes read as colours; a recording's probe and MCDU lines on its clock; changes for the pop-ups (30 s, the newest of each, none for the state as found), the strip's .nl/.nx")
          : fail(`gate feed: deck ${JSON.stringify({ ok, popOk, texts, kept, fi, fc, fd, ff, all, a, later, n: pages.length, rec: [rec.samples.length, rec.probes, rec.mcdu.length] })}`);
      }
      // 1.16.1: the rest of the MCDU pages, as the Fenix showed them on EETN → EKCH (15 Nov) and EKCH → BIKF (16 Nov):
      // PROG (its title is the active phase), FUEL PRED in flight, PERF TAKE OFF / CLB / APPR / GO AROUND
      {
        const dk = await import(join(process.cwd(), "src/lib/feed/deck.ts"));
        const crzProg = ["gCRUISE    wTST123", "s CRZ      OPT    REC MAX", "cFL380w    gFL380w    mFL390w", "s", "<REPORT", "s", "s  BRG /DIST", "---° /---.- sTOs c[      ]wsl", "s PREDICTIVE", "<GPS         gGPS PRIMARYw", "sREQUIRED ACCUR ESTIMATED", "sc2.0wNMl   gHIGHs     0.08NMlw"];
        const desProg = ["gDESCENT   wTST123", "s CRZ      OPT    REC MAX", "-----    -----    mFL390w", "s", "<REPORT    sVDEV= lg+4440wsFTl", "s", "s  BRG /DIST", "ssg 284° wssg/101.0wsl   sTOl cBIKF10w", "s PREDICTIVE", "<GPS         gGPS PRIMARYw", "sREQUIRED ACCUR ESTIMATED", "sc2.0wNMl   gHIGHs     0.08NMlw"];
        const fuelPred = ["FUEL PRED", "s AT        UTC      EFOB", "gEKCHw      g2040w       g2.8w", "s", "gEKAHw      ----       g1.8w", "sRTE RSV/%      ZFW/ZFWCG", "g  s0.0/0.0lw    c 54.2/w c30.4w", "sALTN /TIME     FOB", "c1.0w/----     cs4.0l/sFF+FQlw", "sFINAL/TIME      GW/   CG", "c  c1.0csc/0028clw   gs 58.2/lw gs29.3lw", "sMIN DEST FOB  EXTRA/TIME", "sc2.0wl         gs  0.8/0023lw"];
        const takeOff = ["TAKE OFF RWY g26", "s V1  FLP RETR", "c149     wF=g142w", "s VR  SLT RETR  TO SHIFT", "c149     wS=g186w   [sMl]c[  ]*w", "s V2     CLEAN  FLAPS/THS", "c149     wO=g206w    c1/DN0.1w", "sTRANS ALT   FLEX TO TEMP", "c7000w                 c68°w", "sTHR RED/ACC  ENG OUT ACC", "c 1500/1500w          cs1640lw", "s                   NEXT", "PHASE>"];
        const clb = ["gCLB", "sACT MODE", "gMANAGEDw", "s CI", "c5w           sPRED TO lc7000w", "s MANAGED", "g s250lw      g1246wg         9w", "s", "s gsEXPEDITElw g1246wg         7w", "<T/O PHASE", "sc ACTIVATEw          NEXT", "c£APPR PHASEw       PHASE>"];
        const appr = ["sDESTl     APPR", "s QNH    FLP RETR  FINAL", "c[  ]     wwF=wg138w    gILS22Lw", "s TEMP   SLT RETR   BARO", "c[ ]°     wwS=wg181w       c[ ]w", "sMAG WIND   CLEAN  RADIO", "c[ ]°/[ ] wO=g199w       c[ ]w", "sTRANS FL       LDG CONF", "csFL055lw             csCONF3l*w", "s VAPP      VLS", "sc131wl        g126w     cFULL w", "s PREV              NEXT", "<PHASE            PHASE>"];
        const ga = ["GO AROUND", "s        FLP RETR", "F=g138w", "s        SLT RETR", "S=g181w", "s           CLEAN", "O=g199w", "s", "sTHR RED/ACC  ENG OUT ACC", "c s1010l/s1010lw          cs1510lw", "s PREV", "<PHASE"];
        const P = (r, t = 1) => dk.mcduPage(1, t, r);
        const F = (r) => dk.pageFigures(P(r));
        const [cp, dp, fp, to, cl, ap, g] = [F(crzProg), F(desProg), F(fuelPred), F(takeOff), F(clb), F(appr), F(ga)];
        const kinds = [crzProg, desProg, fuelPred, takeOff, clb, appr, ga].map((r) => P(r).kind).join();
        const groundFp = F(fuelPred.map((x, i) => (i === 1 ? "s AT       TIME      EFOB" : i === 2 ? "gEKCHw      g0303w       g2.8w" : x)));
        const rowsOf = (...rs) => dk.deckRows(dk.fmsFigures(rs.map((r, i) => P(r, i + 1)))).map((r) => `${r.k}=${r.v ?? "—"}`).join("|");
        // looking at PERF APPR in the cruise isn't the approach: the phase is PROG's
        const cruise = rowsOf(crzProg, fuelPred, appr);
        const late = rowsOf(fuelPred, appr, desProg);
        const ground = rowsOf(["INIT FUEL PREDICTION £¢", "sTRIP/TIME          BLOCK", "gs  1.8l/s0047lw           c4.6w"], takeOff);
        // OFP Tower's replay flag: those samples aren't flown; a probe line during one is kept but quiet
        const L = (o) => JSON.stringify(o);
        const rp = core.parseRecording([L({ v: 2, kind: "ofp-recording", started: 1e12 }), L({ t: 1, zulu: 100, lat: 64, lon: -22, alt: 100 }), L({ t: 2, zulu: 101, lat: 64.5, lon: -22, alt: 4500, replay: true }), L({ type: "probe", zulu: 102, v: { "L:S_FC_FLAPS": 3 } }), L({ t: 3, zulu: 103, lat: 64, lon: -22, alt: 100 }), L({ type: "probe", zulu: 104, v: { "L:S_FC_FLAPS": 0 } })].join("\n"));
        const prof = (h) => core.parseRecording([L({ v: 2, kind: "ofp-recording", started: 1e12, ...h }), L({ t: 1, zulu: 100, lat: 64, lon: -22, alt: 100 })].join("\n")).profile;
        const replayOk = prof({ profile: "iniBuilds A350" }) === "iniBuilds A350" && prof({ profile: null }) === null && prof({}) === undefined && rp.samples.length === 2 && rp.samples.every((x) => x.alt < 1000) && rp.probes.length === 2 && rp.probes[0].quiet === true && !rp.probes[1].quiet;
        // EKCH → EGBB (16 Nov evening): F-PLN page B (the callsign alone as its title), CRZ's T/D far out, APPR's VAPP
        const fplB = P(["sTST123l £¢", "s         UTC  SPD/ALT", "gHON     wg 2025w g    gl lg FL120w", "s DEST    UTC  DIST  EFOB", "EGBB33  s2031l   s 45   2.6l"]);
        const crz2 = F(["gCRZ", "sACT MODE   UTC DEST wEFOBw", "gMANAGEDw   g2031w       g2.6w", "s CI", "c47w              sTOl g(T/D)w", "s MANAGED   UTC      DIST", "g s.79lw      g2007       378w"]);
        const appr2 = F(["sDESTl     APPR", "s QNH    FLP RETR  FINAL", "c[  ]     wwF=wg138w    gILS33w", "s TEMP   SLT RETR   BARO", "c[ ]°     wwS=wg181w       c[ ]w", "sMAG WIND   CLEAN  RADIO", "c115°/13  wO=g207w       c[ ]w", "sTRANS FL       LDG CONF", "csFL065lw             csCONF3l*w", "s VAPP      VLS", "sc135wl        g131w     cFULL w"]);
        const eveOk =
          fplB.kind === "fpln" && dk.pageFigures(fplB).destNm === 45 && dk.pageFigures(fplB).utcDest === "20:31" && P(["DATA INDEX", "s DEST"]).kind === "other" &&
          crz2.tdUtc === "20:07" && crz2.tdNm === 378 && crz2.managed === ".79" && crz2.costIndex === 47 && appr2.vapp === 135 && appr2.vls === 131 && appr2.approach === "ILS33";
        // 1.17.16: the A350 (no FMS pages): the board's estimates, labelled, and nothing empty shown
        const E = { arrival: "02:40", efob: 9.6, tdUtc: "02:05", tdNm: 150, fob: 41.2, crzFl: "FL360" };
        const a350 = dk.deckRows(dk.fmsFigures([]), E).map((r) => `${r.k}=${r.v}`).join("|");
        const a350Gap = dk.deckRows(dk.fmsFigures([]), { ...E, efob: null, tdUtc: null, tdNm: null }).map((r) => r.k).join("|");
        const fenixKeeps = dk.deckRows(dk.fmsFigures([P(crzProg, 1), P(fuelPred, 2)]), E).every((r) => !r.k.endsWith("· est") || r.k === "Top of descent · est" || r.k === "Arrival · est");
        const estOk =
          a350 === "Arrival · est=02:40Z|Fuel at arrival · est=9.6 t|Top of descent · est=02:05Z · 150 nm|Levels · est=FL360" &&
          a350Gap === "Arrival · est|Levels · est|Fuel on board" && fenixKeeps;
        if (!estOk) console.log("  deck est:", a350, "/", a350Gap, "/", fenixKeeps);
        const ok =
          estOk && replayOk && eveOk &&
          kinds === "prog,prog,fuelpred,perf,perf,perf,perf" && P(appr).title === "DEST APPR" &&
          cp.phase === "CRZ" && cp.crzFl === "FL380" && cp.optFl === "FL380" && cp.recMaxFl === "FL390" && cp.toFix === undefined &&
          dp.phase === "DES" && dp.crzFl === null && dp.vdev === 4440 && dp.toFix === "BIKF10" && dp.toNm === 101 &&
          fp.utcDest === "20:40" && fp.efob === 2.8 && fp.fob === 4 && fp.gw === 58.2 && fp.extra === 0.8 && groundFp.utcDest === undefined && groundFp.efob === 2.8 &&
          to.toRwy === "26" && to.v1 === 149 && to.vr === 149 && to.v2 === 149 && to.flex === 68 && to.toFlaps === "1" && to.phase === undefined &&
          cl.phase === "CLB" && cl.costIndex === 5 && cl.managed === "250" &&
          ap.approach === "ILS22L" && ap.vapp === 131 && ap.vls === 126 && ap.ldgConf === "FULL" && ap.phase === undefined && Object.keys(g).length === 0 &&
          cruise === "Arrival · FMS=20:40Z|Fuel at arrival=2.8 t|Levels=FL380 · opt FL380 · max FL390|Fuel on board=4.0 t" &&
          late === "Arrival · FMS=20:40Z|Fuel at arrival=2.8 t|Approach=ILS22L · FULL · 131 kt|Next=BIKF10 · 101 nm" &&
          ground === "Trip=1.8 t · 00:47|Block=4.6 t|V1 / VR / V2=149 / 149 / 149|Take-off=Rwy 26 · Flaps 1 · Flex 68°";
        ok
          ? pass("gate feed: PROG (CRUISE FL380/opt FL380/max FL390; DESCENT VDEV +4440, BIKF10 101 nm), FUEL PRED (20:40Z, 2.8 t, FOB 4.0, GW 58.2), TAKE OFF (149/149/149, Flex 68°, Rwy 26), CLB (CI 5, 250), APPR (ILS22L, VAPP 131); the Flight deck's figures follow the phase; the sim's replay (OFP Tower's flag) left out of a recording, its cockpit lines quiet; F-PLN page B by its callsign title")
          : fail(`gate feed: deck pages ${JSON.stringify({ eveOk, fplB: fplB.kind, crz2, appr2, replayOk, rp: [rp.samples.length, rp.probes], kinds, cp, dp, fp, groundFp, to, cl, ap, g, cruise, late, ground })}`);
      }
      // 1.13.3: the vertical speed smoothed (bumps of ±300 fpm don't twitch it), level within ±200, none on the ground
      {
        let st = core.startState();
        st = { ...st, airborne: true, phase: "climb", stage: "flying" };
        const smp = (t, vs, ground = false) => ({ t, lat: 51, lon: 0, alt: 20_000, pressAlt: 20_000, indAlt: null, gs: 400, hdg: 90, vs, onGround: ground, parkBrake: false, engines: [true, true], beacon: true, doors: null, seatbelts: true, noSmoking: null, landingRate: null, tdSim: null, hdgMag: null, fobKg: null, ffKgH: null });
        const shown = [];
        for (let i = 0; i < 40; i++) {
          st = core.step(st, smp(1e12 + i * 1000, i % 2 ? 2100 : 2700));
          if (i >= 30) shown.push(core.vsText(st.vsAvg).text);
        }
        const groundAfter = core.step(st, smp(1e12 + 41_000, 0, true)).vsAvg;
        const t = (v) => core.vsText(v)?.text;
        const ok = new Set(shown).size === 1 && shown[0] === "↑ 2,400" && t(150) === "Level" && t(-190) === "Level" && t(-1849) === "↓ 1,800" && t(null) === undefined && groundAfter === null && core.smoothVs(null, null, 900, 5) === 900 && core.smoothVs(100, 0, 1000, 120_000) === 1000;
        ok
          ? pass("gate feed: vertical speed smoothed (2,100/2,700 bumps read ↑ 2,400 steady), Level within ±200, none on the ground")
          : fail(`gate feed: vertical speed ${JSON.stringify({ shown: [...new Set(shown)], l: [t(150), t(-190), t(-1849)], groundAfter })}`);
      }
      // 1.14: the climb until level near the planned cruise level (an FL100 level-off isn't the cruise; a
      // step climb stays in it); at the gate with engines and the seatbelt sign off, or 2 min after the sign
      {
        const ctx = { cruiseFt: 36_000 };
        const smp = (t, r) => ({ t, lat: 51, lon: 0, alt: 0, pressAlt: null, indAlt: null, gs: 300, hdg: 90, vs: 0, onGround: false, parkBrake: false, engines: [true, true], beacon: true, doors: null, seatbelts: true, noSmoking: null, landingRate: null, tdSim: null, hdgMag: null, fobKg: null, ffKgH: null, ...r });
        let st = { ...core.startState(), phase: "takeoff", stage: "taxi", airborne: false, stamps: { ...core.EMPTY_STAMPS, out: 1e12 - 600_000 } };
        let t = 1e12;
        const fly = (n, r) => {
          for (let i = 0; i < n; i++) st = core.step(st, smp((t += 1000), r(i)), ctx);
          return core.viewStage(st);
        };
        const climbing = fly(60, (i) => ({ alt: 2000 + i * 40, pressAlt: 2000 + i * 40, vs: 2400 }));
        const fl100 = fly(150, () => ({ alt: 10_000, pressAlt: 10_000, vs: 0 }));
        const up = fly(120, (i) => ({ alt: 10_000 + i * 220, pressAlt: 10_000 + i * 220, vs: 2200 }));
        const atLevel = fly(90, () => ({ alt: 35_800, pressAlt: 35_800, vs: 0 }));
        const stepUp = fly(60, (i) => ({ alt: 35_800 + i * 33, pressAlt: 35_800 + i * 33, vs: 1000 }));
        const fmsSays = core.viewStage({ ...core.startState(), phase: "climb", stage: "flying", airborne: true, last: smp(t, { alt: 20_000, vs: 1500 }) }, { phase: "Cruise" });
        // after landing: rolling, then parked with the sign off
        const landed = { ...st, phase: "taxiIn", stage: "flying", stamps: { ...st.stamps, on: t } };
        const g = (r, dt = 0, from = landed) => core.step(from, smp(t + 1000 + dt, { onGround: true, gs: 0, alt: 50, ...r }), ctx);
        const beltsOn = g({ seatbelts: true });
        const offRunning = g({ seatbelts: false });
        const offShut = core.step(offRunning, smp(t + 5000, { onGround: true, gs: 0, alt: 50, seatbelts: false, engines: [false, false], parkBrake: false }), ctx);
        const offLong = core.step(offRunning, smp(t + 1000 + 121_000, { onGround: true, gs: 0, alt: 50, seatbelts: false }), ctx);
        const offShort = core.step(offRunning, smp(t + 1000 + 60_000, { onGround: true, gs: 0, alt: 50, seatbelts: false }), ctx);
        const vs = (x) => core.viewStage(x);
        const ok =
          climbing === "climb" && fl100 === "climb" && up === "climb" && atLevel === "cruise" && stepUp === "cruise" && fmsSays === "cruise" &&
          vs(beltsOn) === "approaching" && vs(offRunning) === "approaching" && vs(offShut) === "arrived" && vs(offLong) === "arrived" && vs(offShort) === "approaching" && offShut.stamps.in == null;
        ok
          ? pass("gate feed: Climb through an FL100 level-off to the cruise level, Cruise through a step climb (or when the FMS says); Arrived with engines and the sign off, or 2 min after the sign (IN still on-blocks)")
          : fail(`gate feed: stages ${JSON.stringify({ climbing, fl100, up, atLevel, stepUp, fmsSays, beltsOn: vs(beltsOn), offRunning: vs(offRunning), offShut: vs(offShut), offLong: vs(offLong), offShort: vs(offShort), in: offShut.stamps.in })}`);
      }
      // 1.14: rotations: the token both ways, the step on screen over time, a step's looks one per time round
      {
        const lk = await import(join(process.cwd(), "src/lib/board/looks.ts"));
        const tok = "line@240>g6a1.mr|g6b.mr.bn.bo@30>strip@120";
        const t = lk.turnsFrom(tok);
        const at = (s) => { const x = lk.stepAt(t, s * 1000); return `${lk.layersTo(x.ls)}`; };
        const cycle = 390;
        const ok =
          t?.length === 3 && t[1].alts.length === 2 && lk.turnsTo(t) === tok && t[1].alts[1][0].only === true &&
          at(0) === "line" && at(239) === "line" && at(240) === "g6a1.mr" && at(269) === "g6a1.mr" && at(270) === "strip" && at(cycle + 250) === "g6b.mr.bn.bo" && at(2 * cycle + 250) === "g6a1.mr" &&
          lk.stepAt(t, 250_000).from === 240_000 &&
          lk.turnsTo(lk.turnsFrom("strip~g6a1.s")) === "strip~g6a1.s" && !lk.turning(lk.turnsFrom("card")) &&
          lk.turnsFrom("line@5>strip@9999")?.map((x) => x.secs).join() === "10,1800" && lk.turnsFrom("line@60>nope@30") === null;
        ok
          ? pass(`gate feed: rotation ${tok}: the pill 4 min, the map corner 30 s (legs, then the numbers next time round), the strip 2 min; one look reads as before`)
          : fail(`gate feed: rotation ${JSON.stringify({ t: t && lk.turnsTo(t), a: [at(0), at(240), at(270), at(cycle + 250), at(2 * cycle + 250)] })}`);
      }
      // 1.13.2: "Write to my Logbook" after EWG71W EGBB→EDDL (13 Nov) had no registration and no STA. The
      // board had the flight from the Fenix's FMS (no schedule, no reg): the reg now comes from OFP Tower's
      // summary, and an FMS flight writes no STD/STA rather than when its plan first came
      {
        const lf = await import(join(process.cwd(), "src/lib/feed/logFields.ts"));
        const out = Date.UTC(2026, 10, 13, 14, 32), off = Date.UTC(2026, 10, 13, 14, 44), on = Date.UTC(2026, 10, 13, 15, 49), inn = Date.UTC(2026, 10, 13, 15, 59);
        const live = { stamps: { out, off, on, in: inn, landingRate: -708 } };
        const ap = (icao) => ({ icao });
        const fms = { source: "fms", brand: null, airline: "", flightNo: "EWG71W", callsign: "EWG71W", from: ap("EGBB"), to: ap("EDDL"), stdMs: out - 40 * 60000, block: null, types: [], reg: null, pax: null };
        const sb = { ...fms, source: "simbrief", flightNo: "EW 71", stdMs: Date.UTC(2026, 10, 13, 14, 30), block: 90, types: ["A319"], reg: "G-ABCD" };
        const sum = { origin: "EGBB", destination: "EDDL", reg: "G-ABCD", aircraft: "A319" };
        const elsewhere = { ...sum, origin: "EGKK", destination: "EICK", reg: "G-WXYZ" };
        const a = lf.logFields(fms, live, "link", null, sum);
        const b = lf.logFields(sb, live, "link", null, null);
        const c = lf.logFields(fms, live, "link", null, elsewhere);
        const d = lf.logFields(sb, live, "link", "G-TYPD", sum);
        const ok =
          a.reg === "G-ABCD" && a.type === "A319" && a.std === null && a.sta === null && a.off === "14:44" && a.landingFpm === -708 &&
          b.reg === "G-ABCD" && b.std === "14:30" && b.sta === "16:00" &&
          c.reg === null && c.type === null && d.reg === "G-TYPD" && lf.logFields(fms, { stamps: {} }, "link", null, sum) === null;
        ok
          ? pass("gate feed: a Logbook entry from an FMS flight takes OFP Tower's reg and type and writes no made-up STD/STA; a SimBrief one keeps 14:30 → 16:00")
          : fail(`gate feed: logFields ${JSON.stringify({ a, b, c: [c.reg, c.type], d: d.reg })}`);
      }
      // 1.12.2: a page opened in flight draws the line flown along the route up to where its trail starts
      {
        const r = [{ lat: 51.15, lon: -0.19 }, { lat: 50.955, lon: -1.345 }, { lat: 50.75, lon: -3.6 }, { lat: 50.1, lon: -5.67 }, { lat: 51.3, lon: -7.7 }];
        const n = (at) => core.routeBefore(r, at).length;
        n([-6.3, 50.6]) === 4 && n([-5.0, 50.3]) === 3 && n([-0.19, 51.15]) === 0 && n([-0.5, 51.1]) === 1 && core.routeBefore(null, [0, 51]).length === 0
          ? pass("gate feed: the line flown before the trail follows the route's fixes behind the aircraft")
          : fail(`gate feed: routeBefore ${n([-6.3, 50.6])} ${n([-5.0, 50.3])} ${n([-0.19, 51.15])} ${n([-0.5, 51.1])}`);
      }
      // 1.12.3: a go-around (BAW772 EICK, 11 Nov: three approaches). Climbing out of approach is a go-around,
      // the look stays approaching, level-off on the way out isn't an approach, back inbound it is; an FMS
      // landing time gone by is dropped
      {
        const eick = { lat: 51.8413, lon: -8.4911, elev: 502 };
        let st = { ...core.startState(), phase: "approach", stage: "flying", airborne: true, entered: { approach: 1 } };
        st.stamps = { ...st.stamps, off: 1e12 - 3_600_000 };
        const t0 = 1e12;
        let i = 0;
        const run = (n, r) => { for (let k = 0; k < n; k++, i++) st = core.step(st, core.toSample({ alt: 3000, gs: 150, onGround: false, seatbelts: true, engines: [true, true], ...r(k) }, t0 + i * 1000), { from: { lat: 51.15, lon: -0.19 }, to: eick, cruiseFt: 26000 }); };
        st.last = core.toSample({ lat: 51.80, lon: -8.47, alt: 1400, gs: 140, vs: -700, onGround: false, seatbelts: true }, t0 - 1000);
        run(40, (k) => ({ lat: 51.81 + k * 0.001, lon: -8.48, alt: 1400 + k * 40, vs: 2400, trk: 340, hdg: 340 }));
        const ga = { phase: st.phase, label: core.phaseLabel(st), stage: core.viewStage(st) };
        run(60, (k) => ({ lat: 51.9 + k * 0.002, lon: -8.5, alt: 2960, vs: 0, trk: 344, hdg: 344 }));
        const out = st.phase;
        run(30, (k) => ({ lat: 52.02 - k * 0.002, lon: -8.5, alt: 2960, vs: 0, trk: 175, hdg: 175 }));
        const levelIn = st.phase;
        run(40, (k) => ({ lat: 51.96 - k * 0.002, lon: -8.5, alt: 2960 - k * 12, vs: -700, trk: 175, hdg: 175 }));
        const back = st.phase;
        const t = Date.UTC(2026, 10, 11, 22, 2, 30);
        const pl = core.toPlan({ origin: "EGKK", destination: "EICK", legs: [{ id: "DECEL", lat: 51.7, lon: -8.25, eta: "21:54" }, { id: "EICK34", lat: 51.83, lon: -8.49, eta: "22:02" }, { id: "CRK", lat: 51.84, lon: -8.6, missed: true }] });
        const stale = core.fmsArrival(pl, eick, t + 10 * 60000);
        ga.phase === "climb" && ga.label === "Go-around" && ga.stage === "approaching" && out === "climb" && levelIn === "climb" && back === "approach" && core.fmsArrival(pl, eick, t) != null && stale === null && !core.wentAround(st)
          ? pass("gate feed: a go-around climbs out as Go-around (still approaching), not an approach while level (out or in), back on approach inbound on the way down; a past FMS landing time is dropped")
          : fail(`gate feed: go-around ${JSON.stringify(ga)} out ${out} level in ${levelIn} back ${back} stale ${stale}`);
      }
      {
        const txt = [JSON.stringify({ v: 2, kind: "ofp-recording", started: 1e12 }), JSON.stringify({ t: 1e12, zulu: 100, lat: 51, lon: 0, alt: 3000 }), JSON.stringify({ type: "plan", t: 1e12 + 500, zulu: 101, origin: "EGKK", destination: "EICK", legs: [{ id: "X", lat: 52, lon: 1 }] }), JSON.stringify({ t: 1e12 + 1000, zulu: 101, lat: 51.01, lon: 0, alt: 3000 })].join("\n");
        core.parseRecording(txt).samples.length === 2 ? pass("gate feed: a recording's plan lines aren't read as readings") : fail(`gate feed: plan lines ${core.parseRecording(txt).samples.length}`);
      }
      // 1.11.1: the landing is the first contact, even when a bounce has the aircraft back in the air on
      // that reading (EDDM → EGBB: −776 fpm, then a 2 s bounce, on the ground at −117)
      {
        const egbb = { lat: 52.4539, lon: -1.748, elev: 325 };
        const at = (i, r) => core.toSample({ lat: 52.45, lon: -1.70 + i * 0.0006, alt: 340, gs: 115, hdg: 330, vs: -200, onGround: false, engines: [true, true], seatbelts: true, ...r }, 1e12 + i * 1000);
        const seq = [at(0, { alt: 900, vs: -700 }), at(1, { alt: 345 }), at(2, { landingRate: -776, tdSim: -1156 }), at(3, { vs: -77 }), at(4, { onGround: true, landingRate: -117, tdSim: -220 }), at(5, { onGround: true, gs: 100 })];
        const end = core.detectAll(seq, { to: egbb }).at(-1).stamps;
        end.on === seq[2].t && end.landingRate === -776 && end.bounces === 1 && core.landingText(end) === "-776 fpm · 1 bounce"
          ? pass("gate feed: the landing is the first contact (-776 fpm), the second contact a bounce")
          : fail(`gate feed: landing ${JSON.stringify(end)}`);
        // 1.22.6: a touch-and-go (EJU9009 at LFBD: -384 fpm, 8 s on the runway, then a climb-out at +2600 fpm)
        // clears the landing: flying again, a go-around counted, and the next contact (Tower's n:2) is the landing
        {
          const tg = [at(0, { alt: 900, vs: -700 }), at(1, { alt: 345 }), at(2, { onGround: true, landingRate: -384, touchdowns: [{ n: 1, landingRate: -384 }] })];
          for (let i = 3; i < 11; i++) tg.push(at(i, { onGround: true, gs: 120, vs: 0, alt: 325 }));
          for (let i = 11; i < 25; i++) tg.push(at(i, { alt: 345 + (i - 11) * 43, vs: 2600 }));
          const mid = core.detectAll(tg, { to: egbb }).at(-1);
          const land = [...tg, at(25, { alt: 400, vs: -600 }), at(26, { onGround: true, landingRate: -152, touchdowns: [{ n: 2, landingRate: -152 }] }), at(27, { onGround: true, gs: 100 })];
          const fin = core.detectAll(land, { to: egbb }).at(-1);
          const bounce = core.detectAll(seq, { to: egbb }).at(-1);
          mid.stamps.on == null && mid.goArounds === 1 && mid.goAroundAt === tg[18].t && mid.phase === "climb" && core.phaseLabel(mid) === "Go-around" &&
          fin.stamps.on === land[26].t && fin.stamps.landingRate === -152 && !fin.stamps.bounces && fin.goArounds === 1 && !bounce.goArounds
            ? pass("gate feed: a touch-and-go clears the landing (a go-around, flying again), the next contact is the landing; a bounce isn't one")
            : fail(`gate feed: touch-and-go mid ${JSON.stringify({ on: mid.stamps.on, ga: mid.goArounds, at: mid.goAroundAt, want: tg[18].t, phase: mid.phase })} fin ${JSON.stringify(fin.stamps)} bounce ga ${bounce.goArounds}`);
        }
        // 1.22.8: IDENT from OFP Tower's xpdr.ident; VATSIM names a frequency's station; the Cinematic scene's gradient in its token
        {
          const vs = await import(join(process.cwd(), "src/lib/feed/vatsimStations.ts"));
          const lk = await import(join(process.cwd(), "src/lib/board/looks.ts"));
          const on = core.toSample({ lat: 51, lon: 0, alt: 3000, xpdr: { mode: "ALT", code: "7000", ident: true } }, 1e12);
          const none = core.toSample({ lat: 51, lon: 0, alt: 3000, xpdr: { mode: "ALT", code: "7000" } }, 1e12);
          const vat = { controllers: [{ callsign: "EGPX_CTR", frequency: "135.525" }, { callsign: "ENBR_APP", frequency: "121.200" }, { callsign: "EGPH_APP", frequency: "121.200" }, { callsign: "EGPH_OBS", frequency: "199.998" }], atis: [{ callsign: "EGPH_ATIS", frequency: "131.355" }] };
          const c = lk.lookFrom("cinematic.d60");
          // 1.24.8: by the transmitters, the nearest that can be heard; far away, no position or no transmitters: no name
          const tx = (callsign, mhz, ...at) => ({ callsign, transceivers: at.map(([latDeg, lonDeg]) => ({ frequency: Math.round(mhz * 1e6) + 7, latDeg, lonDeg, heightMslM: 100 })) });
          const sites = vs.sitesFrom([tx("EGPX_CTR", 135.525, [55.9, -3.4]), tx("EGPH_APP", 121.2, [55.95, -3.36]), tx("ENBR_APP", 121.2, [60.3, 5.2]), tx("EGPH_ATIS", 131.355, [55.95, -3.36]), tx("LECB_RN_CTR", 119.665, [41.3, 2.0], [39.5, 2.9], [38.3, -0.6]), tx("UNKL_GND", 121.9, [56.2, 92.5]), tx("LIRF_E_GND", 121.9, [41.8, 12.3]), tx("LFFF_CTR", 121.5, [41, 0]), { callsign: 5 }, null]);
          const air = { controllers: [["LECB_RN_CTR", "119.665"], ["UNKL_GND", "121.900"], ["LIRF_E_GND", "121.900"], ["ZZZZ_CTR", "130.100"], ["LFFF_CTR", "128.000"]].map(([callsign, frequency]) => ({ callsign, frequency })), atis: [] };
          const on1 = (f, lat, lon, alt = 37_000, d = air, home = ["EDDF", "LEVC"]) => vs.vatsimStation(d, f, home, { lat, lon, alt }, sites);
          const range =
            on1("119.665", 41, 0) === "LECB RN CTR" && on1("119.665", 50, 8.5) === null && on1("119.665", 41, -3, 500) === null &&
            on1("121.900", 41.81, 12.31, 20) === "LIRF E GND" && on1("121.900", 56.21, 92.51, 20) === "UNKL GND" && on1("121.900", 41, 0) === null &&
            on1("130.100", 41, 0) === null && on1("128.000", 41, 0) === null && vs.vatsimStation(air, "119.665", ["EDDF"], null, sites) === null && vs.vatsimStation(air, "119.665", ["LECB"]) === "LECB RN CTR" &&
            on1("121.200", 55.9, -3.4, 3000, vat) === "EGPH APP" && on1("121.200", 60.2, 5, 3000, vat) === "ENBR APP" &&
            vs.sitesWanted(air, "130.100", [], sites).join() === "ZZZZ_CTR" && !vs.sitesWanted(air, "119.665", [], sites).length && !vs.sitesWanted(air, "119.665", ["LECB"], null).length && !vs.sitesWanted(air, "121.500", [], null).length;
          range ? pass("gate feed: a VATSIM station en route is named by its transmitters: the nearest in range, none when only a far one has the frequency") : fail(`gate feed: station by range ${JSON.stringify([on1("119.665", 41, 0), on1("119.665", 50, 8.5), on1("121.900", 41.81, 12.31, 20), on1("121.900", 41, 0), on1("121.200", 60.2, 5, 3000, vat)])}`);
          const at = { lat: 55.9, lon: -3.4, alt: 5000 };
          const ok =
            on.xpdrIdent === true && none.xpdrIdent == null &&
            vs.vatsimStation(vat, "135.525", [], at, sites) === "EGPX CTR" && vs.vatsimStation(vat, "135.525") === null && vs.vatsimStation(vat, "121.200", ["EGPH", "LFBO"]) === "EGPH APP" && vs.vatsimStation(vat, "131.355", [], at, sites) === "EGPH ATIS" &&
            vs.vatsimStation(vat, "118.000") === null && vs.vatsimStation(vat, "121.500") === null && vs.vatsimStation(null, "135.525") === null &&
            c?.dark === 60 && lk.lookTo(c) === "cinematic.d60" && lk.lookTo(lk.lookFrom("cinematic")) === "cinematic" && lk.overSim([c]) &&
            // 1.22.9–1.22.11: the HUD's other sources and options read back as written; the traffic looks' "flap" stays their style
            ["tower", "ecam", "showcase.top", "hud.flap.mapbr", "hud.map", "inset", "inset.maptr", "inset.mapbr"].every((x) => lk.lookTo(lk.lookFrom(x)) === x) &&
            lk.lookFrom("fids.flap").style === "flap" && !lk.lookFrom("fids.flap").flap && lk.lookFrom("hud.flap").flap === true && lk.lookFrom("hud.map").map === "tl";
          ok ? pass("gate feed: IDENT from xpdr.ident (unlit when not sent); VATSIM names a frequency (departure/destination first, none: no name); the Cinematic gradient in its token")
            : fail(`gate feed: ident ${on.xpdrIdent}/${none.xpdrIdent} vatsim ${vs.vatsimStation(vat, "135.525")}|${vs.vatsimStation(vat, "121.200", ["EGPH"])} cine ${JSON.stringify(c)} ${c && lk.lookTo(c)}`);
        }
        // 1.22.13: the HUD's settings: short form round trip, defaults, junk ignored, a later switch undoing an earlier one, the summary
        {
          const hp = await import(join(process.cwd(), "src/lib/board/hudPrefs.ts"));
          const pr = hp.hudPrefsFrom("-next,-wind,+flap,+map,map=tr,l=k,m=i,d=60,-m_cruise,+next,junk,-nope");
          const back = hp.hudPrefsTo(pr);
          const ok =
            back === "-wind,-m_cruise,+flap,+map,l=k,m=i,map=tr,d=60" && hp.hudOn(pr, "next") && !hp.hudOn(pr, "wind") && hp.hudOn(pr, "flap") && !hp.hudOn(pr, "still") &&
            hp.hudPrefsTo(hp.hudPrefsFrom("")) === "" && hp.hudPrefsTo(hp.hudPrefsFrom("+next,-flap,l=g,m=h,map=tl,d=40")) === "" &&
            hp.hudSummary(hp.hudPrefsFrom("-next,-dis")) === "top bar 6/8 · ticker 8/8 · signs 9/9 · lights on · pop-ups on · flap off · map off";
          ok ? pass("gate feed: the HUD's settings read back short, ignore junk, a later switch undoes an earlier one, and sum up")
            : fail(`gate feed: hud prefs ${back} sum ${hp.hudSummary(hp.hudPrefsFrom("-next,-dis"))}`);
        }
        // 1.17.19: a skip isn't a bounce (BAW393 at EGLL 27R: -267 fpm, the wheels up a few inches for
        // under 2 s, then -19). OFP Tower sends it as "skips", and the screens say "skipped"
        const lhr = { lat: 51.4775, lon: -0.4614, elev: 83 };
        const hop = (i, r) => core.toSample({ lat: 51.4775, lon: -0.50 + i * 0.0006, alt: 90, gs: 135, hdg: 270, vs: -200, onGround: true, engines: [true, true], seatbelts: true, ...r }, 1e12 + i * 1000);
        const skipSeq = [hop(0, { alt: 300, vs: -700, onGround: false }), hop(1, { touchdowns: [{ n: 1, bounce: false, landingRate: -267 }], landingRate: -267 }), hop(2, { onGround: false, vs: -19 }), hop(3, { skips: 1 }), hop(4, { gs: 100 })];
        const sk = core.detectAll(skipSeq, { to: lhr }).at(-1).stamps;
        const bothSeq = [...skipSeq.slice(0, 4), hop(4, { touchdowns: [{ n: 2, bounce: true, landingRate: -90 }], landingRate: -90 })];
        const both = core.detectAll(bothSeq, { to: lhr }).at(-1).stamps;
        const sumSk = core.toSummary({ type: "summary", times: { off: 1e12 - 3_600_000, on: 1e12 + 1000 }, landing: { fpm: -267, bounces: 0, skips: 1 } }, 1e12 + 60_000);
        sk.landingRate === -267 && !sk.bounces && sk.skips === 1 && core.landingText(sk) === "-267 fpm · skipped" &&
        both.bounces === 1 && core.landingText(both) === "-267 fpm · 1 bounce" && sumSk?.skips === 1 && sumSk?.bounces === 0 &&
        core.afterContact(0, 1) === " · skipped" && core.afterContact(2, 1) === " · 2 bounces" && core.afterContact(null, null) === ""
          ? pass("gate feed: a skip after touchdown isn't a bounce: \"-267 fpm · skipped\"; a real bounce still says \"1 bounce\"")
          : fail(`gate feed: skip ${JSON.stringify(sk)} ${core.landingText(sk)} both ${core.landingText(both)} summary ${JSON.stringify(sumSk && [sumSk.bounces, sumSk.skips])}`);
        const desc = (belts) => core.viewStage({ ...core.startState(), phase: "descent", stage: "flying", airborne: true, cruised: true, last: at(0, { alt: 8000, vs: -1500, seatbelts: belts }) });
        desc(true) === "approaching" && desc(false) === "cruise" && desc(null) === "approaching"
          ? pass("gate feed: approaching below FL100 on the way down only with the seatbelt sign on (unknown counts as on)")
          : fail(`gate feed: approaching with belts ${desc(true)} ${desc(false)} ${desc(null)}`);
      }
      // 1.11.2: no 0,0 points (the sim loading, an FMS entry not resolved yet); the equator and the prime meridian stay
      {
        const pl = core.toPlan({ origin: "EDDM", destination: "EGBB", legs: [{ id: "EDDM", lat: 0, lon: 0 }, { id: "LIM", lat: 0.00001, lon: -0.00002 }, { id: "GRW", lat: 51.48, lon: 0 }, { id: "EQ", lat: 0, lon: 30 }] });
        const s0 = core.toSample({ lat: 0, lon: 0, alt: 0 }, 1);
        pl?.legs.map((l) => l.id).join(",") === "GRW,EQ" && s0 === null && core.toSample({ lat: 51.48, lon: 0, alt: 0 }, 1) !== null
          ? pass("gate feed: plan legs and readings at 0,0 are dropped (real points on 0° kept)")
          : fail(`gate feed: null island ${JSON.stringify(pl?.legs.map((l) => l.id))} ${JSON.stringify(s0)}`);
      }
      const changes = states.filter((x, i) => i && x.phase !== states[i - 1].phase).length;
      changes === seen.length - 1 ? pass(`gate feed: each phase entered once, no flicker in the turbulence (${changes} changes)`) : fail(`gate feed: ${changes} phase changes for ${seen.length} phases`);
      const tdLine = rec.samples.findIndex((x) => x.tdSim != null);
      end.stamps.out == null && end.stamps.off == null ? pass("gate feed: no OUT or OFF for a recording that starts in the air") : fail(`gate feed: stamps ${JSON.stringify(end.stamps)}`);
      end.stamps.on === rec.samples[tdLine]?.t && end.stamps.landingRate === rec.samples[tdLine].tdSim && end.stamps.landingRate < 0
        ? pass(`gate feed: ON stamped at touchdown, ${end.stamps.landingRate} fpm (v1: the sim's latched rate)`)
        : fail(`gate feed: ON ${JSON.stringify(end.stamps)} td line ${tdLine}`);
      end.phase === "gate" && end.stage === "arrived" && end.stamps.in > end.stamps.on ? pass(`gate feed: at the gate, IN ${Math.round((end.stamps.in - end.stamps.on) / 60000)} min after ON`) : fail(`gate feed: end ${end.phase} ${JSON.stringify(end.stamps)}`);
      // a departure: SYNTHETIC (no departure recorded yet), built from the real JFK stand position
      // and heading; for these checks only, never shown in a screenshot. Doors and beacon as the
      // Fenix showed them, a pushback tail first at 3 kt, a stop for the tug, taxi nose first at
      // 15 kt, a take-off roll, wheels off, a climb.
      const dep = [];
      let p0 = { lat: 40.644552, lon: -73.775303 };
      const hdg = 299.8;
      let t = Date.UTC(2026, 10, 10, 21, 0, 0);
      const move = (kt, track) => {
        const nm = kt / 3600;
        p0 = { lat: p0.lat + (nm * Math.cos((track * Math.PI) / 180)) / 60, lon: p0.lon + (nm * Math.sin((track * Math.PI) / 180)) / (60 * Math.cos((p0.lat * Math.PI) / 180)) };
      };
      const add = (n, o) => {
        for (let i = 0; i < n; i++) {
          t += 1000;
          if (o.gs) move(o.gs, o.track ?? o.hdg ?? hdg);
          dep.push({ t, ...p0, alt: o.alt ?? 20, gs: o.gs ?? 0, hdg: o.hdg ?? hdg, vs: o.vs ?? 0, onGround: o.onGround ?? true, parkBrake: o.brake ?? false, engines: o.eng ?? [false, false], beacon: o.beacon ?? false, doors: o.doors ?? [0, 0, 0, 0], seatbelts: true, noSmoking: "auto", landingRate: null, tdSim: null });
        }
      };
      add(10, { doors: [100, 0, 0, 100], brake: true });
      add(10, { brake: true, beacon: true });
      add(30, { gs: 3, track: (hdg + 180) % 360, beacon: true, eng: [true, false] });
      add(20, { beacon: true, eng: [true, true], brake: true });
      add(60, { gs: 15, beacon: true, eng: [true, true] });
      add(25, { gs: 0, beacon: true, eng: [true, true] });
      for (let k = 6; k <= 150; k += 6) add(1, { gs: k, beacon: true, eng: [true, true] });
      add(40, { gs: 160, alt: 20, vs: 2000, onGround: false, beacon: true, eng: [true, true] });
      for (const [i, x] of dep.entries()) if (!x.onGround) x.alt = 20 + (i - dep.findIndex((d) => !d.onGround)) * 33;
      const ds = core.detectAll(dep, { from: { ...jfk } });
      const dseen = [...new Set(ds.map((x) => x.phase))];
      const dend = ds.at(-1).stamps;
      const firstMove = dep.findIndex((x) => x.gs >= 1);
      const firstAir = dep.findIndex((x) => !x.onGround);
      dseen.join(" ") === "boarding doorsClosed pushback taxi takeoff climb" && dend.out === dep[firstMove].t && dend.off === dep[firstAir].t
        ? pass(`gate feed: departure (synthetic) ${dseen.join(" → ")}, OUT at the first push, OFF at wheels off`)
        : fail(`gate feed: departure ${dseen.join(" → ")} ${JSON.stringify(dend)}`);
      const power = core.detectAll(dep.slice(10, 50).map((x) => ({ ...x, gs: x.gs ? 8 : 0, hdg: (hdg + 180) % 360 })));
      power.find((x) => x.stamps.out)?.phase === "taxi" ? pass("gate feed: driving off a stand nose first is taxiing, not a pushback") : fail(`gate feed: power-out ${power.map((x) => x.phase).join(",")}`);

      // rehearsing another route: the recording is laid along that flight's line (VKO → IST here)
      const VKO = { lat: 55.5915, lon: 37.2615 };
      const IST = { lat: 41.2753, lon: 28.7519 };
      const fit = core.fitToRoute(rec.samples, VKO, IST);
      const line = core.distNm(VKO, IST);
      const offLine = Math.max(...fit.map((x) => core.distNm(VKO, x) + core.distNm(x, IST) - line));
      const fitPhases = [...new Set(core.detectAll(fit, { from: VKO, to: IST }).map((x) => x.phase))].join(" ");
      offLine < 0.5 && core.distNm(fit.at(-1), IST) < 0.5 && fitPhases === seen.join(" ") && core.fitToRoute(rec.samples, clt, jfk) === rec.samples
        ? pass("gate feed: a recording rehearsed on another route stays on its line and ends at its destination; on its own route it plays as recorded")
        : fail(`gate feed: fit off-line ${offLine} end ${core.distNm(fit.at(-1), IST)} phases ${fitPhases}`);

      // recorder v2 (Fenix profile), parked at the gate with the doors open: the cabin fields come through
      const v2 = core.parseRecording(readFileSync("public/recordings/kjfk-gate-v2.jsonl", "utf8"));
      const g = v2.samples[0];
      const gs = core.detectAll(v2.samples).at(-1);
      v2.version === 2 && g.parkBrake === false && g.seatbelts === false && g.noSmoking === "off" && g.landingRate === null && gs.phase === "boarding" && gs.stamps.out == null
        ? pass("gate feed: a v2 recording reads the parking brake and cabin signs; parked with doors open is boarding")
        : fail(`gate feed: v2 ${JSON.stringify(g)} ${gs.phase}`);
    }

    // the screen: nothing leaves the machine (VATSIM answered here), and without a feed it is the clock as in 1.8
    const gq = `f=${encodeURIComponent("RYR:RYR658:EBBR-EIDW:1234567")}&in=30&screen=1`;
    const screen = async (extra, vatsim, until) => {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
      await ctx.addInitScript(SEED);
      const asked = [];
      await ctx.route(/vatsim\.net/, (r) => (asked.push(r.request().url()), r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ pilots: vatsim ?? [] }) })));
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${base}/board?tab=gate&${gq}${extra}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".gs-status b");
      if (until) await page.waitForFunction((re) => new RegExp(re, "i").test(document.querySelector(".gs-status")?.textContent ?? ""), until, { timeout: 15_000 }).catch(() => {});
      else await page.waitForTimeout(1000);
      const st = (await page.locator(".gs-status").innerText()).replace(/\s+/g, " ");
      const now = await page.locator(".gs-steps li.is-now").count();
      await ctx.close();
      return { st, now, asked, errors };
    };
    const clock = await screen("");
    const junk = await screen("&feed=replay&rec=https://example.com/x.jsonl");
    const noLink = await screen("&feed=link");
    const offline = await screen("&feed=vatsim&who=RYR7FE");
    // (minutes ignored: a minute can tick over between the four pages)
    const same = (x) => x.st.replace(/\d+/g, "#") === clock.st.replace(/\d+/g, "#");
    /BOARDING/i.test(clock.st) && same(junk) && same(noLink) && same(offline)
      ? pass("gate feed: no feed, a bad feed, OFP Tower not running and a pilot not online all leave the clock screen as it was")
      : fail(`gate feed: clock ${clock.st} | junk ${junk.st} | link ${noLink.st} | offline ${offline.st}`);
    clock.asked.length === 0 && offline.asked.every((u) => u === "https://data.vatsim.net/v3/vatsim-data.json") && offline.asked.length >= 1
      ? pass("gate feed: VATSIM is only read (the public data file), and only when asked for")
      : fail(`gate feed: requests ${JSON.stringify([clock.asked, offline.asked])}`);
    // the recorded flight replayed on the screen (240× sim speed: the whole flight in about 21 s)
    if (existsSync(REC)) {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
      await ctx.addInitScript(SEED);
      const page = await ctx.newPage();
      await page.goto(`${base}/board?tab=gate&${gq}&feed=replay&rec=/recordings/kclt-kjfk.jsonl&rate=240`, { waitUntil: "networkidle" });
      await page.waitForSelector(".gs-status b");
      const first = (await page.locator(".gs-status").innerText()).replace(/\s+/g, " ");
      await page.waitForFunction(() => /AT THE GATE/i.test(document.querySelector(".gs-status")?.textContent ?? ""), null, { timeout: 60_000 }).catch(() => {});
      const last = (await page.locator(".gs-status").innerText()).replace(/\s+/g, " ");
      /CLIMBING|CRUISING/i.test(first) && /FL\d{3}/.test(first) && /AT THE GATE/i.test(last) && /−?-?489 fpm/.test(last)
        ? pass(`gate feed: the recorded flight replays on the screen (${first} … ${last})`)
        : fail(`gate feed: replay ${first} … ${last}`);
      await ctx.close();
    }
    // a replay URL on another route (THY2MH VKO → IST, as in the owner's OBS test): the aircraft flies that route
    {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
      await ctx.addInitScript(SEED);
      const page = await ctx.newPage();
      await page.goto(`${base}/board?tab=gate&f=${encodeURIComponent("THY:THYTHY2MH:UUWW-LTFM:123456")}&screen=1&view=map&feed=replay&rec=/recordings/kclt-kjfk.jsonl&at=20`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => /CRUIS|CLIMB|DESCEND/i.test(document.querySelector(".gv-status")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
      const toGo = Number(((await page.locator(".gv-tile", { hasText: "To go" }).innerText().catch(() => "")).match(/[\d,]+/)?.[0] ?? "NaN").replace(/,/g, ""));
      const plane = await page.locator(".gm-plane").count();
      toGo > 0 && toGo < 950 && plane === 1 ? pass(`gate feed: a replay URL on another route flies that route (${toGo} nm to go, aircraft on the map)`) : fail(`gate feed: replay on another route ${toGo} nm, plane ${plane}`);
      await ctx.close();
    }
    // a pilot online: the first reading of the recorded flight, as VATSIM would list it
    const pilot = { cid: 1000000, callsign: "RYR7FE", latitude: 34.195541, longitude: -80.70894, altitude: 28404, groundspeed: 463, heading: 346, last_updated: "2026-11-10T18:48:22Z" };
    const online = await screen("&feed=vatsim&who=RYR7FE", [pilot], "CRUISING");
    /CRUISING/i.test(online.st) && online.errors.length === 0
      ? pass(`gate feed: VATSIM pilot online drives the screen, joined at cruise it says cruising (${online.st})`)
      : fail(`gate feed: online ${online.st} ${online.errors.join(" ")}`);
  });

  await section("sim loading", async () => {
    // 1.17.18: OFP Tower started while MSFS loads (2026-11-30, EDDF → EIDW): the sim's loading spot
    // (0°N 90°E in MSFS 2024), the aircraft appearing at the gate and settling (off the ground and back
    // at 0 kt, with touchdowns) made a take-off and a landing at the gate before the flight began
    const core = await import(join(process.cwd(), "src/lib/feed/core.ts"));
    const spots = [[-0.0, 90.000323], [0, 0], [0.0004, -90], [0, 180], [0, -180]];
    const real = [[50.047, 8.571], [0, 9.5], [0.01, 90]];
    spots.every(([a, b]) => !core.realPos(a, b)) && real.every(([a, b]) => core.realPos(a, b))
      ? pass("sim loading: the sim's loading spots (0°N at 0, 90°E/W, 180) aren't positions, real ones near them are")
      : fail(`sim loading: realPos ${JSON.stringify(spots.map(([a, b]) => core.realPos(a, b)))} ${JSON.stringify(real.map(([a, b]) => core.realPos(a, b)))}`);
    const T0 = 1_800_000_000_000;
    const s = (i, kw = {}) => ({ lat: 50.047, lon: 8.571, alt: 352, gs: 0, vs: 0, onGround: true, engines: [false, false], fobKg: 8400, ...kw, _t: T0 + i * 1000 });
    const spot = { lat: -0.0, lon: 90.000323 };
    const raw = [s(0, spot), s(1, { ...spot, onGround: false }), s(2, { ...spot, onGround: false }),
      s(3, { touchdowns: [{ n: 1, landingRate: 0 }], landingRate: 0 }), s(4, { onGround: false }), s(5, { touchdowns: [{ n: 2, landingRate: 0 }], landingRate: 0 })];
    for (let i = 6; i < 200; i++) raw.push(s(i));
    for (let i = 0; i < 60; i++) raw.push(s(200 + i, { gs: 10, lat: 50.047 - i * 0.0001, engines: [true, true] }));
    raw.push(s(260, { gs: 150, lat: 50.04, engines: [true, true] }));
    for (let i = 0; i < 300; i++) raw.push(s(261 + i, { gs: 300, lat: 50.04 + i * 0.001, alt: 10000, onGround: false, vs: 1500, engines: [true, true] }));
    raw.push(s(561, { gs: 130, lat: 50.34, engines: [true, true], touchdowns: [{ n: 1, landingRate: -150 }], landingRate: -150 }));
    for (let i = 0; i < 150; i++) raw.push(s(562 + i, { gs: Math.max(0, 100 - i), lat: 50.34 + i * 0.0002, engines: [true, true] }));
    let st = core.startState();
    let kept = 0;
    let firstOn = null;
    for (const r of raw) {
      const x = core.toSample(r, r._t);
      if (!x) continue;
      kept++;
      st = core.step(st, x, {});
      firstOn ??= st.stamps.on;
    }
    const k = st.stamps;
    kept === raw.length - 3 && k.out === T0 + 200_000 && k.off === T0 + 261_000 && firstOn === T0 + 561_000 && k.landingRate === -150 && !k.bounces
      ? pass("sim loading: the loading spot and the settle at the gate aren't a flight; out, off, on and the landing (-150 fpm, no bounce) are the real ones")
      : fail(`sim loading: kept ${kept}/${raw.length} first on ${firstOn} stamps ${JSON.stringify(k)}`);
    // an OFP Tower before 1.17.17: its summary has the settle as the landing, before off-blocks
    const sum = core.toSummary({ type: "summary", times: { out: T0 + 200_000, on: T0 + 5000 }, landing: { fpm: 0, bounces: 1 } }, T0 + 210_000);
    const good = core.toSummary({ type: "summary", times: { out: T0 + 200_000, off: T0 + 261_000, on: T0 + 561_000 }, landing: { fpm: -150, bounces: 0 } }, T0 + 600_000);
    const air = core.toSummary({ type: "summary", times: { on: T0 + 561_000 }, landing: { fpm: -150 } }, T0 + 600_000);
    sum?.on == null && sum?.fpm == null && sum?.bounces == null && good?.on === T0 + 561_000 && good?.fpm === -150 && air?.on === T0 + 561_000 && air?.fpm === -150
      ? pass("sim loading: OFP Tower's landing before off-blocks is dropped with its figures; a real one, or one joined in the air, stays")
      : fail(`sim loading: summary ${JSON.stringify([sum?.on, sum?.fpm, sum?.bounces, good?.on, good?.fpm, air?.on, air?.fpm])}`);
    const zs = (ms) => (ms % 86_400_000) / 1000;
    const tr = core.toTrack({ type: "track", points: [[zs(T0), -0.0, 90.000323, 228], [zs(T0 + 3000), 50.047, 8.571, 352]] }, T0 + 10_000);
    tr.length === 1 && tr[0].lat === 50.047 ? pass("sim loading: OFP Tower's backlog leaves the loading spot off the trail") : fail(`sim loading: track ${JSON.stringify(tr)}`);
  });

  /* ---------- 1.9 B: the gate screen's views, driven by the recorded flight ---------- */
  await section("gate views", async () => {
    // the flight is the owner's recorded KCLT → KJFK (Fenix A321, HB-IOO); there is no OFP for it,
    // so SimBrief is answered here with its ends, type and registration (schedule illustrative)
    const OFP = {
      fetch: { status: "Success" },
      general: { icao_airline: "", flight_number: "", initial_altitude: "39000", gc_distance: "471" },
      atc: { callsign: "HBIOO" },
      origin: { icao_code: "KCLT", pos_lat: "35.214", pos_long: "-80.943", name: "CHARLOTTE/DOUGLAS INTL", plan_rwy: "36C" },
      destination: { icao_code: "KJFK", pos_lat: "40.640", pos_long: "-73.779", name: "JOHN F KENNEDY INTL" },
      times: { sched_out: "2026-11-10T18:15:00Z", est_out: "2026-11-10T18:15:00Z", sched_block: "01:50:00", taxi_out: "00:15:00" },
      aircraft: { icaocode: "A321", name: "A321-211", reg: "HB-IOO" },
      params: { time_generated: "2026-11-10T17:30:00Z" },
      // the route, fix by fix (illustrative points on the line), for the route panel (G3d). 1.17.3: as json=v2
      // gives it, the list itself (the older { fix: [...] } shape still reads)
      navlog: [
        { ident: "TOC", type: "ltlg", pos_lat: "36.0", pos_long: "-79.9" },
        ...[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((k, i) => ({ ident: `FIX${i + 1}`, type: "wpt", via_airway: i < 3 ? "J75" : "DCT", pos_lat: String(35.214 + (40.64 - 35.214) * k), pos_long: String(-80.943 + (-73.779 + 80.943) * k) })),
        { ident: "KJFK", type: "apt", pos_lat: "40.640", pos_long: "-73.779" },
      ],
    };
    const views = ["full", "map", "route", "frame", "mapwin", "corner", "strip", "card", "pill", "line", "g6a1", "g6a2", "g6a3", "g6b", "g7a1", "g7a2", "g7a3", "g7b"];
    const open1 = async (view, { at = 20, width = 1920, height = 1080, until = "CRUIS" } = {}) => {
      const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
      await ctx.addInitScript(SEED);
      await ctx.addInitScript(() => {
        window.__cls = 0;
        window.__shifts = [];
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) if (!e.hadRecentInput) (window.__cls += e.value), window.__shifts.push({ v: +e.value.toFixed(3), src: (e.sources ?? []).map((x) => x.node?.className?.baseVal ?? x.node?.className ?? x.node?.nodeName) });
        }).observe({ type: "layout-shift", buffered: true });
      });
      await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=replay&rec=/recordings/kclt-kjfk.jsonl&at=${at}&view=${view}`, { waitUntil: "networkidle" });
      await page.waitForFunction((re) => new RegExp(re, "i").test(document.querySelector(".gs-frame")?.textContent ?? ""), until, { timeout: 20_000 }).catch(() => {});
      // the readings keep coming: measure from here (CLS of the screen settling, not of arriving)
      await page.evaluate(() => ((window.__cls = 0), (window.__shifts = [])));
      await page.waitForTimeout(3000);
      return { ctx, page, errors };
    };
    for (const view of views) {
      for (const [w, h] of [
        [1920, 1080],
        [390, 844],
      ]) {
        const o = await open1(view, { width: w, height: h });
        const txt = (await o.page.locator(".gs-frame").innerText()).replace(/\s+/g, " ");
        (view === "pill" ? /CLT → JFK · \d+ min to go/ : view === "line" ? /CLT → JFK · \d+ min to go Cruising/i : /CRUIS/i).test(txt) ? pass(`gate view ${view} ${w}: shows the recorded flight cruising`) : fail(`gate view ${view} ${w}: ${txt.slice(0, 160)}`);
        await checkPage(`gate view ${view} ${w}`, o.page, o.errors);
        if (view !== "full") {
          const clear = await o.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
          const over = !["map", "route"].includes(view);
          over === (clear === "rgba(0, 0, 0, 0)") ? pass(`gate view ${view} ${w}: ${over ? "transparent around its panels" : "a full screen"}`) : fail(`gate view ${view} ${w}: body ${clear}`);
        }
        if (view === "route" && w === 1920) {
          // the SimBrief route: the fix just passed (no TOC, no airport) and the next three, with distances and times
          const rows = await o.page.locator(".gv-route li").allTextContents();
          const next = rows.filter((r) => /nm/.test(r));
          rows.length === 4 && /^FIX\d/.test(rows[0]) && next.length === 3 && next.every((r) => /^FIX\d.*\d+ nm\d{2}:\d{2}Z$/.test(r)) && !rows.some((r) => /TOC|KJFK/.test(r))
            ? pass(`gate view route: the fix passed and the next three from the OFP (${rows.join(" / ")})`)
            : fail(`gate view route: ${JSON.stringify(rows)}`);
        }
        await shot(o.page, `gate-${view}-${w}`);
        await o.ctx.close();
      }
    }
    // 1.12 looks: a token per look (size, corner, flip back sides, timings), layers with ~
    {
      const lk = await import(join(process.cwd(), "src/lib/board/looks.ts"));
      const g = lk.lookFrom("g6b.l.tl.bnr.e240.h30");
      const two = lk.layersFrom("strip~g6a1.s");
      g && g.size === "l" && g.pos === "tl" && g.backs.join() === "numbers,route" && g.every === 240 && g.hold === 30 && lk.lookTo(g) === "g6b.l.tl.bnr.e240.h30" && lk.lookTo(lk.lookFrom("card")) === "card" && two?.length === 2 && two[1].size === "s" && lk.lookFrom("nope") === null && lk.layersTo(two) === "strip~g6a1.s" && lk.lookFrom("g6a2.xs")?.size === "xs" && lk.lookTo(lk.lookFrom("g7b.xs.bn")) === "g7b.xs.bn"
        ? pass("gate views: looks read and write as tokens (G6b large top left, back sides, timings; layers)")
        : fail(`gate views: looks ${JSON.stringify({ g, two })}`);
    }
    // size and corner: a small corner card at the bottom left
    {
      const m = await open1("card");
      const sm = await open1("card.s.bl");
      const rm = await m.page.locator(".gv-card").boundingBox();
      const rs = await sm.page.locator(".gv-card").boundingBox();
      rm && rs && rs.width < rm.width * 0.8 && rs.x < 100 && rs.y + rs.height > 1080 - 100 && rm.x > 1000 && rm.y < 100
        ? pass(`gate views: a look's size and corner (card ${Math.round(rm.width)} px top right; small ${Math.round(rs.width)} px bottom left)`)
        : fail(`gate views: size/corner ${JSON.stringify({ rm, rs })}`);
      await m.ctx.close();
      await sm.ctx.close();
    }
    // 1.12.4: extra small, about a sixth of the width, the text still readable at 1080p
    for (const v of ["g6a2.xs", "card.xs", "g7a3.xs"]) {
      const o = await open1(v);
      const box = await o.page.locator(":is(.gv-corner, .gv-card)").first().boundingBox();
      const tiny = await o.page.evaluate(() =>
        [...document.querySelectorAll(".gv-over *")]
          .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && el.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(el).fontSize) < 14)
          .map((el) => `${el.textContent.trim().slice(0, 12)} ${getComputedStyle(el).fontSize}`),
      );
      const facts = await o.page.locator(":is(.gv-corner-facts, .gv-card-facts) span").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      box && box.width <= 360 && !tiny.length && facts >= 20
        ? pass(`gate views: ${v} is ${Math.round(box.width)} px wide (${Math.round(box.width / 19.2)}%), no text under 14 px, figures ${Math.round(facts)} px`)
        : fail(`gate views: ${v} ${JSON.stringify({ w: box?.width, tiny: tiny.slice(0, 4), facts })}`);
      await o.ctx.close();
    }
    // 1.12.5: the strip at extra small keeps the floors (its labels were 10 px) and is lower than at small
    {
      const xs = await open1("strip.xs");
      const sm = await open1("strip.s");
      const hx = (await xs.page.locator(".gv-strip").boundingBox())?.height ?? 0;
      const hs = (await sm.page.locator(".gv-strip").boundingBox())?.height ?? 0;
      const tiny = await xs.page.evaluate(() =>
        [...document.querySelectorAll(".gv-over *")]
          .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && el.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(el).fontSize) < 14)
          .map((el) => `${el.textContent.trim().slice(0, 12)} ${getComputedStyle(el).fontSize}`),
      );
      hx > 0 && hx < hs && !tiny.length
        ? pass(`gate views: strip.xs is ${Math.round(hx)} px high (small ${Math.round(hs)}), no text under 14 px`)
        : fail(`gate views: strip.xs ${JSON.stringify({ hx, hs, tiny: tiny.slice(0, 4) })}`);
      await xs.ctx.close();
      await sm.ctx.close();
    }
    // 1.16: Aircraft status and Flight deck from a stand-in OFP Tower (probe + the CRZ page); without
    // them (OFP Tower sending positions only) those sides are skipped, never shown empty
    {
      const crz = ["gCRZ", "sACT MODE   UTC DEST wEFOBw", "gMANAGEDw   g2321w       g2.8w", "s CI", "c15w              sTOl g(T/D)w", "s MANAGED   UTC      DIST", "g s.76lw      g2255        25w", "s", "s          DES CABIN RATE", "sc-350wFT/MNl", "sc ACTIVATEw          NEXT", "c£APPR PHASEw       PHASE>"];
      const probe = { "L:S_OH_EXT_LT_BEACON": 1, "L:S_OH_EXT_LT_STROBE": 1, "L:S_OH_EXT_LT_NAV_LOGO": 1, "L:S_OH_EXT_LT_LANDING_BOTH": 1, "L:S_FC_FLAPS": 0, "L:S_MIP_GEAR": 0, "L:A_FC_SPEEDBRAKE": 1, "L:I_FCU_AP1": 1, "L:I_FCU_ATHR": 1, "L:S_ENG_MASTER_1": 1, "L:S_ENG_MASTER_2": 1, "TURB ENG N1:1": 84, "TURB ENG N1:2": 84, "TRANSPONDER CODE:1": 6205, "KOHLSMAN SETTING MB:1": 1013.25 };
      const deckPage = async (view, withDeck, levelFor = 20, change = null) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        const zs = (ms) => (ms % 86400000) / 1000;
        await ctx.routeWebSocket(/localhost:47800/, (ws) => {
          ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
          if (withDeck) {
            ws.send(JSON.stringify({ type: "probe", full: true, v: probe }));
            ws.send(JSON.stringify({ type: "mcdu", unit: 1, text: crz, zulu: zs(Date.now()) }));
            if (change) setTimeout(() => ws.send(JSON.stringify({ type: "probe", v: change })), 700);
          }
          const t0 = Date.now() - levelFor * 1000;
          for (let i = 0; i <= levelFor; i++) ws.send(JSON.stringify({ type: "sample", lat: 36 + i * 0.01, lon: -79.5, alt: 39_000, pressAlt: 39_000, gs: 450, hdg: 40, vs: 0, onGround: false, engines: [true, true], seatbelts: false, zulu: zs(t0 + i * 1000) }));
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&view=${view}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(1500);
        const text = (await page.locator(".gv-over").first().innerText().catch(() => "")).replace(/\s+/g, " ");
        const back = await page.evaluate(() => document.querySelector(".gv-back")?.className.match(/is-(\w+)/)?.[1] ?? "front");
        const scr = await page.evaluate(() => [...document.querySelectorAll(".gv-mcdu-scr .mc-g")].filter((e) => e.getClientRects().length > 0).length);
        const pops = await page.locator(".gv-toast").allTextContents();
        const strips = await page.evaluate(() => [...document.querySelectorAll(".gv-strip")].map((e) => (e.classList.contains("gv-cockpit") ? "cockpit" : /V\/S/.test(e.textContent) ? "strip+vs" : "strip")));
        const allText = (await page.locator(".gs-frame, .screen-root").first().innerText().catch(() => "")).replace(/\s+/g, " ");
        const hudLabels = await page.evaluate(() => [...document.querySelectorAll(".hud [aria-label]")].map((e) => e.getAttribute("aria-label")));
        await ctx.close();
        return { text, back, scr, strips, allText, pops, errors, hudLabels };
      };
      const acft = await deckPage("g6b.l.ba.bo", true);
      const deck = await deckPage("g6b.l.bd.bo", true);
      const small = await deckPage("g6b.s.bd.bo", true);
      const without = await deckPage("g6b.l.bad.bo", false);
      const mixed = await deckPage("g6b.l.bnd.bo", false);
      // the cockpit strip: over the strip with OFP Tower's cockpit, nothing without it; level 90 s, the strip drops V/S (at 30 s it says Level)
      const cockpit = await deckPage("cockpit~strip", true, 90);
      const noCockpit = await deckPage("cockpit~strip", false, 30);
      // pop-ups: a change shows beside the strip; .nx none; the cockpit as found at connect none
      const flapsGear = { "L:S_FC_FLAPS": 1, "L:S_MIP_GEAR": 1 };
      const popped = await deckPage("strip", true, 20, flapsGear);
      const popOff = await deckPage("strip.nx", true, 20, flapsGear);
      // 1.22.0: the HUD: the top bar, the squawk and the lights that are on from OFP Tower; without its cockpit, neither (real data only)
      {
        const hud = await deckPage("hud.lj.still", true);
        const bare = await deckPage("hud", false);
        const lk = await import(join(process.cwd(), "src/lib/board/looks.ts"));
        const tok = lk.lookTo(lk.lookFrom("hud.mj.lk.still"));
        const segSrc = readFileSync(join(process.cwd(), "src/components/board/Segments.tsx"), "utf8");
        const dots = [...segSrc.matchAll(/"([01]{20,})"/g)].map((m) => m[1].length);
        const on = hud.hudLabels.find((x) => x.startsWith("On: ")) ?? "";
        /NEXT/.test(hud.text) && /ETA/.test(hud.text) && hud.hudLabels.includes("Squawk 6205") && /BCN/.test(on) && /NAV/.test(on) && /STRB/.test(on) && !/BELTS/.test(on) &&
        !bare.hudLabels.some((x) => /^Squawk|^On:/.test(x)) && !hud.errors.length && !bare.errors.length &&
        tok === "hud.mj.lk.still" && dots.length > 30 && dots.every((n) => n === 35)
          ? pass(`gate views: the HUD: next fix and ETA on the top bar, squawk 6205, the lights that are on (${on.slice(4)}; AUTO strobes count in the air), signs that aren't lit left out; without OFP Tower's cockpit no squawk or lights; its look token round-trips (${tok}); every dot-matrix glyph is 5×7`)
          : fail(`gate views: HUD ${JSON.stringify({ hud: hud.text.slice(0, 200), labels: hud.hudLabels, bare: bare.hudLabels, tok, dots: [...new Set(dots)], errs: [...hud.errors, ...bare.errors] })}`);
      }
      const popNone = await deckPage("pill", true, 20);
      acft.back === "aircraft" && /BEACON ON/.test(acft.text) && /STROBE AUTO/.test(acft.text) && /LAND OFF/.test(acft.text) && /Flaps UP/.test(acft.text) && /Gear UP/.test(acft.text) && /Speedbrake RET/.test(acft.text) && /Engine 1 ON · 84%/.test(acft.text) && /Transponder 6205/.test(acft.text) && /Baro STD/.test(acft.text) &&
      deck.back === "deck" && /Arrival · FMS 23:21Z/.test(deck.text) && /Fuel at arrival 2.8 t/.test(deck.text) && /Top of descent 22:55Z · 25 nm/.test(deck.text) && /CRZ · CI 15/.test(deck.text) && deck.scr > 0 && small.back === "deck" && small.scr === 0 &&
      without.back === "front" && mixed.back === "numbers" &&
      popped.pops.some((x) => /Flaps 1/i.test(x)) && popped.pops.some((x) => /Gear DOWN/i.test(x)) && popOff.pops.length === 0 && popNone.pops.length === 0 &&
      cockpit.strips.join() === "cockpit,strip" && /BEACON ON STROBE AUTO NAV ON/.test(cockpit.allText) && /FLAPS UP/i.test(cockpit.allText) && /AP1/.test(cockpit.allText) && noCockpit.strips.join() === "strip+vs" && /V\/S Level/i.test(noCockpit.allText) &&
      ![acft, deck, small, without, mixed, cockpit, noCockpit].some((x) => x.errors.length)
        ? pass("gate views: Aircraft status (lights as switches, flaps, gear, speedbrake, engines, transponder, baro), Flight deck (AP/A/THR, arrival 23:21Z, 2.8 t, T/D 22:55Z 25 nm, the CRZ page in its colours; a small corner without the screen) and the Cockpit strip from OFP Tower; without its data they're skipped; level a minute, the strip drops V/S; a cockpit change pops up beside the strip (Flaps 1, Gear DOWN), not with .nx nor for the state as found")
        : fail(`gate views: deck ${JSON.stringify({ acft: [acft.back, acft.text.slice(0, 200)], deck: [deck.back, deck.text.slice(0, 200), deck.scr], small: [small.back, small.scr], without: without.back, mixed: mixed.back, cockpit: [cockpit.strips, cockpit.allText.slice(0, 200)], noCockpit: [noCockpit.strips, noCockpit.allText.slice(0, 160)], pops: [popped.pops, popOff.pops, popNone.pops], errors: [acft, deck, small, without, mixed, cockpit, noCockpit].flatMap((x) => x.errors).slice(0, 2) })}`);
      // 1.16.3: OFP Tower restarted for another aircraft (an iniBuilds A350: no probe, MCDU or plan). A screen left open
      // since the Fenix flight drops that cockpit on the new hello, so the strip isn't stale
      {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        const zs = (ms) => (ms % 86400000) / 1000;
        let conns = 0;
        await ctx.routeWebSocket(/localhost:47800/, (ws) => {
          const n = ++conns;
          ws.send(JSON.stringify({ type: "hello", app: "ofp-link", profile: n === 1 ? "Fenix" : "iniBuilds A350" }));
          if (n === 1) {
            ws.send(JSON.stringify({ type: "probe", full: true, v: probe }));
            ws.send(JSON.stringify({ type: "mcdu", unit: 1, text: crz, zulu: zs(Date.now()) }));
          } else {
            // the A350 reads the Fenix's L:vars as 0 and has its own (1.16.5): its cockpit replaces the Fenix's
            ws.send(JSON.stringify({ type: "probe", full: true, v: { ...Object.fromEntries(Object.keys(probe).map((x) => [x, 0])), "L:INI_SEATBELTS_ON": 0, "L:INI_ap1_on": 1, "FLAPS HANDLE INDEX": 2, "GEAR HANDLE POSITION": 0, "LIGHT BEACON": 1 } }));
            setTimeout(() => ws.send(JSON.stringify({ type: "probe", v: { "L:S_MIP_GEAR": 1, "L:S_FC_FLAPS": 4 } })), 500);
          }
          const t0 = Date.now() - 20_000;
          for (let i = 0; i <= 20; i++) ws.send(JSON.stringify({ type: "sample", lat: 36 + i * 0.01, lon: -79.5, alt: 39_000, pressAlt: 39_000, gs: 450, hdg: 40, vs: 0, onGround: false, engines: [true, true], seatbelts: false, zulu: zs(t0 + i * 1000) }));
          if (n === 1) setTimeout(() => ws.close().catch(() => {}), 2500);
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&view=cockpit~strip`, { waitUntil: "networkidle" });
        await page.waitForTimeout(1500);
        const before = await page.locator(".gv-cockpit").innerText().catch(() => "");
        await page.waitForFunction(() => /CONF\s*2/i.test(document.querySelector(".gv-cockpit")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(1000);
        const after = await page.locator(".gv-cockpit").innerText().catch(() => "");
        const strip = await page.locator(".gv-strip").count();
        await ctx.close();
        /FLAPS\s*UP/i.test(before) && /CONF\s*2/i.test(after) && /GEAR\s*UP/i.test(after) && !/FULL/i.test(after) && strip >= 2 && conns >= 2 && !errors.length
          ? pass("gate views: OFP Tower back for an A350: the Fenix's cockpit strip from before is replaced by the A350's (flaps 2, gear up from its own fields; the Fenix L:vars it reads as 0, and a later Fenix flaps value, aren't used)")
          : fail(`gate views: tower restart ${JSON.stringify({ before, after, strip, conns, errors: errors.slice(0, 2) })}`);
      }
    }
    // 1.17: the departures board (G10) and the connections card (G10b) at KCLT, from stand-in VATSIM and IVAO feeds
    {
      const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16).replace(":", "");
      const t0 = Date.now();
      const feeds = { vat: 0, ivao: 0 };
      const runView = async (view, shot) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        await ctx.route(/data\.vatsim\.net/, (r) => (feeds.vat++, r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({
          pilots: [
            { callsign: "AAL1907", latitude: 35.2205, longitude: -80.9445, altitude: 750, groundspeed: 0, flight_plan: { departure: "KCLT", arrival: "KMIA", aircraft_short: "A321", deptime: hhmm(t0 + 25 * 60_000) } },
            { callsign: "DAL2210", latitude: 35.21, longitude: -80.94, altitude: 750, groundspeed: 16, flight_plan: { departure: "KCLT", arrival: "KATL", deptime: hhmm(t0 + 5 * 60_000) } },
            { callsign: "BAW228", latitude: 36.5, longitude: -79, altitude: 12000, groundspeed: 300, flight_plan: { departure: "EGLL", arrival: "KCLT", deptime: "1000" } },
          ],
          prefiles: [{ callsign: "AAL2440", flight_plan: { departure: "KCLT", arrival: "EGLL", deptime: hhmm(t0 + 70 * 60_000) } }],
        }) })));
        await ctx.route(/api\.ivao\.aero/, (r) => (feeds.ivao++, r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ clients: { pilots: [
          { callsign: "UAL455", lastTrack: { latitude: 35.219, longitude: -80.946, altitude: 750, groundSpeed: 0, onGround: true, state: "Boarding" }, flightPlan: { departureId: "KCLT", arrivalId: "KDEN", departureTime: Math.round(((t0 + 40 * 60_000) % 86_400_000) / 1000), aircraft: { icaoCode: "B739" } } },
        ] } }) })));
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&view=${view}`, { waitUntil: "networkidle" });
        await page.waitForFunction(() => /DAL2210|DAL/.test(document.querySelector(".tv-board, .tv-card")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(600);
        const text = ((await page.locator(".tv-board, .tv-card").first().innerText().catch(() => "")) || "").replace(/\s+/g, " ");
        const rows = await page.locator(view === "fids" ? ".tv-board .tv-r" : ".tv-card .tv-r").count();
        const me = await page.locator(".tv-board .tv-r.is-me").count();
        const srcs = await page.locator(".tv-src").allInnerTexts();
        if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, `${shot}.png`) });
        await ctx.close();
        return { text, rows, me, srcs, errors };
      };
      const fids = await runView("fids", "fids");
      const conn = await runView("conn.l", "conn");
      const order = ["DAL2210", "AAL1907", "UAL455", "AAL2440"].map((c) => fids.text.indexOf(c));
      const quiet = await (async () => {
        const before = { ...feeds };
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        await ctx.route(/data\.vatsim\.net|api\.ivao\.aero/, (r) => (r.request().url().includes("ivao") ? feeds.ivao++ : feeds.vat++, r.fulfill({ status: 200, contentType: "application/json", body: "{}" })));
        const page = await ctx.newPage();
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&view=strip`, { waitUntil: "networkidle" });
        await page.waitForTimeout(800);
        await ctx.close();
        return feeds.vat === before.vat && feeds.ivao === before.ivao;
      })();
      /DEPARTURES · CHARLOTTE/i.test(fids.text) && fids.me === 1 && fids.rows === 5 && order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])) && !/BAW228/.test(fids.text) &&
      /TAXIING/.test(fids.text) && /BOARDING/.test(fids.text) && /SCHEDULED/.test(fids.text) && /KATL/.test(fids.text) && /LONDON/.test(fids.text) && fids.srcs.includes("VAT") && fids.srcs.includes("IVAO") && fids.srcs.includes("LIVE") && !/\bYOU\b/.test(fids.text) &&
      /Departures · Charlotte CLT/.test(conn.text) && /HBIOO departs/.test(conn.text) && conn.rows === 4 && /KATL/.test(conn.text) && /London/.test(conn.text) &&
      quiet && !fids.errors.length && !conn.errors.length
        ? pass("gate views: the departures board (G10) and connections card (G10b) at the origin: VATSIM and IVAO departures in time order with their status and source, the flight in green among them, the arrival left out; the feeds are only fetched while one of them is on screen")
        : fail(`gate views: traffic ${JSON.stringify({ fids: [fids.text.slice(0, 400), fids.rows, fids.me, fids.srcs, order], conn: [conn.text.slice(0, 300), conn.rows], quiet, errors: [...fids.errors, ...conn.errors].slice(0, 2) })}`);
    }
    // 1.17.3: the board with a window (arrivals), and "Show on stream" from the URL: a card over the strip, gone once over
    {
      const t0 = Date.now();
      const zs = (ms) => (ms % 86400000) / 1000;
      const open = async (q) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        await ctx.route(/api\.ivao\.aero/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));
        await ctx.route(/data\.vatsim\.net/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ pilots: [
          { callsign: "BAW228", latitude: 37.5, longitude: -76.5, altitude: 12000, groundspeed: 300, flight_plan: { departure: "EGLL", arrival: "KJFK", deptime: "1000" } },
          { callsign: "DAL400", latitude: 40.645, longitude: -73.78, altitude: 13, groundspeed: 14, flight_plan: { departure: "KATL", arrival: "KJFK" } },
          { callsign: "AAL1907", latitude: 35.2205, longitude: -80.9445, altitude: 750, groundspeed: 0, flight_plan: { departure: "KCLT", arrival: "KMIA", deptime: new Date(t0 + 25 * 60_000).toISOString().slice(11, 16).replace(":", "") } },
        ] }) }));
        // cruising towards JFK: the board is JFK's
        await ctx.routeWebSocket(/localhost:47800/, (ws) => {
          ws.send(JSON.stringify({ type: "hello", app: "ofp-link", profile: "Fenix" }));
          for (let i = 0; i <= 10; i++) ws.send(JSON.stringify({ type: "sample", lat: 39 + i * 0.01, lon: -75.5, alt: 30000, gs: 450, hdg: 40, vs: 0, onGround: false, engines: [true, true], zulu: zs(t0 - (10 - i) * 1000) }));
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&${q}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(2500);
        const r = await page.evaluate(() => ({
          win: !!document.querySelector(".tv-win .gv-window"),
          winText: (document.querySelector(".tv-win")?.textContent ?? "").replace(/\s+/g, " "),
          card: (document.querySelector(".tv-card")?.textContent ?? "").replace(/\s+/g, " "),
          strip: !!document.querySelector(".gv-strip"),
          clear: getComputedStyle(document.body).backgroundColor,
        }));
        await ctx.close();
        return { ...r, errors };
      };
      const win = await open("view=fidsw.arr");
      const shown = await open(`view=strip&show=conn.arr!${Math.round(t0 / 1000) + 600}`);
      const over = await open(`view=strip&show=conn.arr!${Math.round(t0 / 1000) - 60}`);
      win.win && /Arrivals · New York JFK/.test(win.winText) && /DAL400/.test(win.winText) && /BAW228/.test(win.winText) && !/AAL1907/.test(win.winText) && win.clear === "rgba(0, 0, 0, 0)" &&
      shown.strip && /Arrivals/.test(shown.card) && /BAW228/.test(shown.card) && over.strip && over.card === "" && ![win, shown, over].some((x) => x.errors.length)
        ? pass("gate views: the board with a window (G10c) shows the destination's arrivals beside the game, the page clear around it; a card shown on the stream by hand sits over the strip until its time is up")
        : fail(`gate views: window board / show ${JSON.stringify({ win, shown, over })}`);
    }
    // 1.17.1: OFP Tower's traffic and stands, the aircraft parked at the destination (a screen opened after
    // landing, no take-off seen): the board is the destination's, sim traffic with its sources and gates from the stands
    {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
      await ctx.addInitScript(SEED);
      await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
      await ctx.route(/data\.vatsim\.net|api\.ivao\.aero/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));
      const zs = (ms) => (ms % 86400000) / 1000;
      const t0 = Date.now();
      await ctx.routeWebSocket(/localhost:47800/, (ws) => {
        ws.send(JSON.stringify({ type: "hello", app: "ofp-link", profile: "Fenix" }));
        for (let i = 0; i <= 4; i++) ws.send(JSON.stringify({ type: "sample", lat: 40.6413, lon: -73.7781, alt: 13, gs: 0, hdg: 40, vs: 0, onGround: true, engines: [false, false], seatbelts: false, zulu: zs(t0 - (4 - i) * 1000) }));
        ws.send(JSON.stringify({ type: "stands", airport: "KJFK", stands: [{ name: "B23", lat: 40.6440, lon: -73.7830, radius: 23 }, { name: "B25", lat: 40.6445, lon: -73.7835, radius: 23 }] }));
        ws.send(JSON.stringify({ type: "traffic", airport: "KJFK", aircraft: [
          { callsign: "JBU1234", src: "SI", lat: 40.6440, lon: -73.7830, alt: 13, gs: 0, onGround: true, type: "A320" },
          { callsign: "DAL400", src: "SI", lat: 40.6450, lon: -73.7800, alt: 13, gs: 12, onGround: true },
          { callsign: "BAW178", src: "SKY", lat: 40.6445, lon: -73.7835, alt: 13, gs: 0, onGround: true, from: "KJFK", to: "EGLL", etd: Math.round((t0 + 30 * 60_000) / 1000) },
          { callsign: "AAL100", src: "AI", lat: 40.9, lon: -73.0, alt: 9000, gs: 250, onGround: false, from: "EGLL", to: "KJFK" },
        ] }));
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&view=fids`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => /JBU1234/.test(document.querySelector(".tv-board")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(500);
      const text = ((await page.locator(".tv-board").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
      const rows = await page.locator(".tv-board .tv-r").allInnerTexts();
      if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, "fids-tower.png") });
      await ctx.close();
      const at = (cs) => rows.findIndex((r) => r.includes(cs));
      const row = (cs) => (rows[at(cs)] ?? "").replace(/\s+/g, " ");
      /DEPARTURES · NEW YORK/i.test(text) && /BAW178/.test(row("BAW178")) && /B25/.test(row("BAW178")) && /SKY/.test(row("BAW178")) && /LONDON/.test(row("BAW178")) &&
      /B23/.test(row("JBU1234")) && /AT GATE/.test(row("JBU1234")) && /SI/.test(row("JBU1234")) && /TAXIING/.test(row("DAL400")) &&
      at("BAW178") >= 0 && at("BAW178") < at("DAL400") && at("DAL400") < at("JBU1234") && at("AAL100") < 0 && /ON BLOCKS/.test(row("HBIOO")) && /--:--/.test(row("HBIOO")) && !errors.length
        ? pass("gate views: OFP Tower's traffic at the destination where the aircraft is parked (no take-off seen): the board is JFK's, SkyNet and SI aircraft with gates from the stands they sit on, a timed departure before the untimed, moving before parked, an arrival left out, the flight ON BLOCKS")
        : fail(`gate views: tower traffic ${JSON.stringify({ text: text.slice(0, 160), rows, errors: errors.slice(0, 2) })}`);
    }
    // 1.17.2: the case the PC saw (24 Nov): SimBrief ENGM → EKCH, feed=auto, the Fenix still holding the
    // morning's plan, the aircraft parked at Copenhagen after OFP Tower restarted (no take-off seen): Copenhagen's board
    {
      const ofp = { ...OFP, origin: { icao_code: "ENGM", pos_lat: "60.1939", pos_long: "11.1004", name: "OSLO GARDERMOEN" }, destination: { icao_code: "EKCH", pos_lat: "55.6179", pos_long: "12.6560", name: "KASTRUP" }, atc: { callsign: "SAS87F" }, general: { ...OFP.general, icao_airline: "SAS", flight_number: "87F" }, navlog: { fix: [] } };
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
      await ctx.addInitScript(SEED);
      await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(ofp) }));
      await ctx.route(/data\.vatsim\.net|api\.ivao\.aero/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));
      const zs = (ms) => (ms % 86400000) / 1000;
      const t0 = Date.now();
      await ctx.routeWebSocket(/localhost:47800/, (ws) => {
        ws.send(JSON.stringify({ type: "hello", app: "ofp-link", profile: "Fenix" }));
        // as OFP Tower sent it: no plan (the FMS cleared after landing), an empty summary, then a reading
        ws.send(JSON.stringify({ type: "summary", v: 1, flight: { origin: null, destination: null, flightNumber: null, callsign: null, reg: "G-ABCD", aircraft: "A320" }, times: { out: null, off: null, on: null, in: null }, complete: false }));
        for (let i = 0; i <= 6; i++) ws.send(JSON.stringify({ type: "sample", t: t0 - (6 - i) * 1000, zulu: zs(t0 - (6 - i) * 1000), lat: 55.62791, lon: 12.646174, alt: 20.4, pressAlt: -326, indAlt: -333, agl: 9.2, gs: 0, hdg: 297.4, vs: 0, onGround: true, engines: [false, false], beacon: false, doors: [100, 0, 0, 0], hdgMag: 292.4, ias: 3, parkBrake: true, seatbelts: false, noSmoking: "off" }));
        ws.send(JSON.stringify({ type: "stands", airport: "EKCH", stands: [{ name: "B3", lat: 55.6285, lon: 12.6470, radius: 23 }] }));
        ws.send(JSON.stringify({ type: "traffic", airport: "EKCH", aircraft: [{ callsign: "SAS1424", src: "SI", lat: 55.6285, lon: 12.647, alt: 17, gs: 0, onGround: true, type: "A20N" }] }));
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=auto&view=fids`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => /SAS1424/.test(document.querySelector(".tv-board")?.textContent ?? ""), null, { timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(500);
      const text = ((await page.locator(".tv-board").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
      await ctx.close();
      /DEPARTURES · COPENHAGEN/i.test(text) && /SAS1424/.test(text) && /B3/.test(text) && /ON BLOCKS/.test(text) && !/BOARDING/.test(text) && !errors.length
        ? pass("gate views: parked at Copenhagen after an Oslo → Copenhagen flight (OFP Tower restarted, the FMS's plan from the morning, feed=auto): Copenhagen's board with OFP Tower's traffic, the flight ON BLOCKS")
        : fail(`gate views: parked at the destination ${JSON.stringify({ text: text.slice(0, 300), errors: errors.slice(0, 2) })}`);
    }
    // 1.13.3: the vertical speed on the strip and the pills, from a stand-in OFP Tower climbing at ~2,400 fpm
    {
      const vsPage = async (look) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        const zs = (ms) => (ms % 86400000) / 1000;
        await ctx.routeWebSocket(/localhost:47800/, (ws) => {
          ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
          const t0 = Date.now() - 30_000;
          // bumpy: 2,100 to 2,700 fpm, the shown figure smoothed
          for (let i = 0; i <= 30; i++)
            ws.send(JSON.stringify({ type: "sample", lat: 35.5 + i * 0.01, lon: -80.6, alt: 12_000 + i * 40, pressAlt: 12_000 + i * 40, gs: 330, hdg: 40, vs: i % 2 ? 2100 : 2700, onGround: false, engines: [true, true], seatbelts: true, zulu: zs(t0 + i * 1000) }));
        });
        const page = await ctx.newPage();
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&view=${look}`, { waitUntil: "networkidle" });
        await page.waitForFunction(() => /↑/.test(document.querySelector(".gv-over")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
        const text = (await page.locator(".gv-over").first().innerText().catch(() => "")).replace(/\s+/g, " ");
        const wide = await page.evaluate(() => Math.round(document.querySelector(".gv-over > *")?.getBoundingClientRect().right ?? 0));
        // the strip stays one row (the V/S tile is a sixth part)
        const rows = await page.evaluate(() => new Set([...(document.querySelector(".gv-strip")?.children ?? [])].map((c) => Math.round(c.getBoundingClientRect().top))).size);
        await ctx.close();
        return { text, wide, rows };
      };
      const strip = await vsPage("strip");
      const xs = await vsPage("strip.xs");
      const pill = await vsPage("pill");
      const line = await vsPage("line");
      const off = await vsPage("pill.nvs");
      /V\/S ↑ 2,400 fpm/i.test(strip.text) && strip.rows === 1 && xs.rows === 1 && /↑ 2,400/.test(xs.text) && xs.wide <= 1920 && /FL1\d\d ↑2,400/.test(pill.text) && /FL1\d\d ↑2,400/.test(line.text) && !/↑/.test(off.text) && /EZY|U2|\d/.test(off.text)
        ? pass(`gate views: vertical speed, smoothed: strip "V/S ↑ 2,400 fpm", pills "${pill.text.match(/FL\d+ ↑[\d,]+/)?.[0]}", off with .nvs`)
        : fail(`gate views: vertical speed ${JSON.stringify({ strip: strip.text, rows: strip.rows, xs, pill: pill.text, line: line.text, off: off.text })}`);
    }
    // 1.14: six stages in the URL (the climb and the cruise apart), a link from 1.11 (five) still reads; a rotation turns on screen
    {
      const stPage = async (q, samples, waitFor) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        const zs = (ms) => (ms % 86400000) / 1000;
        await ctx.routeWebSocket(/localhost:47800/, (ws) => {
          ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
          const t0 = Date.now() - samples.length * 1000;
          samples.forEach((s, i) => ws.send(JSON.stringify({ type: "sample", lat: 35.5 + i * 0.002, lon: -80.6, hdg: 40, gs: 420, onGround: false, engines: [true, true], seatbelts: true, ...s, zulu: zs(t0 + i * 1000) })));
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&${q}`, { waitUntil: "networkidle" });
        await page.waitForFunction((sel) => document.querySelector(sel), waitFor, { timeout: 15_000 }).catch(() => {});
        const what = await page.evaluate(() => (document.querySelector(".gv-back") ? `back:${document.querySelector(".gv-back").className.match(/is-(\w+)/)?.[1]}` : document.querySelector(".gv-line") ? "line" : document.querySelector(".gv-strip") ? "strip" : document.querySelector(".gv-pill") ? "pill" : document.querySelector(".gs") ? "full" : "none"));
        const clear = await page.evaluate(() => document.querySelector(".screen-root")?.classList.contains("is-overlay"));
        return { ctx, page, what, clear, errors };
      };
      const climb = Array.from({ length: 40 }, (_, i) => ({ alt: 20_000 + i * 40, pressAlt: 20_000 + i * 40, vs: 2400 }));
      const cruise = Array.from({ length: 40 }, () => ({ alt: 39_000, pressAlt: 39_000, vs: 0 }));
      const six = "view=auto&sc=-&st=full,full,line,strip,strip,full";
      const a = await stPage(six, climb, ".gv-line");
      const b = await stPage(six, cruise, ".gv-strip");
      const old = await stPage("view=auto&sc=-&st=full,full,line,strip,full", cruise, ".gv-line");
      // a fixed view that turns: the pill 10 s, then the map corner's numbers 10 s
      const r = await stPage("view=line@10>g6b.mr.bn.bo@10", cruise, ".gv-line");
      const first = r.what;
      await r.page.waitForFunction(() => document.querySelector(".gv-back.is-numbers"), null, { timeout: 15_000 }).catch(() => {});
      const second = await r.page.evaluate(() => (document.querySelector(".gv-back.is-numbers") ? "back:numbers" : document.querySelector(".gv-line") ? "line" : "none"));
      const stepped = await r.page.evaluate(() => !!document.querySelector(".gv-step"));
      for (const x of [a, b, old, r]) await x.ctx.close();
      a.what === "line" && b.what === "strip" && old.what === "line" && first === "line" && second === "back:numbers" && stepped && r.clear && ![a, b, old, r].some((x) => x.errors.length)
        ? pass("gate views: six stages (climbing: the pill, at FL390: the strip), a five-stage link reads the climb and cruise alike; view=line@10>g6b.mr.bn.bo@10 turns from the pill to the numbers, see-through")
        : fail(`gate views: stages and rotation ${JSON.stringify({ climb: a.what, cruise: b.what, old: old.what, first, second, stepped, clear: r.clear, errors: [a, b, old, r].flatMap((x) => x.errors).slice(0, 3) })}`);
    }
    // 1.13: the countdown look: the gate screen with a big clock to the stream's start, "Starting now" from zero
    {
      const cdPage = async (q) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        const page = await ctx.newPage();
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&view=countdown&${q}`, { waitUntil: "networkidle" });
        await page.waitForSelector(".gs-count", { timeout: 15_000 }).catch(() => {});
        const t = (await page.locator(".gs-count").innerText().catch(() => "")).replace(/\s+/g, " ");
        await ctx.close();
        return t;
      };
      const a = await cdPage("go=5m");
      const b = await cdPage("go=0m");
      const c = await cdPage("");
      /STREAM STARTS IN (5:00|4:5\d)/i.test(a) && /Starting now/i.test(b) && /Starting soon/i.test(c)
        ? pass(`gate views: countdown look (${a} · ${b} · ${c})`)
        : fail(`gate views: countdown "${a}" "${b}" "${c}"`);
    }
    // 1.17.5: the ending with no feed at all (OFP Tower and the sim closed): its connections are the destination's
    {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
      await ctx.addInitScript(SEED);
      await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
      await ctx.route(/data\.vatsim\.net|api\.ivao\.aero/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));
      const page = await ctx.newPage();
      await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&view=ending`, { waitUntil: "networkidle" });
      await page.waitForTimeout(1500);
      const hd = ((await page.locator(".gv-end2 .tv-end .tv-board-hd").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
      await ctx.close();
      /CONNECTIONS · NEW YORK/i.test(hd)
        ? pass("gate views: the ending with no feed shows the destination's connections, not the origin's departures")
        : fail(`gate views: ending connections without a feed "${hd}"`);
    }
    // 1.17.7: the ending's board from Stream settings (eb=): arrivals in split-flaps; the link's own (view=ending.flip) when none
    {
      const endHd = async (q) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
        await ctx.addInitScript(SEED);
        await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
        await ctx.route(/data\.vatsim\.net|api\.ivao\.aero/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));
        const page = await ctx.newPage();
        await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&${q}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(1500);
        const el = page.locator(".gv-end2 .tv-end");
        const out = { hd: ((await el.locator(".tv-board-hd").innerText().catch(() => "")) || "").replace(/\s+/g, " "), cls: (await el.getAttribute("class").catch(() => "")) ?? "", flip: await el.locator(".tv-rows.is-flipping").count() };
        await ctx.close();
        return out;
      };
      const a = await endHd("view=ending&eb=arr.flap");
      const b = await endHd("view=ending.flip.f10");
      /ARRIVALS · NEW YORK/i.test(a.hd) && /is-flap/.test(a.cls) && /(CONNECTIONS|ARRIVALS) · NEW YORK/i.test(b.hd) && /is-dot/.test(b.cls) && b.flip === 1
        ? pass("gate views: the ending's board from Stream settings (arrivals, split-flaps), and from the link's own look (both in turn, dot matrix)")
        : fail(`gate views: ending board ${JSON.stringify({ a, b })}`);
    }
    // 1.13: the ending screen fed by a stand-in OFP Tower (summary + track), then kept for a page with OFP Tower closed
    {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
      await ctx.addInitScript(SEED);
      await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
      const now = Date.now();
      const on = now - 10 * 60000;
      const zs = (ms) => (ms % 86400000) / 1000;
      let tower = true;
      await ctx.routeWebSocket(/localhost:47800/, (ws) => {
        if (!tower) return ws.close();
        ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
        ws.send(JSON.stringify({ type: "track", points: [0, 0.25, 0.5, 0.75, 1].map((k) => [zs(on - (1 - k) * 100 * 60000), 35.214 + (40.64 - 35.214) * k, -80.943 + (-73.779 + 80.943) * k, Math.round(Math.sin(k * Math.PI) * 39000)]) }));
        ws.send(JSON.stringify({ type: "summary", v: 1, flight: { origin: "KCLT", destination: "KJFK" }, times: { out: on - 112 * 60000, off: on - 100 * 60000, on, in: on + 6 * 60000 }, runways: { departure: "36C", arrival: "22L" }, landing: { fpm: -142, peakG: 1.18, bounces: 0, skips: 1 }, maxAltFt: 39000, maxGsKt: 512, distanceNm: 488, fuel: { tripKg: 4410, cruiseFfKgH: 2510 }, complete: true }));
        ws.send(JSON.stringify({ type: "sample", lat: 40.64, lon: -73.779, alt: 13, gs: 0, hdg: 220, vs: 0, onGround: true, engines: [false, false], zulu: zs(Date.now()) }));
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&view=ending&bye=See+you+next+week&nx=1&nxa=${Math.round(now / 1000) + 2 * 86400}&nxl=Norwegian&nxr=CPH+%E2%86%92+TOS&nxt=Northern+lights`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => /488 nm/.test(document.querySelector(".gv-end2")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
      // 1.17.4: the C2 layout: the ticket and the landing hold the numbers, the map's label the distance
      const stats = (await page.locator(".gv-end2-side").innerText().catch(() => "")).replace(/\s+/g, " ");
      const pax = (await page.locator(".gv-end2-landing").innerText().catch(() => "")).replace(/\s+/g, " ");
      const stub = (await page.locator(".gv-tk-stub").innerText().catch(() => "")).replace(/\s+/g, " ");
      const conn = await page.locator(".gv-end2 .tv-end").count();
      const bye = await page.locator(".gv-end-bye").innerText().catch(() => "");
      const clear = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const tiny = await page.evaluate(() => [...document.querySelectorAll(".gv-end2 *")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && el.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(el).fontSize) < 14).length);
      const fits = await page.evaluate(() => [...document.querySelectorAll(".gv-end2-side, .gv-end2 .tv-end, .gv-end2-landing .gv-end-bye")].every((el) => el.getBoundingClientRect().bottom <= window.innerHeight + 1) && [...document.querySelectorAll(".gv-end2-landing .gv-end-bye")].every((el) => el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom + 1));
      const kept = await page.evaluate(() => localStorage.getItem("ofp-planner:ending"));
      await checkPage("gate view ending 1920", page, errors.filter((e) => !/ws:\/\/localhost:47800/.test(e)));
      // OFP Tower closed, the OBS source refreshed: the kept ending
      tower = false;
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForTimeout(2500);
      const again = (await page.locator(".gv-end2-side").innerText().catch(() => "")).replace(/\s+/g, " ");
      /BLOCK 1h 58m/i.test(stats) && /-142 fpm/.test(pax) && /FL390/.test(stats) && /488 nm/.test(stats) && /4,410 kg/.test(stats) && /36C out/.test(pax) && /RUNWAY 22L/i.test(pax) &&
      /Smooth/i.test(pax) && /G · skipped/i.test(pax) && /See you next week/.test(bye) && clear === "rgba(0, 0, 0, 0)" && !tiny && fits && kept && /-142/.test(again) && /488 nm/.test(again) &&
      /NEXT STREAM/i.test(stub) && /Norwegian/.test(stub) && /CPH → TOS/.test(stub) && /Northern lights/.test(stub) && conn === 1
        ? pass(`gate views: ending screen (C2) with OFP Tower's numbers on the ticket and the landing (${stats.slice(0, 80)}…), the next stream on its stub, the connections under the game, kept after OFP Tower closed`)
        : fail(`gate views: ending ${JSON.stringify({ stats, pax, stub, conn, bye, clear, tiny, fits, kept: !!kept, again })}`);
      await ctx.close();
    }
    // full screen in flight: the steps run on to the arrival gate, the live source is named
    const f = await open1("full");
    const steps = await f.page.locator(".gs-steps li b").allTextContents();
    const now = await f.page.locator(".gs-steps li.is-now b").textContent();
    const badge = await f.page.locator(".gs-live").innerText().catch(() => "");
    steps.join(",") === "Pushback,Take-off,Climb,Cruise,Descent,Approach,Landing,At the gate" && now === "Cruise" && /Replay/i.test(badge)
      ? pass("gate view full: in flight the steps run on to the gate (now: Cruise), live source named")
      : fail(`gate view full: steps ${steps} now ${now} badge ${badge}`);
    await f.ctx.close();
    // view=auto: the strip while flying, the full screen at the gate
    const a1 = await open1("auto");
    const a2 = await open1("auto", { at: 80, until: "AT THE GATE" });
    const isStrip = await a1.page.locator(".gv-strip").count();
    const atGate = (await a2.page.locator(".gs-status").innerText().catch(() => "")).replace(/\s+/g, " ");
    isStrip === 1 && /AT THE GATE/i.test(atGate) && /-489 fpm/.test(atGate)
      ? pass(`gate view auto: the strip while flying, the full screen at the gate (${atGate})`)
      : fail(`gate view auto: strip ${isStrip} gate ${atGate}`);
    await shot(a2.page, "gate-auto-arrived");
    await a1.ctx.close();
    await a2.ctx.close();
  });

  /* ---------- 1.9 C: the Stream panel, OBS scene names, rehearse ---------- */
  await section("stream panel", async () => {
    const FR = encodeURIComponent("RYR:RYR658:EBBR-EIDW:1234567");
    const start = async ({ width = 1280, height = 900, theme = "light", obs = null, pilots = [] } = {}) => {
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
      await ctx.addInitScript(SEED);
      await ctx.addInitScript(() => {
        window.__cls = 0;
        window.__shifts = [];
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) if (!e.hadRecentInput) (window.__cls += e.value), window.__shifts.push({ v: +e.value.toFixed(3), src: (e.sources ?? []).map((x) => x.node?.className?.baseVal ?? x.node?.className ?? x.node?.nodeName) });
        }).observe({ type: "layout-shift", buffered: true });
      });
      // a stand-in for OBS's browser-source API (window.obsstudio), not OBS itself
      if (obs) await ctx.addInitScript((name) => (window.obsstudio = { getCurrentScene: (cb) => setTimeout(() => cb({ name }), 50) }), obs);
      await ctx.route(/vatsim\.net/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ pilots }) }));
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && !/ERR_CONNECTION_REFUSED|WebSocket/.test(m.text()) && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      return { ctx, page, errors };
    };
    // 1.15 "One desk": the one preview with the scenes as tabs and the six stages as a strip; the
    // flight, what's written on it, Send to OBS on the right
    const a = await start();
    await a.page.goto(`${base}/board?tab=gate&f=${FR}&in=30`, { waitUntil: "networkidle" });
    await a.page.waitForSelector(".dk-stage");
    const chips = await a.page.locator(".dk-chips .st-chip").allTextContents();
    const sceneList = (await a.page.locator(".dk-scenes [role=tab]").allTextContents()).map((x) => x.trim());
    const stageCards = await a.page.locator(".dk-stage").count();
    const previews = await a.page.locator(".gs-frame").count();
    await a.page.getByRole("button", { name: /All scenes/ }).click();
    const ovOther = await a.page.locator(".st-ov-row:not(.is-head)").first().locator(".st-ov-cell .mono").allTextContents();
    // the glance grid's six columns sit on one row at this width (1.14 wrapped Arrived)
    const ovRows = await a.page.evaluate(() => (getComputedStyle(document.querySelector(".st-ov-row.is-head")).gridTemplateColumns.split(" ").length === 7 && document.querySelector(".st-ov-row.is-head").children.length === 7 ? 1 : 2));
    await a.page.getByRole("button", { name: /Send to OBS/ }).click();
    const linkNames = await a.page.locator(".dk-links li b").allTextContents();
    const copies = await a.page.locator(".dk-links li .btn").count();
    await a.page.locator(".dk-links li", { hasText: "Main" }).getByRole("button", { name: "Copy" }).click();
    const url = await a.page.evaluate(() => navigator.clipboard.readText());
    const chip = await a.page.locator(".dk-obs-bar .st-chip").textContent();
    chips.some((c) => /OFP Tower · not running/.test(c)) && sceneList.join("|") === "Any other scene|BRB|Map|Camera|Ending" && stageCards === 6 && previews === 1 && ovOther.join("|") === "G1|G1|G4 M|G4 M|G4 M|G1" && ovRows === 1 &&
    linkNames.join("|") === "Main|BRB|Map|Camera|Countdown|Ending|This look only|Screen window" && copies === linkNames.length && /screen=1/.test(url) && /view=auto/.test(url) && /feed=auto/.test(url) && /copy after changes/.test(chip)
      ? pass("stream panel: one preview, the OBS scenes as tabs, six stages in a strip, every scene at a glance on one row (G1 G1 G4 G4 G4 G1); Send to OBS: one copy button per link, Main follows the aircraft (view=auto, feed=auto)")
      : fail(`stream panel: ${JSON.stringify({ chips, sceneList, stageCards, previews, ovOther, ovRows, linkNames, copies, url, chip })}`);
    await checkPage("stream panel 1280 light", a.page, a.errors);
    // 1.17.7: the Ending tab: the ending screen in the preview, its board's side and style written to the link
    {
      const e = await start();
      await e.page.goto(`${base}/board?tab=gate&f=${FR}&in=30`, { waitUntil: "networkidle" });
      await e.page.waitForSelector(".dk-stage");
      await e.page.locator(".dk-scenes [role=tab]", { hasText: "Ending" }).click();
      const shown = await e.page.locator("#gs-preview .gv-end2").count();
      const stagesGone = (await e.page.locator(".dk-stage").count()) === 0;
      await e.page.locator(".dk-end-bar").getByRole("radio", { name: "Arrivals" }).click();
      await e.page.locator(".dk-end-bar").getByRole("radio", { name: "Split-flap" }).click();
      await e.page.waitForTimeout(400);
      const hd = ((await e.page.locator("#gs-preview .tv-end .tv-board-hd").innerText().catch(() => "")) || "").replace(/\s+/g, " ");
      const u1 = new URL(e.page.url()).searchParams.get("eb");
      await e.page.locator(".dk-end-bar").getByRole("radio", { name: "Both, flipping" }).click();
      await e.page.locator(".dk-end-bar").getByRole("radio", { name: "30 s" }).click();
      await e.page.waitForTimeout(400);
      const u2 = new URL(e.page.url()).searchParams.get("eb");
      await e.page.locator(".dk-scenes [role=tab]", { hasText: "BRB" }).click();
      const back = (await e.page.locator(".dk-stage").count()) === 6;
      await e.ctx.close();
      shown === 1 && stagesGone && /^ARRIVALS/.test(hd) && u1 === "arr.flap" && u2 === "flip.f30.flap" && back && !e.errors.length
        ? pass("stream panel: the Ending tab previews the ending screen; its board set to arrivals in split-flaps, then both in turn every 30 s, goes into the link (eb=); back to a scene, its stages")
        : fail(`stream panel: ending tab ${JSON.stringify({ shown, stagesGone, hd, u1, u2, back, errors: e.errors.slice(0, 3) })}`);
    }
    await shot(a.page, "stream-panel");
    // a preset, a look picked in the editor (a map corner that flips, large, top left), a layer and a renamed scene go into the link
    await a.page.getByRole("tab", { name: "Any other scene" }).click();
    await a.page.locator(".dk-row .st-from select").selectOption("Minimal");
    await a.page.locator(".dk-stage-x").nth(4).click();
    await a.page.getByRole("button", { name: "+ Add a layer" }).click();
    await a.page.locator(".st-group", { hasText: "Map corners" }).click();
    await a.page.locator(".st-opt", { hasText: "Map corner" }).first().click();
    await a.page.getByRole("radio", { name: "Small", exact: true }).click();
    await a.page.getByRole("button", { name: "Use this look" }).click();
    await a.page.getByRole("tab", { name: "BRB" }).click();
    await a.page.locator(".dk-stage-x").nth(2).click();
    await a.page.locator(".st-group", { hasText: "Full screens" }).click();
    await a.page.locator(".st-opt", { hasText: "Moving map" }).click();
    await a.page.getByRole("button", { name: "Use this look" }).click();
    await a.page.getByLabel("OBS scene name").fill("Be right back");
    await a.page.getByRole("tab", { name: "Camera" }).click();
    await a.page.locator(".dk-stage-x").nth(2).click();
    await a.page.locator(".st-group", { hasText: "Map corners" }).click();
    await a.page.locator(".st-opt", { hasText: "Corner that flips" }).click();
    await a.page.getByRole("radio", { name: "Large" }).click();
    await a.page.getByRole("radio", { name: "top left" }).click();
    const dlgShot = await a.page.locator(".st-dlg").count();
    // 1.15: the flip sides without data aren't offered
    const backsOffered = await a.page.locator(".st-flip .st-check").allTextContents();
    await shot(a.page, "stream-studio-editor");
    await a.page.getByRole("button", { name: "Use this look" }).click();
    // 1.14: a rotation for Camera's cruise: the card 2 min, then the strip 60 s
    await a.page.locator(".dk-stage-x").nth(3).click();
    await a.page.getByRole("button", { name: "+ Rotate: add a second look" }).click();
    await a.page.locator(".st-turn-secs input").first().fill("120");
    await a.page.locator(".st-group", { hasText: "Strips and pills" }).click();
    await a.page.locator(".st-opt", { hasText: "Strip" }).first().click();
    await shot(a.page, "stream-studio-rotation");
    await a.page.getByRole("button", { name: "Use this rotation" }).click();
    const rotTag = await a.page.locator(".dk-stage .mono", { hasText: "⟳2" }).count();
    const url2 = decodeURIComponent(a.page.url().replace(/\+/g, " "));
    /st=pill,pill,pill,pill~corner\.s,pill(&|$)/.test(url2) && /Be right back:frame,frame,map,frame,frame,frame/.test(url2) && /Camera:card,card,g6b\.l\.tl,card@120>strip@60,card,card/.test(url2) && dlgShot === 1 && rotTag === 1 && backsOffered.filter((x) => !/Back sides only/.test(x)).length === 5 && backsOffered.some((x) => /Aircraft status/.test(x)) && backsOffered.some((x) => /Flight deck/.test(x))
      ? pass("stream panel: a preset, a layer (pill + small map corner on approach), a look picked in the editor for the climb (G6b large, top left), a rotation for the cruise (card 2 min → strip 60 s) and a renamed scene travel in the link; all five flip sides offered (1.16: Aircraft status and Flight deck have data now)")
      : fail(`stream panel: url ${url2} rotTag ${rotTag} backs ${JSON.stringify(backsOffered)}`);
    // the preview is the screen: the same scene at the same stage draws the same look
    await a.page.getByRole("tab", { name: "Any other scene" }).click();
    await a.page.locator(".dk-stage-b").nth(3).click();
    const pvCruise = await a.page.evaluate(() => (document.querySelector("#gs-preview .gv-pill") ? "pill" : document.querySelector("#gs-preview .gv-strip") ? "strip" : document.querySelector("#gs-preview .gs") ? "full" : "none"));
    const scrPage = await a.ctx.newPage();
    await scrPage.goto(`${base}/board?tab=gate&f=${FR}&in=30&screen=1&view=auto&hold=cruise&st=pill,pill,pill,pill~corner.s,pill`, { waitUntil: "networkidle" });
    const scrCruise = await scrPage.evaluate(() => (document.querySelector(".gv-pill") ? "pill" : document.querySelector(".gv-strip") ? "strip" : document.querySelector(".gs") ? "full" : "none"));
    await scrPage.close();
    pvCruise === "pill" && scrCruise === "pill" ? pass("stream panel: the preview at Cruise draws what the screen draws at Cruise (the pill)") : fail(`stream panel: preview ${pvCruise} screen ${scrCruise}`);
    await a.ctx.close();
    // VATSIM: your own callsign gives the position while OFP Tower isn't running
    const pilot = { cid: 1000000, callsign: "RYR7FE", latitude: 34.195541, longitude: -80.70894, altitude: 28404, groundspeed: 463, heading: 346, last_updated: "2026-11-10T18:48:22Z" };
    const v = await start({ pilots: [pilot] });
    await v.page.goto(`${base}/board?tab=gate&f=${FR}&in=30`, { waitUntil: "networkidle" });
    await v.page.locator(".dk-flight .dk-card-h button").click();
    await v.page.getByLabel(/Your VATSIM callsign/).fill("ryr7fe");
    await v.page.getByRole("button", { name: "Use", exact: true }).click();
    await v.page.waitForFunction(() => [...document.querySelectorAll(".dk-chips .st-chip.is-on")].some((e) => /VATSIM · live/.test(e.textContent)), null, { timeout: 15_000 }).catch(() => {});
    const on = (await v.page.locator(".dk-chips .st-chip.is-on").allTextContents()).join("|");
    /VATSIM · live/.test(on) && /who=RYR7FE/.test(v.page.url()) ? pass("stream panel: with a callsign, VATSIM is used while OFP Tower isn't running") : fail(`stream panel: vatsim ${on} ${v.page.url()}`);
    await v.ctx.close();
    // 1.12.1: another pilot on VATSIM: the flight is what they filed (1.15: pinned, fs=vatsim)
    const ewg = { cid: 1000001, callsign: "EWG50T", latitude: 50.3, longitude: 6.1, altitude: 34000, groundspeed: 452, heading: 289, last_updated: new Date().toISOString(), flight_plan: { departure: "EDDM", arrival: "EGBB", altitude: "FL340", aircraft_short: "A320" } };
    const w = await start({ pilots: [ewg] });
    await w.page.goto(`${base}/board?tab=gate`, { waitUntil: "networkidle" });
    // no flight yet: the sources are already open
    await w.page.getByRole("radio", { name: "Another pilot" }).click();
    await w.page.getByLabel("Their VATSIM callsign").fill("ewg50t");
    await w.page.getByRole("button", { name: "Watch", exact: true }).click();
    await w.page.waitForFunction(() => /BHX/.test(document.querySelector("#gs-preview")?.textContent ?? ""), null, { timeout: 20_000 }).catch(() => {});
    const watched = (await w.page.locator("#gs-preview").innerText().catch(() => "")).replace(/\s+/g, " ");
    const from = await w.page.locator(".dk-facts dd").first().innerText();
    /MUC.*BHX/.test(watched) && /EWG50T/.test(watched) && /who=EWG50T/.test(w.page.url()) && /fs=vatsim/.test(w.page.url()) && /what EWG50T filed on VATSIM/.test(from) && /pinned/.test(from)
      ? pass("stream panel: Another pilot (pinned): the board shows what EWG50T filed (EDDM → EGBB), live from VATSIM, and says so")
      : fail(`stream panel: watch VATSIM ${watched.slice(0, 160)} | ${from} | ${w.page.url()}`);
    await checkPage("watch vatsim", w.page, w.errors);
    await w.ctx.close();
    // 1.15: a pinned source wins over a link's sb=/f=: a Finder flight with fs=fms waits for the FMS
    const p = await start();
    await p.page.goto(`${base}/board?tab=gate&f=${FR}&in=30&fs=fms`, { waitUntil: "networkidle" });
    await p.page.waitForTimeout(1200);
    const pinned = (await p.page.locator(".dk-flight-line").innerText()).replace(/\s+/g, " ");
    /OFP Tower isn’t running/.test(pinned) && (await p.page.locator(".dk-stage").count()) === 0 ? pass("stream panel: fs=fms pins My aircraft: the Finder flight in the link doesn't hide it (waiting for OFP Tower)") : fail(`stream panel: pinned fms "${pinned}"`);
    await p.ctx.close();

    // OBS scene names (stand-in API): a rule wins over the stage table, case aside; other scenes follow the stage
    const scr = (obs, extra = "") => start({ width: 1920, height: 1080, obs }).then(async (o) => {
      await o.page.goto(`${base}/board?tab=gate&f=${FR}&in=30&screen=1&view=auto&feed=replay&rec=/recordings/kclt-kjfk.jsonl&at=20${extra}`, { waitUntil: "networkidle" });
      await o.page.waitForTimeout(1500);
      const view = await o.page.evaluate(() => (document.querySelector(".gv-frame") ? "frame" : document.querySelector(".gv-strip") ? "strip" : document.querySelector(".gv-map") ? "map" : document.querySelector(".gs") ? "full" : "none"));
      await o.ctx.close();
      return view;
    });
    const inBrb = await scr("brb");
    const inGame = await scr("Gameplay");
    const noObs = await scr(null);
    const held = await scr(null, "&hold=arrived");
    const asBrb = await scr(null, "&as=BRB");
    inBrb === "frame" && inGame === "strip" && noObs === "strip" && held === "full" && asBrb === "frame"
      ? pass("stream panel: OBS scene \"brb\" shows the frame, another scene the stage's view (strip while flying), hold=arrived holds the full screen, a source with as=BRB is the BRB column without OBS (OBS API stood in)")
      : fail(`stream panel: scenes brb ${inBrb} game ${inGame} none ${noObs} held ${held} as=BRB ${asBrb}`);

    // rehearse: play the recorded flight on the preview, drag to hold a stage
    const r = await start();
    await r.page.goto(`${base}/board?tab=gate&f=${FR}&in=30`, { waitUntil: "networkidle" });
    await r.page.locator(".dk-rs summary").click();
    await r.page.waitForSelector(".rs-b");
    const blocks = await r.page.locator(".rs-b").allTextContents();
    await r.page.getByRole("button", { name: "▶ Rehearse in 60 s" }).click();
    await r.page.waitForFunction(() => document.querySelector("#gs-preview .gv-strip"), null, { timeout: 15_000 }).catch(() => {});
    const playing = await r.page.locator("#gs-preview .gv-strip").count();
    const marker = await r.page.locator(".rs-at").count();
    await r.page.locator(".rs-b", { hasText: "Arrived" }).click();
    await r.page.waitForTimeout(500);
    const heldView = await r.page.locator("#gs-preview .gs").count();
    const heldUrl = /hold=arrived/.test(r.page.url());
    const say = await r.page.locator(".dk-pv > [aria-live]").textContent();
    blocks.length >= 3 && /Climb/.test(blocks[0]) && /Cruise/.test(blocks[1]) && playing === 1 && marker === 1 && heldView === 1 && heldUrl && /Holding: Arrived/.test(say)
      ? pass(`stream panel: rehearse plays the recorded flight (${blocks.join(" | ")}), a block holds its stage (preview and URL)`)
      : fail(`stream panel: rehearse ${JSON.stringify({ blocks, playing, marker, heldView, heldUrl, say })}`);
    await r.ctx.close();

    // 1.22.14: another flight keeps the stream's settings (the HUD's switches, the ending's board, a
    // look shown by hand, the scenes…), in the link and in what goes to OBS; the flight's own go
    {
      const mine = "hud=-wind,%2Bflap&eb=flip&show=conn!0&sc=Livestream:strip;BRB:frame&st=pill,pill,pill,pill&bye=Hi&nx=1&nxr=AAA";
      const want = [...new URLSearchParams(mine)];
      const own = "&late=20&gate=12&was=9&msg=Hello";
      const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
      const ofp = { fetch: { status: "Success" }, general: { icao_airline: "EJU", flight_number: "44H", gc_distance: "430" }, atc: { callsign: "EJU44H" }, origin: { icao_code: "ELLX", pos_lat: "49.6233", pos_long: "6.2044", name: "LUXEMBOURG" }, destination: { icao_code: "LFBO", pos_lat: "43.6291", pos_long: "1.3638", name: "TOULOUSE" }, times: { sched_out: iso(Date.now() + 36e5), est_out: iso(Date.now() + 36e5), sched_block: "01:30:00", taxi_out: "00:10:00" }, aircraft: { icaocode: "A320", reg: "G-ABCD" }, params: { time_generated: iso(Date.now()) }, navlog: [] };
      const change = async (name, query, act, flightOk) => {
        const k = await start();
        const sent = [];
        await k.ctx.route(/simbrief\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(ofp) }));
        await k.ctx.routeWebSocket(/localhost:47800/, (ws) => {
          ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
          ws.onMessage((raw) => {
            const m = JSON.parse(String(raw));
            if (m.msg?.kind === "settings") sent.push(new URLSearchParams(m.msg.q));
          });
        });
        await k.page.goto(`${base}/board?tab=gate&feed=link&${mine}${own}${query}`, { waitUntil: "networkidle" });
        await k.page.waitForTimeout(1000);
        const err = await act(k.page).then(() => null, (e) => String(e).slice(0, 160));
        await k.page.waitForTimeout(1500);
        const q = new URL(k.page.url()).searchParams;
        const lost = want.filter(([a, b]) => q.get(a) !== b).map(([a]) => a);
        const obsLost = sent.flatMap((x) => want.filter(([a, b]) => x.get(a) !== b).map(([a]) => a));
        const stale = ["late", "gate", "was", "msg"].filter((a) => q.has(a));
        await k.ctx.close();
        return { name, ok: !err && !lost.length && !obsLost.length && !stale.length && flightOk(q), err, lost, obsLost, stale, sent: sent.length };
      };
      const res = await Promise.all([
        change("load an OFP", "", async (pg) => {
          await pg.getByPlaceholder("Your SimBrief username").fill("example-pilot");
          await pg.getByRole("button", { name: "Use my latest OFP" }).click();
        }, (q) => q.get("sb") === "example-pilot"),
        change("forget it", "&sb=example-pilot", async (pg) => {
          await pg.locator("[aria-controls=dk-flight-src]").click();
          await pg.getByRole("button", { name: "Forget OFP" }).click();
        }, (q) => !q.has("sb")),
        change("pick on the Airport board", "", async (pg) => {
          await pg.getByRole("tab", { name: /Airport board/i }).click();
          await pg.getByRole("button", { name: "EGKK", exact: true }).click();
          const row = pg.locator("[data-mv]").first();
          await row.waitFor({ timeout: 15_000 });
          const b = row.locator("button, a").first();
          await ((await b.count()) ? b : row).click();
        }, (q) => !!q.get("f")),
      ]);
      res.every((r) => r.ok) && res[0].sent > 0
        ? pass("stream panel: loading an OFP, forgetting it and picking a flight keep the HUD, the ending's board, the shown look, the scenes and the next stream (OBS too); the last flight's delay, gate and message go")
        : fail(`stream panel: another flight ${JSON.stringify(res)}`);
    }

    // 1.15: who/here through a stand-in OFP Tower. The board asks "who"; a 1.15 screen answers "here"
    // with its scene and look; a page from before only said a bare hello. A screen answers itself.
    {
      const relay = (msg) => JSON.stringify({ type: "relay", channel: "stream", msg });
      const pkgV = JSON.parse(readFileSync("package.json", "utf8")).version;
      const b = await start();
      let whos = 0;
      await b.ctx.routeWebSocket(/localhost:47800/, (ws) => {
        ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
        // an older page connects: a bare hello, never a "here"
        setTimeout(() => ws.send(relay({ kind: "hello" })), 300);
        ws.onMessage((raw) => {
          const m = JSON.parse(String(raw));
          if (m.type === "relay" && m.msg?.kind === "who") {
            whos++;
            ws.send(relay({ kind: "here", id: "scr1", as: "Livestream", view: "auto", v: pkgV }));
            ws.send(relay({ kind: "here", id: "scr2", as: null, view: "countdown", v: "1.13.0" }));
          }
        });
      });
      await b.page.goto(`${base}/board?tab=gate&f=${FR}&in=30&feed=link`, { waitUntil: "networkidle" });
      await b.page.getByRole("button", { name: /Send to OBS/ }).click();
      await b.page.waitForFunction(() => document.querySelectorAll(".dk-open tbody tr").length >= 2, null, { timeout: 15_000 }).catch(() => {});
      // the bare hello shows once the next ask finds no "here" for it (30 s)
      const rows1 = (await b.page.locator(".dk-open tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
      const chip = await b.page.locator(".dk-obs-bar .st-chip").textContent();
      await b.page.getByRole("button", { name: "Add scene" }).click();
      const tabs = (await b.page.locator(".dk-scenes [role=tab]").allTextContents()).map((x) => x.trim());
      const stillAdd = await b.page.getByRole("button", { name: "Add scene" }).count();
      const lsTurns = /Livestream:[^;&]*line@240/.test(decodeURIComponent(b.page.url()));
      await b.page.waitForFunction(() => /An older page/.test(document.querySelector(".dk-open")?.textContent ?? ""), null, { timeout: 40_000 }).catch(() => {});
      const older = /refresh this source/.test(await b.page.locator(".dk-open").innerText().catch(() => ""));
      whos >= 1 && rows1.some((r) => /Livestream/.test(r) && /no scene named Livestream/.test(r) && !/refresh/.test(r)) && rows1.some((r) => /Countdown look/.test(r) && /keeps its own look/.test(r) && /runs 1.13.0: refresh/.test(r)) && /Changes go live to 2 screens/.test(chip) && tabs.includes("Livestream") && stillAdd === 0 && lsTurns && older
        ? pass("stream panel: Send to OBS lists the open screens (Livestream follows the aircraft, the Countdown keeps its look and runs 1.13.0), Add scene makes the Livestream scene (the pill, the map now and then, the strip), a bare hello is an older page to refresh")
        : fail(`stream panel: who/here ${JSON.stringify({ whos, rows1, chip, tabs, stillAdd, lsTurns, older })}`);
      await b.ctx.close();
      const s = await start({ width: 1920, height: 1080 });
      const said = [];
      await s.ctx.routeWebSocket(/localhost:47800/, (ws) => {
        ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
        ws.onMessage((raw) => said.push(JSON.parse(String(raw))));
        setTimeout(() => ws.send(relay({ kind: "who" })), 800);
      });
      await s.page.goto(`${base}/board?tab=gate&f=${FR}&in=30&screen=1&view=auto&feed=link&as=BRB`, { waitUntil: "networkidle" });
      await s.page.waitForTimeout(1500);
      const heres = said.filter((m) => m.msg?.kind === "here");
      heres.length >= 2 && heres.every((m) => m.msg.as === "BRB" && m.msg.view === "auto" && m.msg.v === pkgV && m.msg.id === heres[0].msg.id) && said.some((m) => m.msg?.kind === "hello") && !said.some((m) => m.msg?.kind === "who")
        ? pass(`stream panel: a screen says hello, then "here" (as=BRB, view=auto, ${pkgV}) on connect and to every "who", and never asks itself`)
        : fail(`stream panel: screen here ${JSON.stringify(said.map((m) => m.msg))}`);
      await s.ctx.close();
    }

    // 1.15: a relay from a 1.15 board (sv=2) carries the sign-off; one from before (OFP Tower keeps the
    // last) leaves the source's own. Names given for another airline don't show.
    {
      const relay = (msg) => JSON.stringify({ type: "relay", channel: "stream", msg });
      const endPage = async (q) => {
        const e = await start({ width: 1920, height: 1080 });
        await e.ctx.routeWebSocket(/localhost:47800/, (ws) => {
          ws.send(JSON.stringify({ type: "hello", app: "OFP Tower" }));
          setTimeout(() => ws.send(relay({ kind: "settings", q })), 500);
        });
        await e.page.goto(`${base}/board?tab=gate&f=${FR}&in=30&screen=1&view=ending&feed=link&bye=From+the+link`, { waitUntil: "networkidle" });
        await e.page.waitForTimeout(1500);
        const bye = await e.page.locator(".gv-end-bye").innerText().catch(() => "");
        await e.ctx.close();
        return bye.replace(/\s+/g, " ");
      };
      const newer = await endPage("st=full,full,strip,full&sc=-&sv=2&bye=See+you+next+week");
      const older = await endPage("st=full,full,strip,full&sc=-");
      /See you next week/.test(newer) && /From the link/.test(older)
        ? pass("stream panel: a 1.15 relay brings the sign-off live; a relay from an older board leaves the source's own")
        : fail(`stream panel: relayed sign-off new "${newer}" old "${older}"`);
      // Ryanair's flight with names typed for Wizz Air Malta (anf=WMT): the data's names; without anf (before 1.15) they apply
      const nm = await start();
      await nm.page.goto(`${base}/board?tab=gate&f=${FR}&in=30&an=Wizz+Air+Malta&ac=W4&anf=WMT`, { waitUntil: "networkidle" });
      await nm.page.waitForSelector(".dk-flight-line b");
      const other = await nm.page.locator(".dk-flight-line").innerText();
      await nm.page.goto(`${base}/board?tab=gate&f=${FR}&in=30&an=Wizz+Air+Malta&ac=W4`, { waitUntil: "networkidle" });
      await nm.page.waitForSelector(".dk-flight-line b");
      const legacy = await nm.page.locator(".dk-flight-line").innerText();
      await nm.page.goto(`${base}/board?tab=gate&f=${FR}&in=30`, { waitUntil: "networkidle" });
      await nm.page.waitForSelector(".dk-flight-line b");
      await nm.page.getByLabel("Airline name").fill("Ryanair Sun");
      await nm.page.waitForFunction(() => /anf=RYR/.test(location.href) && /Ryanair Sun/.test(document.querySelector(".dk-flight-line")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
      const keyed = /anf=RYR/.test(nm.page.url()) && /Ryanair Sun/.test(await nm.page.locator(".dk-flight-line").innerText());
      !/Wizz/.test(other) && /RYR|FR/.test(other) && /Wizz Air Malta/.test(legacy) && /W4/.test(legacy) && keyed
        ? pass("stream panel: names typed for Wizz Air Malta (anf=WMT) don't show on a Ryanair flight; names from before 1.15 still do; names typed now are kept for this airline (anf=RYR)")
        : fail(`stream panel: names ${JSON.stringify({ other, legacy, keyed, url: nm.page.url() })}`);
      await nm.ctx.close();
    }

    // the owner's case: Turkish Airlines VKO → IST with the map at each stage, rehearsed: the
    // aircraft stays on the VKO → IST line instead of the recording's own US position
    const t = await start();
    await t.page.goto(`${base}/board?f=${encodeURIComponent("THY:THYTHY2MH:UUWW-LTFM:123456")}&d=2026-11-11&view=auto&st=map%2Cfull%2Cmap%2Cfull&tab=gate`, { waitUntil: "networkidle" });
    await t.page.waitForSelector(".dk-stage");
    await t.page.getByRole("button", { name: "▶ Rehearse in 60 s" }).click();
    await t.page.waitForFunction(() => /CLIMBING|CRUISING|DESCENDING/i.test(document.querySelector("#gs-preview .gv-status")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
    const toGo = Number(((await t.page.locator("#gs-preview .gv-tile", { hasText: "To go" }).innerText().catch(() => "")).match(/[\d,]+/)?.[0] ?? "NaN").replace(/,/g, ""));
    toGo > 0 && toGo < 950 ? pass(`stream panel: rehearsing VKO → IST keeps the aircraft on its route (${toGo} nm to go)`) : fail(`stream panel: rehearse VKO → IST, ${toGo} nm to go`);
    await shot(t.page, "rehearse-vko-ist");
    await t.ctx.close();

    for (const [w, h, theme] of [
      [1280, 900, "dark"],
      [390, 844, "light"],
      [390, 844, "dark"],
    ]) {
      const o = await start({ width: w, height: h, theme });
      await o.page.goto(`${base}/board?tab=gate&f=${FR}&in=30`, { waitUntil: "networkidle" });
      await o.page.waitForSelector(".dk-stage");
      await checkPage(`stream panel ${w} ${theme}`, o.page, o.errors);
      await shot(o.page, `stream-panel-${w}-${theme}`);
      await o.ctx.close();
    }
  });

  /* ---------- the tablet's page (tower/tablet, served by OFP Tower) against the gate screen: same names, same settings ---------- */
  await section("tablet", async () => {
    // OFP Tower's part: relay to the other pages, the last settings to a new one, and the pairing (tower/tools/tablet_test.py tests the real one)
    const open = new Set();
    let last = null;
    let code = null;
    const sent = [];
    let port = false;
    const join1 = (ws) => {
      const send = (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m));
      open.add(send);
      send({ type: "hello", app: "ofp-link", ...(port ? { tablet: true } : {}) });
      if (last) send(last);
      return (raw) => {
        const m = JSON.parse(raw);
        if (m.type !== "relay") return m;
        if (m.msg.kind === "settings") last = raw;
        for (const f of open) if (f !== send) f(raw);
      };
    };
    const now = Date.now();
    const at = (m) => new Date(now + m * 60_000).toISOString();
    const ofp = {
      fetch: { status: "Success" }, general: { icao_airline: "EZY", flight_number: "8601", initial_altitude: "37000", gc_distance: "900" }, atc: { callsign: "EZY8601" },
      origin: { icao_code: "EGKK", pos_lat: "51.1481", pos_long: "-0.1903", name: "GATWICK" }, destination: { icao_code: "LEMG", pos_lat: "36.6749", pos_long: "-4.4991", name: "MALAGA" },
      times: { sched_out: at(28), est_out: at(28), sched_block: "02:40:00", taxi_out: "00:15:00" }, aircraft: { icaocode: "A20N", name: "A320neo", reg: "G-ABCD" }, weights: { pax_count: "174" }, params: { time_generated: at(-60) }, navlog: [],
    };
    const site = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await site.addInitScript(SEED);
    await site.route(/simbrief\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(ofp) }));
    await site.route(/open-meteo|vatsim|ivao/, (r) => r.abort());
    await site.routeWebSocket(/localhost:47800/, (ws) => {
      const relay = join1(ws);
      ws.onMessage((raw) => {
        if (relay(raw)?.type === "tabletPair") {
          code = "135790";
          ws.send(JSON.stringify({ type: "tabletCode", code, seconds: 300, urls: ["http://100.101.1.2:47801/", "http://192.168.1.20:47801/"] }));
        }
      });
    });
    const pc = await site.newPage();
    await pc.goto(`${base}/board?tab=gate&sb=example-pilot&feed=link`, { waitUntil: "load" });
    await pc.locator("#stream-design .st-chip.is-on").waitFor();
    const hidden = (await pc.locator(".pt").count()) === 0;
    port = true;
    await pc.reload({ waitUntil: "load" });
    const tctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    await tctx.route("http://tablet.test/**", (r) => {
      const f = resolve("tower/tablet", `.${new URL(r.request().url()).pathname.replace(/\/$/, "/index.html")}`);
      return existsSync(f) ? r.fulfill({ status: 200, contentType: TYPES[extname(f)] ?? "application/octet-stream", body: readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
    });
    await tctx.routeWebSocket(/tablet\.test\/ws/, (ws) => {
      let relay = null;
      ws.onMessage((raw) => {
        if (relay) {
          sent.push(raw);
          return void relay(raw);
        }
        const m = JSON.parse(raw);
        if (m.type === "pair" ? m.code === code : m.token === "t1") {
          ws.send(JSON.stringify(m.type === "pair" ? { type: "paired", token: "t1" } : { type: "authed" }));
          relay = join1(ws);
        } else {
          ws.send(JSON.stringify({ type: "denied", reason: m.type === "pair" ? "wrong code" : "not paired" }));
          ws.close();
        }
      });
    });
    const t = await tctx.newPage();
    const errors = [];
    t.on("pageerror", (e) => errors.push(e.message));
    t.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
    await t.goto("http://tablet.test/", { waitUntil: "load" });

    // pairing: the code only from the PC's button
    await pc.getByRole("button", { name: "Pair a tablet" }).click();
    const shownCode = (await pc.locator(".pt-num").textContent()).trim();
    const ways = await pc.locator(".pt-urls > div").evaluateAll((l) => l.map((e) => [...e.children].map((c) => c.textContent).join(" ")).join(", "));
    hidden && ways === "On your home Wi-Fi http://192.168.1.20:47801/, With Tailscale http://100.101.1.2:47801/" ? pass("tablet: no button without the tablet port; each address says which way in it is") : fail(`tablet: button hidden ${hidden}, addresses ${ways}`);
    await t.fill("#code", "000000");
    await t.click("#pair .main");
    await t.waitForFunction(() => /wrong/.test(document.querySelector("#pair-note").textContent));
    await t.fill("#code", shownCode);
    await t.click("#pair .main");
    await t.locator("#state.on").waitFor();
    pass("tablet: a wrong code is refused with a reason, the PC's code pairs");

    // designs and options, both ways
    await pc.locator("#stream-design .dk-send").click();
    const card = pc.locator("#stream-design");
    await card.getByRole("radio", { name: /Approach chart/ }).check();
    const on = (n) => t.waitForFunction((x) => document.querySelector(".designs [aria-checked=true]")?.textContent === x, n, { timeout: 4000 }).then(() => true, () => false);
    const bad = [];
    if (!(await on("Approach chart"))) bad.push("a change on the PC doesn't arrive");
    const pcNames = await card.locator(".sdc-item").evaluateAll((l) => l.map((e) => e.querySelector("span").firstChild.textContent));
    const tNames = await t.locator(".designs button").evaluateAll((l) => l.map((e) => e.textContent));
    if (pcNames.join() !== tNames.join()) bad.push(`designs ${pcNames} / ${tNames}`);
    for (const n of [...pcNames].reverse()) {
      await t.locator(".designs button").nth(tNames.indexOf(n)).click();
      const ok = await pc.waitForFunction((x) => document.querySelector("#stream-design .sdc-item input:checked")?.closest("label").querySelector("span").firstChild.textContent === x, n, { timeout: 4000 }).then(() => true, () => false);
      if (!ok) bad.push(`${n} doesn't reach the PC`);
    }
    for (const group of ["Flying", "Flying, size", "Radio", "Cinematic", "Ending"]) {
      const mine = t.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio");
      const theirs = card.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio");
      const [a, b] = [await mine.allTextContents(), await theirs.allTextContents()];
      if (a.join() !== b.join()) bad.push(`${group}: ${a} / ${b}`);
      for (let i = a.length - 1; i >= 0; i--) {
        await mine.nth(i).click();
        await theirs.nth(i).and(pc.locator("[aria-checked=true]")).waitFor({ timeout: 4000 }).catch(() => bad.push(`${group} ${a[i]} doesn't reach the PC`));
      }
    }
    for (const [name, first] of [["Show the game in a window on the Ending", false], ["Show each step of the flight", true]]) {
      const pcBox = card.getByRole("checkbox", { name });
      const was = await pcBox.isChecked();
      await t.getByRole("switch", { name }).click();
      const ok = await pc.waitForFunction(([n, w]) => [...document.querySelectorAll("#stream-design input[type=checkbox]")].find((e) => e.closest("label").textContent.includes(n))?.checked === !w, [name, was], { timeout: 4000 }).then(() => true, () => false);
      if (was !== first || !ok) bad.push(`"${name}" doesn't reach the PC (${was})`);
    }
    bad.length ? fail(`tablet: ${bad.join(" | ")}`) : pass("tablet: the seven designs and every option have the site's names and reach the gate screen");

    // the HUD's switches: the same list, each one reaches the gate screen
    await t.getByRole("tab", { name: "HUD" }).click();
    await pc.locator("#hud-overlays .dk-send").click();
    const list = (p, s) => p.locator(s).evaluateAll((l) => l.map((e) => `${e.querySelector("span").firstChild.textContent.trim()}=${e.querySelector("input").checked}`).join("|"));
    const same = async () => {
      for (let i = 0; i < 40; i++) {
        if ((await list(t, "#p-hud .sw")) === (await list(pc, "#ho-b .ho-sw"))) return true;
        await t.waitForTimeout(50);
      }
      return false;
    };
    const before = await same();
    const boxes = t.locator("#p-hud .sw input");
    for (let i = (await boxes.count()) - 1; i >= 0; i--) if (await boxes.nth(i).isEnabled()) await boxes.nth(i).click();
    before && (await same()) ? pass("tablet: the HUD's switches are the site's, and each reaches the gate screen") : fail(`tablet: HUD ${await list(t, "#p-hud .sw")} / ${await list(pc, "#ho-b .ho-sw")}`);

    const named = await t.evaluate(() => [["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5], ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0], ["Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X)", 5], ["Mozilla/5.0 (Linux; Android 15)", 5]].map(([userAgent, maxTouchPoints]) => deviceName({ userAgent, maxTouchPoints })).join());
    named === "iPad,Mac,iPad,Android" ? pass("tablet: an iPad is named iPad and a Mac is named Mac") : fail(`tablet: names ${named}`);

    // parts it doesn't know go back as they came; a reload needs no code
    for (const f of open) f(last.replace('"q":"', '"q":"zz=keep%2Bme&'));
    sent.length = 0;
    await t.getByRole("tab", { name: "Live" }).click();
    await t.getByRole("button", { name: "+5 min" }).click();
    await t.waitForTimeout(200);
    const kept = sent.some((x) => x.includes("zz=keep%2Bme") && x.includes("late=5"));
    await t.reload({ waitUntil: "load" });
    await t.locator("#controls").waitFor({ timeout: 5000 });
    kept ? pass("tablet: settings it doesn't know are kept; a reload comes back without a code") : fail(`tablet: unknown settings lost ${sent[0]}`);

    const wide = [];
    for (const w of [390, 820, 1180])
      for (const name of ["Design", "Live", "HUD"]) {
        await t.setViewportSize({ width: w, height: 900 });
        await t.getByRole("tab", { name }).click();
        const r = await t.evaluate(() => [document.documentElement.scrollWidth - window.innerWidth, [...document.querySelectorAll("button,.sw")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 48).length]);
        if (r[0] > 0 || r[1]) wide.push(`${name} ${w}: ${r}`);
      }
    wide.length || errors.length ? fail(`tablet: ${[...wide, ...errors].join(" | ")}`) : pass("tablet: no sideways scroll at 390, 820 and 1180, every control at least 48 px, no errors");
    await tctx.close();
    await site.close();
  });

  /* ---------- 1.22.17: the seven stream designs: one source per scene, one design for all ---------- */
  await section("stream designs", async () => {
    const pops = await import(join(process.cwd(), "src/lib/stream/pops.ts"));
    {
      const ev = (key, text, t) => ({ key, text, t });
      const seen = new Set();
      const say = (l) => pops.onScreen(l).map((x) => `${x.pop.name} ${x.pop.text}`).join();
      let on = pops.nextPops([], [ev("flaps", "Flaps 2", 1), ev("autobrake", "Autobrake RTO", 1), ev("odd", "Beeps", 1)], seen, 1000);
      const first = say(on);
      on = pops.nextPops(on, [ev("flaps", "Flaps 2", 1), ev("flaps", "Flaps 3", 2), ev("gear", "Gear DOWN", 2)], seen, 4000);
      const second = say(on);
      const later = pops.nextPops(on, [], seen, 9001);
      first === "Flaps 2,Autobrake RTO,Cockpit Beeps" && second === "Flaps 3,Autobrake RTO,Cockpit Beeps,Gear DOWN" && on[0].until === 9000 && later.length === 0
        ? pass("stream designs: pop-ups are the cockpit's changes only, 5 s each, none dropped; the same part again takes its card's place")
        : fail(`stream designs: pop-ups ${JSON.stringify({ first, second, on, later })}`);
      // nine changes: four at once, the rest after them; pairs in the same state on one card, apart when they differ
      const nine = pops.nextPops([], ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((k) => ev(k, `${k} On`, 1)), new Set(), 0);
      const turns = [nine];
      while (turns.at(-1).length) turns.push(pops.nextPops(turns.at(-1), [], new Set(), turns.length * 5000));
      const pair = pops.nextPops([], [ev("light:landingL", "Left landing light On", 1), ev("light:landingR", "Right landing light On", 1), ev("eng2", "Engine 2 On", 1)], seen, 0);
      const pair2 = pops.nextPops(pair, [ev("eng1", "Engine 1 On", 2), ev("light:landingR", "Right landing light Off", 3)], seen, 1000);
      turns.map((l) => pops.onScreen(l).length).join() === "4,4,1,0" && say(pair) === "Landing lights On,Engine 2 On" && say(pair2) === "Right landing light Off,Engines 1 and 2 On"
        ? pass("stream designs: at most four pop-ups at once, the others wait their turn; pairs share a card")
        : fail(`stream designs: queue ${turns.map((l) => pops.onScreen(l).length)}, pairs ${say(pair)} | ${say(pair2)}`);
    }
    {
      // every part of the Fenix, one at a time: from what OFP Tower sends to the change's words
      const ck = await import(join(process.cwd(), "src/lib/feed/cockpit.ts")), dk = await import(join(process.cwd(), "src/lib/feed/deck.ts"));
      const L = "L:S_OH_";
      const S0 = { onGround: true, engines: [true, true], parkBrake: true, seatbelts: false, noSmoking: "auto", emerExitLt: "arm", beacon: false, doors: [100, 0, 0, 0], xpdrMode: "STBY", xpdrCode: "1000", radio: { com1: { freq: "121.800" }, com2: null } };
      const P0 = { [L + "EXT_LT_STROBE"]: 1, [L + "EXT_LT_NAV_LOGO"]: 1, [L + "EXT_LT_NOSE"]: 0, [L + "EXT_LT_RWY_TURNOFF"]: 0, [L + "EXT_LT_WING"]: 0, [L + "EXT_LT_LANDING_L"]: 0, [L + "EXT_LT_LANDING_R"]: 0, [L + "EXT_LT_LANDING_BOTH"]: 0, "L:S_FC_FLAPS": 0, "L:S_MIP_GEAR": 1, "GEAR TOTAL PCT EXTENDED": 1, "L:A_FC_SPEEDBRAKE": 1, "L:I_MIP_AUTOBRAKE_LO_L": 0, "L:I_MIP_AUTOBRAKE_MED_L": 0, "L:I_MIP_AUTOBRAKE_MAX_L": 0, "L:I_FCU_AP1": 0, "L:I_FCU_AP2": 0, "L:I_FCU_ATHR": 0, "L:S_ENG_MASTER_1": 1, "L:S_ENG_MASTER_2": 1, "L:S_ENG_MODE": 1, [L + "ELEC_APU_MASTER"]: 0, [L + "ELEC_APU_START"]: 4, [L + "PNEUMATIC_APU_BLEED"]: 0, [L + "PNEUMATIC_PACK_1"]: 1, [L + "PNEUMATIC_PACK_2"]: 1, [L + "ELEC_BAT1"]: 1, [L + "ELEC_BAT2"]: 1, [L + "ELEC_EXT_PWR"]: 2, "L:I_OH_ELEC_EXT_PWR_L": 0, "L:I_OH_ELEC_EXT_PWR_U": 1, [L + "INT_LT_DOME"]: 0, [L + "NAV_IR1_MODE"]: 1, [L + "PNEUMATIC_ENG1_ANTI_ICE"]: 0, [L + "PNEUMATIC_ENG2_ANTI_ICE"]: 0, [L + "PNEUMATIC_WING_ANTI_ICE"]: 0, [L + "PROBE_HEAT"]: 0, "KOHLSMAN SETTING MB:1": 1003 };
      const run = (...steps) => {
        const held = new Map();
        let s = S0, p = P0, add = ck.cockpitChanges(held, ck.cockpitParts(s, dk.aircraftStatus(p), p, true), 0);
        if (add.length) return "found at the start";
        let t = 0;
        // a reading a second; [s, p, n]: the step lasts n of them (3 when left out)
        for (const [ds, dp, n = 3] of steps) {
          s = { ...s, ...ds }; p = { ...p, ...dp };
          add = [];
          for (let i = 0; i < n; i++) add.push(...ck.cockpitChanges(held, ck.cockpitParts(s, dk.aircraftStatus(p), p, true), (t += 1000)));
        }
        return Object.assign(add.map((e) => e.text).join(), { add, s });
      };
      const say = (...a) => String(run(...a));
      const want = [
        [{ parkBrake: false }, {}, "Parking brake Released"], [{ seatbelts: true }, {}, "Seat belts On"], [{ noSmoking: "on" }, {}, "No smoking On"], [{ emerExitLt: "off" }, {}, "Exit lights Off"], [{ beacon: true }, {}, "Beacon On"],
        [{ doors: [0, 0, 0, 0] }, {}, "Door Closed"], [{ doors: [100, 0, 0, 30] }, {}, ""], [{ xpdrMode: "TA/RA" }, {}, "Transponder TA/RA"], [{ xpdrCode: "2201" }, {}, "Squawk 2201"], [{ radio: { com1: { freq: "118.500" }, com2: null } }, {}, "COM 1 118.500"],
        [{}, { [L + "EXT_LT_STROBE"]: 2 }, "Strobe On"], [{}, { [L + "EXT_LT_NAV_LOGO"]: 0 }, "Nav lights Off"], [{}, { [L + "EXT_LT_NOSE"]: 2 }, "Nose light Take-off"], [{}, { [L + "EXT_LT_RWY_TURNOFF"]: 1 }, "Turn-off lights On"], [{}, { [L + "EXT_LT_WING"]: 1 }, "Wing lights On"],
        [{}, { [L + "EXT_LT_LANDING_L"]: 2, [L + "EXT_LT_LANDING_R"]: 2, [L + "EXT_LT_LANDING_BOTH"]: 2 }, "Left landing light On,Right landing light On"], [{}, { "L:S_FC_FLAPS": 4 }, "Flaps Full"], [{}, { "L:A_FC_SPEEDBRAKE": 0 }, "Spoilers Armed"], [{}, { "L:A_FC_SPEEDBRAKE": 2.4 }, "Spoilers Out"], [{}, { "L:I_MIP_AUTOBRAKE_MAX_L": 1 }, "Autobrake Max"],
        [{}, { "L:I_FCU_AP1": 1 }, "Autopilot 1 On"], [{}, { "L:I_FCU_ATHR": 1 }, "Autothrust On"], [{}, { "L:S_ENG_MASTER_2": 0 }, "Engine 2 Off"], [{}, { "L:S_ENG_MODE": 2 }, "Engine mode Ignition"], [{}, { [L + "ELEC_APU_MASTER"]: 1 }, "APU master On"], [{}, { [L + "ELEC_APU_START"]: 6 }, "APU Start"], [{}, { [L + "ELEC_APU_START"]: 0 }, ""],
        [{}, { [L + "PNEUMATIC_APU_BLEED"]: 1 }, "APU bleed On"], [{}, { [L + "PNEUMATIC_PACK_1"]: 0 }, "Pack 1 Off"], [{}, { [L + "ELEC_BAT2"]: 0 }, "Battery 2 Off"], [{}, { [L + "ELEC_EXT_PWR"]: 4 }, ""], [{}, { "L:I_OH_ELEC_EXT_PWR_L": 1, "L:I_OH_ELEC_EXT_PWR_U": 0 }, "External power On"], [{}, { "L:I_OH_ELEC_EXT_PWR_L": 1 }, ""], [{}, { [L + "INT_LT_DOME"]: 2 }, "Dome light On"], [{}, { [L + "NAV_IR1_MODE"]: 0 }, "IR 1 Off"],
        [{}, { [L + "PNEUMATIC_ENG1_ANTI_ICE"]: 1 }, "Engine 1 anti-ice On"], [{}, { [L + "PNEUMATIC_ENG2_ANTI_ICE"]: 1 }, "Engine 2 anti-ice On"], [{}, { [L + "PNEUMATIC_WING_ANTI_ICE"]: 1 }, "Wing anti-ice On"], [{}, { [L + "PROBE_HEAT"]: 1 }, "Probe heat On"], [{}, { "KOHLSMAN SETTING MB:1": 1013.25 }, "Altimeter Standard"],
      ];
      const off = want.map(([s, p, w]) => [w, say([s, p])]).filter(([w, g]) => w !== g);
      const gear = say([{ onGround: false }, {}], [{}, { "L:S_MIP_GEAR": 0, "GEAR TOTAL PCT EXTENDED": 0.4 }], [{}, { "GEAR TOTAL PCT EXTENDED": 0 }]);
      const cut = { "L:S_ENG_MASTER_1": 0, "L:S_ENG_MASTER_2": 0 };
      const lampTest = say([{ engines: [false, false] }, cut], [{}, { "L:I_FCU_AP1": 1, "L:I_FCU_AP2": 1, "L:I_FCU_ATHR": 1 }]);
      const gone = run([{ onGround: false }, {}], [{}, { [L + "ELEC_BAT1"]: 0, [L + "ELEC_BAT2"]: 0, [L + "NAV_IR1_MODE"]: 0 }]);
      const both = run([{ engines: [false, false] }, { [L + "ELEC_BAT1"]: 0, [L + "ELEC_BAT2"]: 0 }]);
      off.length || gear !== "Landing gear Up" || lampTest !== "" || !ck.loading(gone.add, false) || ck.loading(both.add, true) || say([{}, { [L + "PROBE_HEAT"]: undefined }]) !== ""
        ? fail(`stream designs: cockpit changes ${JSON.stringify({ off, gear, lampTest, gone: String(gone), both: String(both) })}`)
        : pass(`stream designs: ${want.length} changes on the Fenix each say what moved; the gear once it is up; not the light test, a press counter, or the aircraft unloading`);
    }
    {
      // 1.23.4: a light that flickers and a lever on its way (the owner's flight, 22 Dec 2026) are no change until they hold
      const ck = await import(join(process.cwd(), "src/lib/feed/cockpit.ts")), dk = await import(join(process.cwd(), "src/lib/feed/deck.ts"));
      const base = { "L:S_FC_FLAPS": 0, "L:S_MIP_GEAR": 0, "L:A_FC_SPEEDBRAKE": 1, "L:I_MIP_AUTOBRAKE_LO_L": 0, "L:I_MIP_AUTOBRAKE_MED_L": 0, "L:I_MIP_AUTOBRAKE_MAX_L": 0, "L:I_OH_ELEC_EXT_PWR_L": 0, "L:I_OH_ELEC_EXT_PWR_U": 1 };
      const says = (key, vals, every = 1000, more = {}) => {
        const held = new Map(), out = [];
        vals.forEach((v, i) => {
          const p = { ...base, ...more, [key]: v };
          for (const e of ck.cockpitChanges(held, ck.cockpitParts({ onGround: false, engines: [true, true] }, dk.aircraftStatus(p), p, true), i * every)) out.push(`${e.text}@${(i * every) / 1000}`);
        });
        return out.join();
      };
      const sb = "L:A_FC_SPEEDBRAKE", med = "L:I_MIP_AUTOBRAKE_MED_L", ext = "L:I_OH_ELEC_EXT_PWR_L";
      const got = [
        says(med, [1, 1, 0, 1, 1, 1, 1]), says(med, [1, 0, 1, 0, 1, 0, 1, 1], 500), says(med, [0, 1, 1, 1]), says(med, [1, 0, 0, 0]),
        says(sb, [1, 1.3, 1.4, 1.3, 1.4, 2.1, 2.4, 2.7, 3, 3]), says(sb, [3, 2.6, 2, 1.7, 1, 1, 1]), says(sb, [0, 0.4, 1, 1.8, 3, 3, 3]),
        says(ext, [0, 0, 1, 1, 1], 1000, { "L:I_OH_ELEC_EXT_PWR_U": 0 }), says(ext, [0, 1, 1, 1, 1, 0, 0, 0]),
      ].join("|");
      got === "||Autobrake Medium@3|Autobrake Off@3|Spoilers Out@3|Spoilers Retracted@6|Spoilers Out@5|External power On@4|"
        ? pass("stream designs: a flickering autobrake light, a lever passing through and the light test say nothing; a real change shows once it has held")
        : fail(`stream designs: settling ${got}`);
    }
    const AP = { EHAM: [52.3086, 4.7639], LIRN: [40.886, 14.2908], LFPO: [48.7233, 2.3794], EDDF: [50.0267, 8.5584], LESU: [42.3386, 1.4092], LIRF: [41.8003, 12.2389], EGKK: [51.1481, -0.1903], LEMG: [36.6749, -4.4991], EGLL: [51.4706, -0.4619], SBGL: [-22.8099, -43.2505], LSZH: [47.4647, 8.5492], LPPT: [38.7813, -9.1359], EFHK: [60.3172, 24.9633], OJAI: [31.7226, 35.9932], RJTT: [35.5523, 139.7797], EGGW: [51.8747, -0.3683], LHBP: [47.4369, 19.2556] };
    const FL = { u2: ["EZY", "8601", "EGKK", "LEMG", "A20N", 900], rio: ["BAW", "249", "EGLL", "SBGL", "B772", 4990], lx: ["SWR", "2084", "LSZH", "LPPT", "A20N", 942], ba: ["BAW", "2662", "EGLL", "LEMG", "A320", 900], lh: ["DLH", "1148", "LSZH", "LEMG", "A20N", 700], sk: ["SAS", "4711", "EGLL", "LEMG", "A20N", 900], rj: ["RJA", "111", "OJAI", "EGLL", "B789", 2000], wz: ["WZZ", "2206", "EGGW", "LHBP", "A21N", 800], hv: ["TRA", "5051", "EHAM", "LIRN", "A21N", 720], to: ["TVF", "3051", "LFPO", "LPPT", "A20N", 780], w4: ["WMT", "2206", "EGGW", "LHBP", "A21N", 800], w9: ["WUK", "2206", "EGGW", "LHBP", "A21N", 800], ay: ["FIN", "1331", "EFHK", "EGLL", "A321", 1000], tyo: ["FIN", "61", "EFHK", "RJTT", "A359", 4800] };
    const open = async (k, state, q, { relay = null, change = false, traffic = "", radio = undefined, utc = null, vatsim = null, from = null, rwy = "" } = {}) => {
      const [al, fn, o0, d, ty, nm] = FL[k], o = from ?? o0;
      const now = utc ?? Date.now();
      const out = new Date(state === "gate" ? now + 28 * 60_000 : now - 60 * 60_000).toISOString();
      const ofp = {
        fetch: { status: "Success" }, general: { icao_airline: al, flight_number: fn, initial_altitude: "37000", gc_distance: String(nm) }, atc: { callsign: al + fn },
        origin: { icao_code: o, pos_lat: String(AP[o][0]), pos_long: String(AP[o][1]), name: o, plan_rwy: rwy }, destination: { icao_code: d, pos_lat: String(AP[d][0]), pos_long: String(AP[d][1]), name: d },
        times: { sched_out: out, est_out: out, sched_block: "02:40:00", taxi_out: "00:15:00" }, aircraft: { icaocode: ty, name: ty, reg: "G-ABCD" }, weights: { pax_count: "174" }, params: { time_generated: new Date(now).toISOString() }, navlog: [],
      };
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" });
      await ctx.addInitScript(SEED);
      if (utc) await ctx.clock.setFixedTime(utc);
      await ctx.route(/simbrief\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(ofp) }));
      await ctx.route(/vatsim\.net|ivao\.aero/, (r) => (vatsim && r.request().url().includes("vatsim") ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(vatsim(r.request().url())) }) : r.abort())); // the real traffic would come and go in the lists
      const said = [];
      await ctx.routeWebSocket(/localhost:47800/, (ws) => {
        const send = (m) => ws.send(JSON.stringify(m));
        ws.onMessage((raw) => said.push(JSON.parse(String(raw)).msg));
        send({ type: "hello", app: "OFP Tower" });
        send({ type: "probe", full: true, v: { "L:S_FC_FLAPS": 0, "L:S_MIP_GEAR": 0, "L:A_FC_SPEEDBRAKE": 1, "L:S_OH_EXT_LT_BEACON": 1, "L:S_OH_EXT_LT_LANDING_L": 0, "L:S_OH_EXT_LT_LANDING_R": 0, "L:S_OH_EXT_LT_NOSE": 0, "L:S_OH_EXT_LT_RWY_TURNOFF": 0, "L:S_OH_PNEUMATIC_ENG1_ANTI_ICE": 0, "L:I_FCU_AP1": 0, "L:I_FCU_AP2": 0, "KOHLSMAN SETTING MB:1": 1013.25 } });
        if (state === "cruise") for (let i = 60; i >= 0; i--) send({ type: "sample", lat: AP[o][0] + (AP[d][0] - AP[o][0]) * 0.6, lon: AP[o][1] + (AP[d][1] - AP[o][1]) * 0.6, alt: 37_000, pressAlt: 37_000, indAlt: 37_000, gs: 451, ias: 268, hdg: 200, vs: 0, onGround: false, engines: [true, true], beacon: true, ...radio, zulu: ((Date.now() - i * 1000) % 86_400_000) / 1000 });
        // 1.24.5: just off the ground, and just out of the cruise
        if (state === "liftoff" || state === "descent") {
          const G = { onGround: true, engines: [true, true], beacon: true, parkBrake: false, hdg: 200, alt: 200, indAlt: 200, vs: 0 }, A = { ...G, onGround: false };
          const l = state === "liftoff"
            ? [...Array(40).fill([0, { ...G, gs: 0 }]), ...Array(8).fill([0.001, { ...G, gs: 140 }]), ...Array(4).fill([0.003, { ...A, gs: 160, alt: 900, indAlt: 900, vs: 2200 }])]
            : [...Array(5).fill([0, { ...G, gs: 0 }]), ...Array(5).fill([0.001, { ...G, gs: 140 }]), ...Array.from({ length: 200 }, (_, i) => [0.05 + i * 1e-4, { ...A, gs: 400, alt: 5000 + i * 160, indAlt: 5000 + i * 160, vs: 2200 }]), ...Array(200).fill([0.6, { ...A, gs: 451, alt: 37_000, indAlt: 37_000 }]), ...Array.from({ length: 60 }, (_, i) => [0.75, { ...A, gs: 440, alt: 37_000 - i * 40, indAlt: 37_000 - i * 40, vs: -2200 }])];
          l.forEach(([k, v], i) => send({ type: "sample", ...v, lat: AP[o][0] + (AP[d][0] - AP[o][0]) * k, lon: AP[o][1] + (AP[d][1] - AP[o][1]) * k, zulu: ((Date.now() - (l.length - i) * 1000) % 864e5) / 1000 }));
        }
        // 1.24.9: loaded after the flight: the summary, then the aircraft parked at the destination
        if (state === "over") {
          send({ type: "summary", v: 1, flight: { origin: o, destination: d, flightNumber: "DLH64U", callsign: null }, times: { out: now - 172 * 6e4, off: now - 160 * 6e4, on: now - 11 * 6e4, in: now - 4 * 6e4 }, runways: { departure: "18", arrival: "30" }, landing: { fpm: -290 }, fuel: {}, complete: true });
          send({ type: "sample", lat: AP[d][0], lon: AP[d][1], alt: 240, gs: 0, hdg: 300, vs: 0, wind: [300, 8], onGround: true, engines: [false, false], beacon: false, parkBrake: true, zulu: (now % 864e5) / 1000 });
        }
        // 1.24.3: the stands of the airport the aircraft is at, and a flight up to the approach, the taxi in or the gate
        const here = state === "gate" ? o : d;
        send({ type: "stands", airport: here, stands: [{ name: state === "gate" ? "24" : "B42", lat: AP[here][0], lon: AP[here][1], radius: 20 }] });
        if (state === "gate") send({ type: "sample", lat: AP[o][0], lon: AP[o][1], alt: 200, gs: 0, hdg: 248, vs: 0, onGround: true, engines: [false, false], beacon: false, parkBrake: true, zulu: (now % 864e5) / 1000 });
        if (["approach", "taxiIn", "parked"].includes(state)) {
          const air = { onGround: false, engines: [true, true], beacon: true, parkBrake: false, hdg: 200 }, down = { ...air, onGround: true, alt: 100, indAlt: 100, vs: 0 };
          const legs = [[0.6, { ...air, gs: 451, alt: 37_000, indAlt: 37_000, vs: 0, wind: [110, 60] }], [0.985, { ...air, gs: 148, alt: 2100, indAlt: 2100, vs: -750, wind: [240, 17] }], [1, { ...down, gs: 120, landingRate: -142 }], [1, { ...down, gs: 14 }], [1, { ...down, gs: 0, parkBrake: true, engines: [false, false], beacon: false }]].slice(0, state === "approach" ? 2 : state === "taxiIn" ? 4 : 5);
          let t = now - legs.length * 60_000;
          for (const [k, v] of legs) for (let i = 0; i < 50; i++) send({ type: "sample", ...v, lat: AP[o][0] + (AP[d][0] - AP[o][0]) * k, lon: AP[o][1] + (AP[d][1] - AP[o][1]) * k, zulu: ((t += 1100) % 864e5) / 1000 });
        }
        // flights at the destination: leaving ("dep"), coming in ("arr")
        const row = (i, x) => ({ callsign: `BAW${100 + i}`, parking: `Gate A${i}`, state: "sleep", ...x });
        if (traffic) send({ type: "traffic", airport: d, aircraft: [
          ...(/dep/.test(traffic) ? [1, 2, 3, 4, 5].map((i) => row(i, { from: d, to: "EGLL", etd: now / 1000 + i * 600, lat: AP[d][0], lon: AP[d][1], onGround: true })) : []),
          ...(/arr/.test(traffic) ? [6, 7, 8, 9].map((i) => row(i, { from: "EGKK", to: d, eta: now / 1000 + i * 300, lat: AP[d][0] + i / 4, lon: AP[d][1], alt: 20_000, gs: 380, onGround: false })) : []),
        ] });
        if (change) setTimeout(() => send({ type: "probe", v: change === true ? { "L:S_FC_FLAPS": 2 } : change }), 2500);
        if (relay) setTimeout(() => send({ type: "relay", channel: "stream", msg: { kind: "settings", q: relay } }), 1500);
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&${q}`, { waitUntil: "load" });
      await page.waitForSelector(".sd .s", { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(1200);
      return { ctx, page, errors, said };
    };
    // how much of the screen shows the game behind it (alpha 0), from the page's own picture
    const clear = async (page) => {
      const b64 = (await page.screenshot({ omitBackground: true })).toString("base64");
      return page.evaluate(async (src) => {
        const im = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
        const c = new OffscreenCanvas(192, 108).getContext("2d");
        c.drawImage(im, 0, 0, 192, 108);
        const d = c.getImageData(0, 0, 192, 108).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] === 0) n++;
        return Math.round((n / (192 * 108)) * 100);
      }, b64);
    };
    // every design and scene: drawn, nothing made up or broken, solid or open to the game as it should be
    const bad = [];
    const seenClear = {};
    for (const d of ["livery", "pass", "poster", "chart", "light", "classic", "swiss"])
      for (const [scene, state] of [["start", "gate"], ["preview", "gate"], ["flying", "cruise"], ["cinematic", "cruise"], ["brb", "cruise"], ["ending", "cruise"]]) {
        const k = d === "swiss" ? "lx" : scene === "preview" || scene === "brb" ? "rio" : "u2";
        const o = await open(k, state, `scene=${scene}&sd=${d}`);
        const text = await o.page.locator(".sd").innerText().catch(() => "");
        const c = await clear(o.page);
        (seenClear[scene] ??= []).push(c);
        const ok = text.trim().length > 5 && !/undefined|NaN|null|\[object/.test(text) && !o.errors.length && (scene === "start" || scene === "ending" ? c === 0 : scene === "flying" ? c > 85 : scene === "cinematic" ? c > 60 : c >= 8 && c < 97);
        if (!ok) bad.push(`${d} ${scene}: clear ${c}% ${o.errors[0] ?? ""} "${text.replace(/\s+/g, " ").slice(0, 60)}"`);
        await o.ctx.close();
      }
    bad.length ? fail(`stream designs: ${bad.join(" | ")}`) : pass(`stream designs: seven designs x six scenes draw without errors; Start and Ending solid, the game shows through the rest (${JSON.stringify(seenClear)})`);
    // 1.23.3: the Ending's window for the game: the same quarter of the screen in every design, and nothing else see-through
    {
      const bad = [];
      const hole = async (page) => {
        const b64 = (await page.screenshot({ omitBackground: true })).toString("base64");
        return page.evaluate(async (src) => {
          const im = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
          const c = new OffscreenCanvas(1920, 1080).getContext("2d");
          c.drawImage(im, 0, 0);
          const d = c.getImageData(0, 0, 1920, 1080).data;
          const r = [1e4, 1e4, -1, -1];
          for (let i = 0; i < 1920 * 1080; i++) if (d[i * 4 + 3] === 0) { const x = i % 1920, y = Math.floor(i / 1920); r[0] = Math.min(r[0], x); r[1] = Math.min(r[1], y); r[2] = Math.max(r[2], x + 1); r[3] = Math.max(r[3], y + 1); }
          return `${r[0]},${r[1]} ${r[2] - r[0]}x${r[3] - r[1]}`;
        }, b64);
      };
      const jobs = ["livery", "pass", "poster", "chart", "light", "classic", "swiss"].flatMap((d) => [[d, "conn"], [d, "nolist"]]);
      await Promise.all(Array.from({ length: 3 }, async () => {
        for (let j; (j = jobs.shift()); ) {
          const [d, list] = j;
          const o = await open(d === "swiss" ? "lx" : "u2", "cruise", `scene=ending&sd=${d}.${list}.win`, { traffic: "dep,arr" });
          const h = await hole(o.page);
          const n = await o.page.locator(".sd .bd p").count();
          const under = await o.page.evaluate(() => [...document.querySelectorAll(".sd .bd p, .sd .kv")].filter((e) => { const q = e.getBoundingClientRect(); return q.bottom > 1080 || q.right > 1920 || (q.right > 900 && q.left < 1860 && q.bottom > 60 && q.top < 600); }).length);
          if (h !== "900,60 960x540" || (list === "conn" ? n < 4 : n) || under || o.errors.length) bad.push(`${d}.${list}: window ${h}, ${n} rows, ${under} misplaced ${o.errors[0] ?? ""}`);
          await o.ctx.close();
        }
      }));
      bad.length ? fail(`stream designs: the Ending's window ${bad.join(" | ")}`) : pass("stream designs: the Ending's window for the game is 960 x 540 at 900, 60 in every design, with and without a list, nothing over it");
    }
    // the Ending's lists: both in turn unless one is chosen; the only one with flights stays
    {
      const heads = async (page) => (await page.locator(".sd .bd h4").allTextContents()).map((h) => h.split(" ")[0]).join();
      const o = await open("u2", "cruise", "scene=ending&sd=classic", { traffic: "dep,arr" });
      const first = await heads(o.page);
      const other = first === "Arrivals" ? "Connections" : "Arrivals";
      const turned = await o.page.waitForFunction((w) => document.querySelector(".sd .bd h4")?.textContent.startsWith(w), other, { timeout: 23_000 }).then(() => true, () => false);
      await o.ctx.close();
      const fixed = [];
      for (const [sd, traffic] of [["classic.arr", "dep,arr"], ["classic.conn", "dep,arr"], ["classic", "dep"], ["classic", "arr"], ["classic.nolist", "dep,arr"]]) {
        const r = await open("u2", "cruise", `scene=ending&sd=${sd}`, { traffic });
        fixed.push(await heads(r.page));
        await r.ctx.close();
      }
      /^(Arrivals|Connections)$/.test(first) && turned && fixed.join("|") === "Arrivals|Connections|Connections|Arrivals|"
        ? pass("stream designs: the Ending shows the connections and the arrivals in turn by default, only one when chosen, and the one that has flights when the other has none")
        : fail(`stream designs: the Ending's lists ${JSON.stringify({ first, turned, fixed })}`);
    }
    // 28 min before push-back is Boarding: the plate's step in navy, Swiss's in its colour, and only that one
    {
      const c = await open("u2", "gate", "scene=start&sd=chart");
      const plate = await c.page.evaluate(() => [...document.querySelectorAll(".stg > span")].filter((e) => getComputedStyle(e).backgroundColor === "rgb(26, 53, 87)").map((e) => e.querySelector("small").textContent));
      await c.ctx.close();
      const w = await open("lx", "gate", "scene=start&sd=swiss");
      const grid = await w.page.evaluate(() => [...document.querySelectorAll(".h-tab p")].filter((e) => getComputedStyle(e).color === "rgb(227, 0, 27)").map((e) => e.querySelector("small").textContent));
      await w.ctx.close();
      plate.join() === "Boarding" && grid.join() === "Boarding" ? pass("stream designs: Start marks the step the flight is at (Boarding) on the plate and in Swiss") : fail(`stream designs: Start's step ${JSON.stringify({ plate, grid })}`);
    }
    // no countdown set: "Starting soon" on one line inside its place, in every design; Livery's clear of the aircraft
    {
      const bad = [];
      for (const [air, sd] of [["ba", "livery"], ["u2", "livery"], ["lh", "livery"], ["sk", "livery"], ["ay", "livery"], ["rj", "livery"], ["wz", "livery"], ["hv", "livery"], ["ba", "pass"], ["ba", "poster"], ["ba", "chart"], ["ba", "light"], ["ba", "classic"], ["lx", "swiss"]]) {
        const s = await open(air, "gate", `scene=start&sd=${sd}`);
        await s.page.waitForTimeout(400);
        const r = await s.page.evaluate(() => {
          // British Airways cuts each word from cloth: together they say it, and each fits its own piece
          const cloth = [...document.querySelectorAll(".sd .bw-cut")];
          if (cloth.length) {
            const said = cloth.map((n) => n.querySelector(".on").textContent).join(" ");
            const out = cloth.filter((n) => { const t = n.querySelector(".on").getBBox(), v = n.viewBox.baseVal; return t.x < 0 || t.x + t.width + 7 > v.width; });
            return said === "Starting soon" && !out.length ? "" : `cloth says "${said}", ${out.length} too wide`;
          }
          const e = [...document.querySelectorAll(".sd b")].find((n) => n.textContent === "Starting soon");
          if (!e) return "not drawn";
          const g = document.createRange();
          g.selectNodeContents(e);
          const lines = new Set([...g.getClientRects()].map((q) => Math.round(q.top))).size;
          return lines !== 1 ? `${lines} lines` : e.scrollWidth > e.clientWidth + 1 ? `${e.scrollWidth} in ${e.clientWidth}` : null;
        });
        if (r) bad.push(`${sd} ${air}: ${r}`);
        await s.ctx.close();
      }
      bad.length ? fail(`stream designs: "Starting soon" ${bad.join(", ")}`) : pass('stream designs: "Starting soon" is one line inside its place in every design');
    }
    // 1.24.0: Livery's own pages for British Airways, easyJet, SAS, Finnair and Royal Jordanian: every scene draws, says nothing broken, and keeps its text inside its place
    {
      const bad = [];
      const jobs = ["ba", "u2", "sk", "ay", "tyo", "rj", "wz", "hv"].flatMap((k) => [["start", "gate"], ["preview", "gate"], ["flying", "cruise"], ["flying", "cruise", ".icon"], ["cinematic", "cruise", ".tapes"], ["brb", "cruise"], ["ending", "cruise"], ["ending", "cruise", ".win"], ["ending", "cruise", ".nolist"]].map((j) => [k, ...j]));
      const css = { ba: "a-ba", u2: "a-u2", sk: "a-sk", ay: "a-ay", tyo: "a-ay", rj: "a-rj", wz: "a-wz", hv: "a-hv" };
      await Promise.all([0, 1, 2].map(async () => {
        for (let j; (j = jobs.shift()); ) {
          const [k, scene, state, opt = ""] = j;
          const o = await open(k, state, `scene=${scene}&sd=livery${opt}`, { traffic: "dep,arr" });
          const r = await o.page.evaluate((c) => ({
            own: !!document.querySelector(`.sd .v-air.${c}`),
            text: document.querySelector(".sd")?.innerText ?? "",
            comic: [...document.querySelectorAll(".sd *")].some((e) => /comic/i.test(getComputedStyle(e).fontFamily)),
            over: [...document.querySelectorAll(".sd .fit")].filter((e) => e.scrollWidth > e.clientWidth + 2).map((e) => e.textContent.slice(0, 30)),
            off: [...document.querySelectorAll(".sd .kv, .sd .s-v, .sd h4, .sd .bd p")].filter((e) => { const q = e.getBoundingClientRect(); return q.right > 1921 || q.bottom > 1081 || q.left < -1; }).map((e) => e.textContent.slice(0, 30)),
          }), css[k]);
          const c = await clear(o.page);
          const open_ = scene === "flying" ? c > 70 : scene === "cinematic" ? c > 60 : scene === "start" || (scene === "ending" && opt !== ".win") ? c === 0 : c >= 8;
          if (!r.own || r.comic || r.over.length || r.off.length || o.errors.length || !open_ || /undefined|NaN|null|\[object/.test(r.text) || r.text.trim().length < 5) bad.push(`${k} ${scene}${opt} ${JSON.stringify({ ...r, text: r.text.replace(/\s+/g, " ").slice(0, 60), clear: c, errors: o.errors.slice(0, 1) })}`);
          await o.ctx.close();
        }
      }));
      bad.length ? fail(`stream designs: own pages ${bad.join(" | ")}`) : pass("stream designs: British Airways, easyJet, SAS, Finnair, Royal Jordanian, Wizz Air and Transavia have pages of their own in Livery, 72 of them, with every text inside its place and no Comic Sans");
    }
    // 1.24.3: the strip, the preview and the Ending say what matters now: the gate at the gate, the wind on the approach
    {
      const bad = [];
      const jobs = [["gate", "flying"], ["gate", "start"], ["gate", "preview"], ["approach", "flying"], ["approach", "preview"], ["taxiIn", "flying"], ["parked", "flying"], ["parked", "preview"], ["parked", "ending"], ...["pass", "poster", "chart", "light", "classic", "swiss", "livery"].flatMap((d) => [["approach", "flying", d + ".icon"], ["gate", "start", d]])];
      await Promise.all([0, 1, 2].map(async () => {
        for (let j; (j = jobs.shift()); ) {
          const [state, scene, d = "livery"] = j;
          const o = await open(d.startsWith("swiss") ? "lx" : d === "livery" ? "ay" : "u2", state, `scene=${scene}&sd=${d}`);
          const r = await o.page.evaluate(() => ({ t: document.querySelector(".sd").innerText.replace(/\s+/g, " "), a: [...document.querySelectorAll(".sd .wd")].map((e) => e.style.transform).join(), k: JSON.parse(localStorage.getItem("ofp-planner:ending") ?? "{}").gate ?? null }));
          await o.ctx.close();
          const gate = /gate\W*24/i.test(r.t), stand = /gate[^a-z]*B42/i.test(r.t);
          const ok = state === "gate" ? gate && !stand && !r.a : state === "approach" ? /148/.test(r.t) && /Headwind/i.test(r.t) && /17/.test(r.t) && r.a === "rotate(220deg)" && !stand && !gate && !/Distance|On board/.test(r.t) : state === "taxiIn" ? !stand && !gate && /14 ?kt/.test(r.t) : stand && !gate && (scene !== "ending" || r.k === "B42");
          if (!ok || o.errors.length) bad.push(`${state} ${scene} ${d}: ${r.t.slice(0, 200)} [${r.a}] ${r.k}`);
        }
      }));
      bad.length ? fail(`stream designs: by phase ${bad.join(" | ")}`) : pass("stream designs: the gate shows before departure and once parked (not on the taxi in), the wind with its arrow on the approach, in every design");
    }
    // Flight Preview: both cities are on the map, not behind the sim's window; and no class name is one the site styles too
    {
      const bad = [];
      for (const k of ["u2", "sk", "ay", "rj", "wz", "hv"]) {
        const o = await open(k, "gate", "scene=preview&sd=livery");
        const r = await o.page.evaluate(() => {
          const w = document.querySelector(".sd .win").getBoundingClientRect();
          const ends = [...document.querySelectorAll(".sd .mp > circle, .sd .mp text.ml, .sd .ay-pt, .sd .ay-nm, .sd .rj-gr, .sd .rj-nm")].filter((e) => e.getBoundingClientRect().width > 2).map((e) => e.getBoundingClientRect());
          return { ends: ends.length, hid: ends.filter((q) => q.top < 0 || q.bottom > 1080 || q.right > 1920 || (q.right > w.left && q.left < w.right && q.bottom > w.top && q.top < w.bottom)).length };
        });
        await o.ctx.close();
        if (r.ends !== 4 || r.hid) bad.push(`${k} ${JSON.stringify(r)}`);
      }
      const own = readFileSync("src/app/stream-air.css", "utf8"), site = readdirSync("src/app").filter((n) => n.endsWith(".css") && n !== "stream-air.css").map((n) => readFileSync(join("src/app", n), "utf8")).join("\n");
      const mine = [...new Set(own.match(/\.(?:ez|ss|ay|rj|wz|hv)-[a-z]+/g))], both = mine.filter((c) => new RegExp(`\\${c}(?![\\w-])`).test(site));
      if (both.length || mine.length < 40) bad.push(`classes ${mine.length}, shared with the site: ${both}`);
      bad.length ? fail(`stream designs: Flight Preview ${bad.join(" | ")}`) : pass("stream designs: both cities show on the easyJet, SAS, Finnair, Royal Jordanian, Wizz Air and Transavia preview maps, clear of the sim's window; their styles are their own");
    }
    // Finnair's chart: land is land seen from above the Pole (Antarctica, on the far side, once turned it about)
    {
      const o = await open("tyo", "gate", "scene=preview&sd=livery");
      await o.page.waitForFunction(() => (document.querySelector("#sd-geo path")?.getAttribute("d") ?? "").length > 1000, null, { timeout: 8000 }).catch(() => {});
      const r = await o.page.evaluate(() => {
        const p = document.querySelector("#sd-geo path");
        const hit = (la, lo) => { const c = 2000 * Math.sin(((90 - la) / 2) * (Math.PI / 180)), l = (lo * Math.PI) / 180; const q = p.ownerSVGElement.createSVGPoint(); q.x = 2000 + c * Math.sin(l); q.y = 2000 + c * Math.cos(l); return p.isPointInFill(q); };
        return [hit(62, 100), hit(55, 60), hit(45, -100), hit(89, 0), hit(40, -40), hit(45, -170)].join();
      });
      await o.ctx.close();
      r === "true,true,true,false,false,false" ? pass("stream designs: Finnair's chart from above the Pole has Siberia, the Urals and America as land, and the Arctic, Atlantic and Pacific as sea") : fail(`stream designs: Finnair's chart land ${r}`);
    }
    // Royal Jordanian's map is laid in stones: land and sea in whole 16 px squares, the way red as far as it is flown
    {
      const o = await open("rj", "cruise", "scene=ending&sd=livery.nolist"), g = await open("rj", "gate", "scene=start&sd=livery");
      const read = (q) => q.page.evaluate(() => { const n = (c) => (document.querySelector(`.sd .rj-mo > svg:last-child > .${c}`)?.getAttribute("d").match(/M/g) ?? []).length; const m = document.querySelector(".sd .rj-map"); return { cream: n("rj-c"), red: n("rj-r"), px: getComputedStyle(m).filter, tiles: getComputedStyle(document.querySelector(".sd .rj-st")).backgroundImage, land: (document.querySelector("#sd-geo path")?.getAttribute("d") ?? "").length > 1000 }; });
      await g.page.waitForFunction(() => (document.querySelector("#sd-geo path")?.getAttribute("d") ?? "").length > 1000, null, { timeout: 8000 }).catch(() => {});
      const s = await read(g), e = await read(o);
      await Promise.all([o.ctx.close(), g.ctx.close()]);
      s.land && s.cream > 10 && s.red === 0 && e.red > 10 && s.px.includes("rj-px") && s.tiles.includes("stones.webp") ? pass("stream designs: Royal Jordanian's map is laid in stones, the way cream before the flight and red as it is flown") : fail(`stream designs: Royal Jordanian's map ${JSON.stringify([s, e])}`);
    }
    // 1.24.11: Transavia's map is cut from paper along the real coast: the picture covers the whole map, with land and sea in their places,
    // on Europe's outline and on one drawn for a long route; Transavia France keeps its own code
    {
      const read = async (k, q, spots) => {
        const o = await open(k, "gate", `scene=preview&sd=livery${q}`, spots.to);
        await o.page.waitForSelector(".sd .hv-cut", { state: "attached", timeout: 15_000 }).catch(() => {});
        const r = await o.page.evaluate(async (spots) => {
          const i = document.querySelector(".sd .hv-cut"), v = document.querySelector(".sd .hv-mp svg.mp")?.viewBox.baseVal;
          if (!i || !v) return null;
          const [x, y, w, h] = ["x", "y", "width", "height"].map((a) => +i.getAttribute(a));
          const im = new Image();
          im.src = i.getAttribute("href");
          await im.decode();
          const c = Object.assign(document.createElement("canvas"), { width: im.width, height: im.height }), g = c.getContext("2d");
          g.drawImage(im, 0, 0);
          // the way's ends give the scale: a place is so much of the way along, and so much to its left
          const e = [...document.querySelectorAll(".sd .hv-mp .mp > circle")].map((n) => [+n.getAttribute("cx"), +n.getAttribute("cy")]);
          const px = spots.map(([a, l]) => { const dx = e[1][0] - e[0][0], dy = e[1][1] - e[0][1]; const [r, gr, b] = g.getImageData(((e[0][0] + dx * a + dy * l - x) / w) * im.width, ((e[0][1] + dy * a - dx * l - y) / h) * im.height, 1, 1).data; return r > 170 && gr > 200 && b > 180 ? "sea" : gr > r + 25 ? "land" : "?"; });
          return { covers: x <= v.x && y <= v.y && x + w >= v.x + v.width && y + h >= v.y + v.height, px: px.join() };
        }, spots.at);
        const text = await o.page.evaluate(() => document.querySelector(".sd").innerText);
        const errors = o.errors.length;
        await o.ctx.close();
        return { ...r, text: errors ? "error" : text };
      };
      // Bavaria and the Tyrrhenian Sea; the middle of France and the Bay of Biscay (its left is the south east here)
      const [a, f] = await Promise.all([read("hv", "", { at: [[0.5, 0.12], [0.93, -0.22]] }), read("to", "", { at: [[0.25, 0.1], [0.5, -0.12]] })]);
      const start = await open("to", "gate", "scene=start&sd=livery"), code = await start.page.evaluate(() => document.querySelector(".sd").innerText);
      await start.ctx.close();
      a.covers && f.covers && a.px === "land,sea" && f.px === "land,sea" && /TO 3051/.test(code) && !/HV/.test(code)
        ? pass("stream designs: Transavia's map is cut from paper along the coast, over the whole map; Transavia France shows its own code, TO")
        : fail(`stream designs: Transavia's map ${JSON.stringify([a, f])} ${code.replace(/\s+/g, " ").slice(0, 120)}`);
    }
    // Wizz Air: one roof, always whole, with a figure and a code of its own for Hungary, Malta and the UK; the sun moves on over it
    {
      const read = async (k, state, q, extra = "") => {
        const o = await open(k, state, `${q}&sd=livery${extra}`);
        const r = await o.page.evaluate(async () => {
          const e = document.querySelector(".sd .wz-rf"), i = e?.querySelector("i"), bg = e ? getComputedStyle(e).backgroundImage : "";
          const url = /url\("([^"]+roof[^"]+)"/.exec(bg)?.[1];
          const loaded = url ? (await fetch(url)).ok : false;
          return { cls: document.querySelector(".sd .v-air")?.className, tiles: /roof-w\d/.exec(bg)?.[0], loaded, sun: parseFloat(i?.style.getPropertyValue("--at") ?? "NaN"), lit: i ? getComputedStyle(i).maskImage.startsWith("linear-gradient") : false, no: /W[469] 2206/.exec(document.querySelector(".sd").innerText)?.[0] };
        });
        await o.ctx.close();
        return r;
      };
      const [a, m, u, e] = await Promise.all([read("wz", "gate", "scene=start"), read("w4", "gate", "scene=start"), read("w9", "gate", "scene=start"), read("wz", "cruise", "scene=brb")]);
      const typed = await open("w4", "gate", "scene=start&sd=livery&ac=W6");
      const kept = await typed.page.evaluate(() => /W[469] 2206/.exec(document.querySelector(".sd").innerText)?.[0]);
      await typed.ctx.close();
      const ok = [[a, "6"], [m, "4"], [u, "9"]].every(([r, n]) => r.cls === `v-air a-wz w${n}` && r.tiles === `roof-w${n}` && r.loaded && r.lit && r.no === `W${n} 2206`) && a.sun >= 10 && a.sun < e.sun && e.sun < 84 && kept === "W6 2206";
      ok ? pass("stream designs: Wizz Air's roof has its own figure and code for W6, W4 and W9 (a typed code stays), and the sun moves on over it") : fail(`stream designs: Wizz Air ${JSON.stringify({ a, m, u, e, kept })}`);
    }
    // the night on Wizz Air's map is where the sun is down, on Europe's outline and on one drawn for a long route, summer and winter
    {
      const pt = await import(join(process.cwd(), "src/lib/stream/parts.ts"));
      const R = Math.PI / 180, wrong = [];
      let n = 0;
      const inside = (d, [x, y]) => d.replace(/^M([-\d.]+) ([-\d.]+)h([\d.]+)v([\d.]+)h-[\d.]+z/, (_, a, c, w, h) => `M${a} ${c}L${+a + +w} ${c}L${+a + +w} ${+c + +h}L${a} ${+c + +h}z`).split("z").filter(Boolean).reduce((odd, s) => {
        const q = s.slice(1).split("L").map((v) => v.split(" ").map(Number));
        q.forEach(([x1, y1], i) => { const [x2, y2] = q[(i + 1) % q.length]; if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) odd = !odd; });
        return odd;
      }, false);
      for (const m of [pt.EUROPE, { la: 58, lo: -35, k: 1524, ox: 5000, oy: 5000, w: 10000, h: 10000 }, { la: -20, lo: 100, k: 1524, ox: 5000, oy: 5000, w: 10000, h: 10000 }])
        for (const day of ["2026-12-26", "2026-06-21", "2026-03-20"])
          for (let hour = 0; hour < 24; hour += 1 / 12) {
            const utc = Date.parse(`${day}T00:00:00Z`) + hour * 36e5, [la, lo] = pt.sunAt(utc);
            for (const alt of [2, -15]) {
              const d = pt.duskPath(utc, alt, m);
              for (const c of [[51.5, 0], [47.4, 19.3], [40.6, -73.8], [28, -16], [64, -22], [1, 104], [-33, 151]]) {
                const h = Math.asin(Math.sin(la * R) * Math.sin(c[0] * R) + Math.cos(la * R) * Math.cos(c[0] * R) * Math.cos((c[1] - lo) * R)) / R;
                if (Math.abs(h - alt) < 0.5) continue;
                n++;
                if (inside(d, pt.xy(c, m)) !== h < alt) wrong.push(`${day} ${hour.toFixed(2)}h ${c} sun ${h.toFixed(1)} for ${alt}`);
              }
            }
          }
      const o = await open("w9", "gate", "scene=preview&sd=livery");
      const drawn = await o.page.evaluate(() => document.querySelectorAll(".sd .wz-mp .wz-nt path").length);
      await o.ctx.close();
      wrong.length || n < 30000 || drawn !== 18 ? fail(`stream designs: day and night ${drawn} steps, ${wrong.length} of ${n} wrong: ${wrong.slice(0, 4).join("; ")}`) : pass(`stream designs: Wizz Air's map is dark where the sun is down (${n} places and times)`);
    }
    // at full night each tile is as bright as the share of the ground behind it that is lit on NASA's picture; none by day
    {
      const pt = await import(join(process.cwd(), "src/lib/stream/parts.ts"));
      const at = { London: [51.507, -0.128], Paris: [48.857, 2.35], Milan: [45.46, 9.19], Budapest: [47.5, 19.07], Lyon: [45.76, 4.84], Munich: [48.14, 11.58], Zaragoza: [41.65, -0.89], Alps: [46.5, 10], Lozere: [44.5, 3.5], Sahara: [31, 3], Norfolk: [52.7, 0.9], Corsica: [42.2, 9.1] };
      const spots = Object.entries(at).map(([n, p]) => [n, ...pt.xy(p), p]);
      const read = async (utc) => {
        const o = await open("wz", "gate", "scene=preview&sd=livery", { utc: Date.parse(utc) });
        await o.page.waitForSelector("#wz-mk", { state: "attached", timeout: /T12/.test(utc) ? 2500 : 15_000 }).catch(() => {});
        const r = await o.page.evaluate(async (spots) => {
          const px = async (url) => {
            const im = new Image();
            im.src = url;
            await im.decode();
            const c = Object.assign(document.createElement("canvas"), { width: im.naturalWidth, height: im.naturalHeight }), g = c.getContext("2d");
            g.drawImage(im, 0, 0);
            return { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data };
          };
          const i = document.querySelector("#wz-mk image");
          if (!i) return null;
          const [x, y, w] = ["x", "y", "width"].map((a) => +i.getAttribute(a)), m = await px(i.getAttribute("href")), g = await px("/stream/lights.webp"), k = m.w / w;
          return spots.map(([n, X, Y, [la, lo]]) => {
            // the ground under this very tile: its lit pixels round the place, the ground's by the sheet's own cells
            const v = m.d[(Math.round((Y - y) * k) * m.w + Math.round((X - x) * k)) * 4 + 3] / 255;
            let sum = 0, c = 0;
            for (let a = -4; a <= 4; a++) for (let b = -5; b <= 5; b++) { sum += g.d[(Math.floor((75 - la) * 10 + a) * g.w + Math.floor((lo + 180) * 10 + b)) * 4]; c++; }
            return [n, +v.toFixed(2), +(sum / c / 255).toFixed(2)];
          });
        }, spots);
        const errs = o.errors;
        await o.ctx.close();
        return { r, errs };
      };
      const [night, noon, dusk] = await Promise.all([read("2026-12-26T22:00Z"), read("2026-12-26T12:00Z"), read("2026-12-26T16:40Z")]);
      const v = Object.fromEntries((night.r ?? []).map(([n, a]) => [n, a])), d = Object.fromEntries((dusk.r ?? []).map(([n, a]) => [n, a]));
      const ok = v.London > 0.9 && v.Paris > 0.9 && v.Milan > 0.9 && v.Sahara < 0.05 && v.Alps < 0.3 && v.Lozere < 0.3 && v.Budapest > 0.4 && noon.r === null && d.London === 0 && d.Paris === 0 && d.Budapest > 0 && [night, noon, dusk].every((s) => !s.errs.length);
      ok ? pass("stream designs: at full night Wizz Air's tiles are as bright as the ground behind them is lit (London, Paris and Milan full, the Sahara dark), none by day or in the dusk") : fail(`stream designs: city lights ${JSON.stringify({ night, noon, dusk })}`);
    }
    // 1.24.9: each page loaded fresh after the flight has landed shows it landed, not about to leave
    {
      const jobs = [["start", "livery"], ["preview", "livery"], ["brb", "livery"], ["ending", "livery"], ["flying", "livery.rtr"], ["flying", "livery.icon"], ...["pass", "poster", "chart", "light", "classic", "swiss"].flatMap((d) => [["flying", d], ["preview", d], ["brb", d], ["ending", d]])], bad = [];
      const todo = [...jobs];
      await Promise.all([0, 1, 2, 3].map(async () => {
        for (let j; (j = todo.shift()); ) {
          const o = await open("lh", "over", `scene=${j[0]}&sd=${j[1]}`);
          await o.page.waitForFunction(() => /B42/.test(document.querySelector(".sd")?.innerText ?? ""), null, { timeout: 5000 }).catch(() => {});
          const t = await o.page.evaluate(() => document.querySelector(".sd").innerText.replace(/\s+/g, " "));
          // the Boarding pass has the gate or the stand time, and its own schedule
          if (/Departs|Departed|Boarding,|Boarding to/i.test(t) || (j[1] !== "pass" && /Off blocks/i.test(t)) || (j[0] !== "start" && (!/290|Landed \d/.test(t) || !/B42|On stand \d/i.test(t))) || o.errors.length) bad.push(`${j.join(" ")}: ${t.slice(0, 200)} ${o.errors.join()}`);
          await o.ctx.close();
        }
      }));
      bad.length ? fail(`stream designs: loaded after the landing ${bad.length} of ${jobs.length}: ${bad.slice(0, 6).join(" | ")}`) : pass(`stream designs: a page loaded after the flight shows it landed, with its gate and touchdown (${jobs.length} pages)`);
    }
    // a long name shrinks on the Boarding pass instead of running into the countdown
    {
      const o = await open("ay", "gate", "scene=start&sd=pass");
      await o.page.waitForTimeout(400);
      const r = await o.page.evaluate(() => { const b = document.querySelector(".sd .t-big"), q = b.getBoundingClientRect(); return Math.max(...[...b.querySelectorAll("b")].map((e) => e.getBoundingClientRect().right)) - q.right; });
      await o.ctx.close();
      r <= 4 ? pass("stream designs: long place names shrink to fit the Boarding pass") : fail(`stream designs: Boarding pass names run ${Math.round(r)} px over`);
    }
    // the designs' IBM Plex Sans has its own name: a 700 under the site's name changes the older sources' bold text
    {
      const o = await open("u2", "gate", "view=full");
      const w = await o.page.evaluate(() => [...document.fonts].filter((f) => f.family.replace(/"/g, "") === "IBM Plex Sans").map((f) => f.weight));
      await o.ctx.close();
      w.length && !w.includes("700") ? pass("stream designs: the site's own font keeps its weights, so older sources look the same") : fail(`stream designs: IBM Plex Sans weights ${[...new Set(w)]}`);
    }
    // Screen Share draws nothing; Livery without the airline's version is Classic
    {
      const o = await open("u2", "cruise", "scene=share");
      const c = await clear(o.page);
      await o.ctx.close();
      const l = await open("lx", "gate", "scene=start&sd=livery");
      const cls = await l.page.locator(".sd .s").getAttribute("class");
      await l.ctx.close();
      c === 100 && /^s k air-ba$/.test(cls ?? "") ? pass("stream designs: Screen Share stays clear; Livery on an airline without one is Classic") : fail(`stream designs: share ${c}% clear, Swiss in Livery "${cls}"`);
    }
    // 1.24.5: the radio, in the strip or on its own line, and the steps of the flight
    {
      const RADIO = { radio: { com1: { freq: "118.950", txSel: true, rxSel: true }, com2: { freq: "121.500", txSel: false, rxSel: true }, ptt: true, rx: { si: false } }, si: { com1Station: "Gatwick Director East and West" } };
      const bad = [];
      const look = (page) => page.evaluate(() => {
        const q = (s) => document.querySelector(`.sd ${s}`), strip = q(".slim:not(.own,.mo)"), own = q(".slim.own"), rd = q(".s-rd") ?? own;
        const r = (e) => e?.getBoundingClientRect(), S = r(strip), O = r(own);
        const spill = [strip, own].filter(Boolean).flatMap((box) => [...box.querySelectorAll("b,small,i,.s-stn")].filter((e) => { const a = r(e), c = r(box); return a.width && (a.left < c.left - 1 || a.right > c.right + 1 || a.top < c.top - 3 || a.bottom > c.bottom + 3 || (e.closest(".s-lp") && (a.top < c.top + 1 || a.bottom > c.bottom - 1))); }).map((e) => e.textContent));
        // neighbours in the strip never touch
        const kids = strip ? [...strip.children].map(r) : [];
        const tight = kids.some((k, i) => i && k.left < kids[i - 1].right + 6);
        return { corner: O ? O.top < 120 && O.right > 1850 && O.right <= 1920 : false, inStrip: !!q(".s-rd"), own: O ? (O.top < 540 ? "top" : "bottom") : null, stripAt: S ? (S.top < 540 ? "top" : "bottom") : null, h: S ? Math.round(S.height) : 0, text: rd?.innerText.replace(/\s+/g, " ") ?? "", tx: rd?.querySelector(".tx") != null, rx: rd?.querySelector(".rx") != null, spill, tight };
      });
      const jobs = [["ba", "livery"], ["u2", "livery"], ["sk", "livery"], ["ay", "livery"], ["rj", "livery"], ["wz", "livery"], ["hv", "livery"], ["lh", "livery"], ["ba", "pass"], ["ba", "poster"], ["ba", "chart"], ["ba", "light"], ["ba", "classic"], ["lx", "swiss"]].flatMap(([k, d]) =>
        [["", [true, null, "bottom"]], [".big", [true, null, "bottom"]], [".rown", [false, "top", "bottom"]], [".top.rown", [false, "bottom", "top"]], [".rtr", [false, "top", "bottom"]], [".top.rtr", [false, "bottom", "top"]], [".icon.rtr", [false, "top", null]], [".icon", [false, "top", null]], [".norad", [false, null, "bottom"]]].map(([opt, want]) => [k, d, opt, want]));
      await Promise.all([0, 1, 2, 3].map(async () => {
        for (let j; (j = jobs.shift()); ) {
          const [k, d, opt, want] = j;
          const o = await open(k, "cruise", `scene=flying&sd=${d}${opt}`, { radio: RADIO });
          const v = await look(o.page);
          const ok = v.inStrip === want[0] && v.own === want[1] && v.stripAt === want[2] && !v.spill.length && !v.tight && !o.errors.length && (opt === ".norad" ? !v.text : /118\.950/.test(v.text) && /Gatwick/.test(v.text) && v.tx && !v.rx) && (opt === ".rtr" || opt === ".icon.rtr" ? v.corner : d === "light" || !v.corner) && (/own|rtr/.test(opt) ? /121\.500/.test(v.text) : true) && (!v.h || Math.abs(v.h - (opt === ".big" ? 64 : 58)) <= 6);
          if (!ok) bad.push(`${k} ${d}${opt} ${JSON.stringify(v)} ${o.errors}`);
          await o.ctx.close();
        }
      }));
      // under the radio in the corner: the pop-ups never touch it
      const hit = await Promise.all([["u2", "livery", "ez-to"], ["ba", "classic", "k-to"], ["ba", "chart", "c-to"], ["lx", "swiss", "h-sq"]].map(async ([k, d, c]) => {
        const o = await open(k, "cruise", `scene=flying&sd=${d}.rtr`, { radio: RADIO, change: true });
        await o.page.waitForSelector(`.sd .${c}`, { timeout: 8000 }).catch(() => {});
        const g = await o.page.evaluate((c) => { const a = document.querySelector(".sd .own")?.getBoundingClientRect(), b = document.querySelector(`.sd .${c}`)?.getBoundingClientRect(); return a && b ? Math.round(b.top - a.bottom) : null; }, c);
        await o.ctx.close();
        return g != null && g >= 4 ? "" : `${d}: pop-ups ${g} px under the corner radio`;
      }));
      bad.push(...hit.filter(Boolean));
      const none = await open("u2", "cruise", "scene=flying&sd=livery");
      const v = await look(none.page);
      await none.ctx.close();
      if (v.text || v.own) bad.push(`without a radio: ${JSON.stringify(v)}`);
      bad.length ? fail(`stream designs: the radio ${bad.join(" | ")}`) : pass("stream designs: the radio is in the strip, on its own line at the other edge, in the top right corner, or off, in every design; TX lit while the push-to-talk is held; nothing without OFP Tower's radio; the strip a tenth smaller, or full size");
      // 1.24.8: no name from OFP Tower: VATSIM's station in range, its transmitters asked for once; none when only a far one is on
      const enroute = async (scene, callsign, lat, lon) => {
        let asked = 0;
        const vatsim = (u) => (/transceivers/.test(u) ? (asked++, [{ callsign, transceivers: [{ id: 0, frequency: 119665000, latDeg: lat, lonDeg: lon, heightMslM: 50 }] }]) : { pilots: [], controllers: [{ callsign, frequency: "119.665" }], atis: [] });
        const o = await open("u2", "cruise", scene, { vatsim, radio: { radio: { com1: { freq: "119.665", txSel: true, rxSel: true }, com2: null, ptt: false, rx: { vatsim: true } } } });
        await o.page.waitForTimeout(2500);
        const t = await o.page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
        await o.ctx.close();
        return `${/119\.?665/.test(t)},${/LECB RN CTR/i.test(t)},${asked}`;
      };
      const names = await Promise.all([enroute("scene=flying&sd=livery", "LECB_RN_CTR", 41.3, 2), enroute("scene=flying&sd=livery.rtr", "LECB_RN_CTR", 41.3, 2), enroute("scene=flying&sd=livery", "LECB_RN_CTR", 25, 55), enroute("scene=flying&sd=livery", "EGKK_APP", 25, 55)]);
      names.join(" ") === "true,true,1 true,true,1 true,false,1 true,false,0" ? pass("stream designs: an en-route VATSIM station is named when it is in range, its transmitters fetched once; a far one isn't") : fail(`stream designs: en-route station ${names.join(" ")}`);
      // the link gone quiet: nobody is talking any more. A pop-up coming in doesn't start the step's sign again
      const quiet = async () => {
        const o = await open("u2", "cruise", "scene=flying&sd=livery", { radio: RADIO });
        const lit = await o.page.locator(".sd .s-rd .tx").count();
        await o.page.waitForTimeout(9000);
        const r = [lit, await o.page.locator(".sd .s-rd .tx").count(), /118\.950/.test(await o.page.locator(".sd .s-rd").innerText())];
        await o.ctx.close();
        return r.join();
      };
      const steady = async () => {
        const o = await open("u2", "liftoff", "scene=flying&sd=livery", { change: true });
        await o.page.evaluate(() => (document.querySelector(".sd .slim.mo").mark = 1));
        await o.page.waitForSelector(".sd .ez-to", { timeout: 6000 });
        const r = await o.page.evaluate(() => document.querySelector(".sd .slim.mo")?.mark === 1);
        await o.ctx.close();
        return r;
      };
      const [q, st] = await Promise.all([quiet(), steady()]);
      q === "1,0,true" && st ? pass("stream designs: TX goes out when the link goes quiet, the frequency stays; a pop-up leaves the step's sign alone") : fail(`stream designs: quiet ${q}, sign kept ${st}`);
      const said = {};
      for (const [state, q] of [["liftoff", ""], ["liftoff", ".nosign"], ["descent", ""], ["cruise", ""]]) {
        const o = await open("u2", state, `scene=flying&sd=livery${q}`);
        const at = () => o.page.evaluate(() => document.querySelector(".sd .slim.mo")?.innerText.replace(/\s+/g, " ") ?? "");
        said[state + q] = await at();
        await o.ctx.close();
      }
      /^Taken off from /.test(said.liftoff) && !said["liftoff.nosign"] && /^Top of descent now down to /.test(said.descent) && !said.cruise
        ? pass(`stream designs: the steps of the flight show as they happen ("${said.liftoff}", "${said.descent}"), not when turned off or joining in the cruise`)
        : fail(`stream designs: steps ${JSON.stringify(said)}`);
      // 1.24.10: the runway in a column of its own at the end of the sign: whole, in every look; the place name gives way
      const wrong = [];
      const looks = [...["lh", "ba", "u2", "sk", "ay", "rj", "wz", "hv"].map((k) => [k, "livery"]), ...["pass", "poster", "chart", "light", "classic"].map((d) => ["lh", d]), ["lx", "swiss"]];
      const signJobs = looks.flatMap(([k, d]) => [["EDDF", "18"], ["LESU", "25C"], ["LIRF", "07L"], ["EDDF", ""]].map(([from, rwy]) => [k, d, from, rwy]));
      const n = signJobs.length;
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let j; (j = signJobs.shift()); ) {
          const [k, d, from, rwy] = j;
          const o = await open(k, "liftoff", `scene=flying&sd=${d}`, { from, rwy });
          const m = await o.page.evaluate(() => {
            const e = document.querySelector(".sd .slim.mo"), c = e?.querySelector(".s-rw"), n = e?.querySelector(".s-stn");
            if (!e || !n) return null;
            const q = e.getBoundingClientRect(), g = c?.getBoundingClientRect(), t = n.getBoundingClientRect(), f = (x) => parseFloat(getComputedStyle(x).fontSize);
            return {
              place: n.textContent, cut: n.scrollWidth > n.clientWidth, tails: n.scrollHeight <= n.clientHeight + 1, on: q.left >= 0 && q.right <= 1920,
              col: c && [...c.children].map((x) => x.textContent).join("|"),
              whole: !c || (c.scrollWidth <= c.clientWidth && g.left >= t.right && g.right < q.right && g.top > q.top && g.bottom < q.bottom && parseFloat(getComputedStyle(c).borderLeftWidth) >= 2 && f(c.children[1]) > f(c.children[0]) * 1.5),
            };
          });
          if (!m || m.col !== (rwy ? `Runway|${rwy}` : null) || !/^from /.test(m.place) || /runway/i.test(m.place) || m.cut !== (from === "LESU") || !m.tails || !m.on || !m.whole || o.errors.length) wrong.push(`${d} ${k} ${from} ${rwy}: ${JSON.stringify(m)} ${o.errors[0] ?? ""}`);
          await o.ctx.close();
        }
      }));
      wrong.length ? fail(`stream designs: the sign's runway ${wrong.join(" | ")}`) : pass(`stream designs: the runway has its own column on the take-off sign, never cut, and none without a runway (${n} signs)`);
    }
    // live: a pop-up for 5 s, and the design changed on the board (dv=1); an older board's message leaves it
    {
      const o = await open("u2", "cruise", "scene=flying&sd=pass", { change: true });
      const shown = await o.page.waitForFunction(() => /Flaps/.test(document.querySelector(".sd")?.textContent ?? ""), null, { timeout: 6000 }).then(() => true).catch(() => false);
      const t0 = Date.now();
      const gone = shown && (await o.page.waitForFunction(() => !/Flaps/.test(document.querySelector(".sd")?.textContent ?? ""), null, { timeout: 9000 }).then(() => Date.now() - t0).catch(() => null));
      const here = o.said.find((m) => m?.kind === "here");
      await o.ctx.close();
      shown && gone > 4000 && gone < 6500 && here?.view === "scene:flying" ? pass(`stream designs: a flap change pops up and leaves after ${(gone / 1000).toFixed(1)} s; the source says which scene it is`) : fail(`stream designs: pop-up ${JSON.stringify({ shown, gone, here })}`);
      // the longest names, four at once, in every design: nothing cut off, spilling or off the screen; none on opening
      const wide = [];
      const LONG = { "L:S_OH_EXT_LT_LANDING_L": 2, "L:S_OH_PNEUMATIC_ENG1_ANTI_ICE": 1, "L:S_OH_EXT_LT_NOSE": 2, "L:I_FCU_AP1": 1, "L:I_FCU_AP2": 1, "L:S_OH_EXT_LT_RWY_TURNOFF": 1, "KOHLSMAN SETTING MB:1": 1003 };
      for (const d of ["livery", "pass", "poster", "chart", "light", "classic", "swiss"]) {
        const r = await open(d === "swiss" ? "lx" : "ba", "cruise", `scene=flying&sd=${d}`, { change: LONG });
        const early = await r.page.evaluate(() => document.querySelectorAll(".sd [class$='-to'] .hi, .sd .h-sq .hi").length);
        const n = await r.page.waitForFunction(() => document.querySelectorAll(".sd [class$='-to'] .hi, .sd .h-sq .hi").length >= 4, null, { timeout: 6000 }).then(() => 4).catch(() => 0);
        const out = await r.page.evaluate(() => [...document.querySelectorAll(".sd [class$='-to'], .sd .h-sq")].flatMap((box) => [...box.querySelectorAll("small,b,span")].filter((e) => {
          const c = e.closest("[class$='-to'] > div, .h-sq > div, .c-in > div") ?? box, q = e.getBoundingClientRect(), k = c.getBoundingClientRect();
          return q.right > k.right - 6 || q.bottom > k.bottom + 1 || q.right > innerWidth || q.bottom > innerHeight;
        }).map((e) => e.textContent)));
        if (early || n !== 4 || out.length || r.errors.length) wide.push(`${d}: ${early} on opening, ${n} shown, spilling ${out}, ${r.errors}`);
        await r.ctx.close();
      }
      wide.length ? fail(`stream designs: long pop-ups ${wide.join(" | ")}`) : pass("stream designs: the longest pop-ups fit, four at once, in every design; none for the cockpit as found");
      const cls = async (relay) => {
        const r = await open("u2", "cruise", "scene=flying&sd=pass", { relay });
        await r.page.waitForTimeout(1500);
        const v = await r.page.locator(".sd .s").getAttribute("class");
        await r.ctx.close();
        return v;
      };
      const newer = await cls("st=full,full,strip,full&sc=-&sv=2&dv=1&sd=chart");
      const older = await cls("st=full,full,strip,full&sc=-&sv=2");
      /^s c /.test(newer ?? "") && /^s t /.test(older ?? "") ? pass("stream designs: the design chosen on the board reaches an open source live; an older board's message leaves it") : fail(`stream designs: relay new "${newer}" old "${older}"`);
    }
    // the selector: seven designs, a link per scene with the choice in it; the other links don't change
    for (const [w, h, theme] of [[1280, 900, "light"], [390, 844, "dark"]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
      await ctx.addInitScript(SEED);
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${base}/board?tab=gate&f=${encodeURIComponent("RYR:RYR658:EBBR-EIDW:1234567")}&in=30`, { waitUntil: "networkidle" });
      const card = page.locator("#stream-design");
      await card.getByRole("button", { name: /Stream design/ }).click();
      const n = await card.locator("input[name=stream-design]").count();
      await card.getByLabel(/^Swiss/).check();
      await card.getByRole("radio", { name: "Strip, top" }).click();
      await card.getByRole("radio", { name: "Cockpit view" }).click();
      await card.getByLabel(/Show photo credits/).uncheck();
      // each new choice goes into the link, and out of it at its default
      for (const [g, n, back, tok] of [["Radio", "Its own line", "In the strip", "rown"], ["Radio", "Top right", "In the strip", "rtr"], ["Flying, size", "Full size", "Smaller", "big"]]) {
        const pick = (x) => card.getByRole("radiogroup", { name: g, exact: true }).getByRole("radio", { name: x }).click();
        await pick(n);
        await card.getByRole("button", { name: "Copy the Flying link" }).click();
        const sd = new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get("sd");
        if (!sd?.split(".").includes(tok)) fail(`stream designs: ${g} isn't in the link (${sd})`);
        await pick(back);
      }
      await card.getByRole("button", { name: "Copy the Flying link" }).click();
      const url = new URL(await page.evaluate(() => navigator.clipboard.readText()));
      const drawnAs = await card.locator(".sd .s").getAttribute("class");
      // the Ending's own choices, as its link has them
      const ends = [];
      const end = async () => {
        await card.getByRole("button", { name: "Copy the Ending link" }).click();
        ends.push(new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get("sd"));
      };
      const group = card.getByRole("radiogroup", { name: "Ending", exact: true });
      const byDefault = await group.locator("[aria-checked=true]").textContent();
      for (const l of ["No list", "Arrivals", "Connections", "Both, in turn"]) {
        await group.getByRole("radio", { name: l }).click();
        await end();
      }
      await card.getByLabel(/Show the game in a window/).check();
      await end();
      byDefault === "Both, in turn" && ends.join() === "swiss.top.tapes.nolist.nocr,swiss.top.tapes.arr.nocr,swiss.top.tapes.conn.nocr,swiss.top.tapes.nocr,swiss.top.tapes.win.nocr"
        ? pass(`stream designs: the Ending at ${w}: both in turn by default; each list and the game's window go into its link`)
        : fail(`stream designs: the Ending's choices ${w} ${byDefault} ${ends}`);
      n === 7 && url.searchParams.get("scene") === "flying" && url.searchParams.get("sd") === "swiss.top.tapes.nocr" && url.searchParams.get("screen") === "1" && /^s h air-lx/.test(drawnAs ?? "")
        ? pass(`stream designs: the selector at ${w}: seven designs, the preview follows, a scene's link carries the choice (${url.searchParams.get("sd")})`)
        : fail(`stream designs: selector ${w} ${JSON.stringify({ n, url: String(url), drawnAs })}`);
      await checkPage(`stream designs ${w} ${theme}`, page, errors);
      await shot(page, `stream-designs-${w}-${theme}`);
      await ctx.close();
    }
  });

  /* ---------- 1.9 D: an arrived flight goes to the Logbook in one click ---------- */
  await section("log arrival", async () => {
    // the recorded KCLT → KJFK replayed to the gate; SimBrief answered here with its ends, type and registration
    const OFP = {
      fetch: { status: "Success" },
      general: { icao_airline: "", flight_number: "", initial_altitude: "39000", gc_distance: "471" },
      atc: { callsign: "HBIOO" },
      origin: { icao_code: "KCLT", pos_lat: "35.214", pos_long: "-80.943", name: "CHARLOTTE/DOUGLAS INTL" },
      destination: { icao_code: "KJFK", pos_lat: "40.640", pos_long: "-73.779", name: "JOHN F KENNEDY INTL" },
      times: { sched_out: "2026-11-10T18:15:00Z", est_out: "2026-11-10T18:15:00Z", sched_block: "01:50:00", taxi_out: "00:15:00" },
      aircraft: { icaocode: "A321", name: "A321-211", reg: "HB-IOO" },
      params: { time_generated: "2026-11-10T17:30:00Z" },
    };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(SEED);
    await ctx.addInitScript(() => {
      window.__cls = 0;
      window.__shifts = [];
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) if (!e.hadRecentInput) (window.__cls += e.value), window.__shifts.push({ v: +e.value.toFixed(3), src: (e.sources ?? []).map((x) => x.node?.className?.baseVal ?? x.node?.className ?? x.node?.nodeName) });
      }).observe({ type: "layout-shift", buffered: true });
    });
    await ctx.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(OFP) }));
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${base}/board?tab=gate&sb=example-pilot&feed=replay&rec=/recordings/kclt-kjfk.jsonl&at=80`, { waitUntil: "networkidle" });
    await page.waitForSelector(".la", { timeout: 20_000 }).catch(() => {});
    const shown = (await page.locator(".la").innerText().catch(() => "")).replace(/\s+/g, " ");
    /KCLT → KJFK/.test(shown) && /ON 19:56Z/.test(shown) && /IN 19:58Z/.test(shown) && /-489 fpm/.test(shown) && !/OUT/.test(shown) && /joined the flight part-way/.test(shown)
      ? pass(`log arrival: at the gate the screen offers the stamped times (${shown.slice(0, 90)})`)
      : fail(`log arrival: panel "${shown}"`);
    await checkPage("log arrival 1280", page, errors);
    for (const theme of ["light", "dark"]) {
      const p2 = await ctx.newPage();
      await p2.emulateMedia({ colorScheme: theme });
      await p2.setViewportSize({ width: 390, height: 844 });
      await p2.goto(page.url(), { waitUntil: "networkidle" });
      await p2.waitForSelector(".la", { timeout: 20_000 }).catch(() => {});
      await checkPage(`log arrival 390 ${theme}`, p2, []);
      await p2.close();
    }
    await page.getByRole("button", { name: "Write to my Logbook" }).click();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("ofp-planner:logbook") ?? "[]"));
    const e = saved.find((x) => x.from === "KCLT" && x.to === "KJFK");
    e && e.on === "19:56" && e.in === "19:58" && e.out == null && e.off == null && e.landingFpm === -489 && e.reg === "HB-IOO" && e.type === "A321" && e.callsign === "HBIOO" && e.source === "recording" && e.date === "2026-11-10"
      ? pass("log arrival: one click writes ON, IN, the landing rate and the flight's details to the Logbook")
      : fail(`log arrival: saved ${JSON.stringify(e ?? saved)}`);
    const again = await page.locator(".la .btn-primary").textContent();
    await page.getByRole("button", { name: "Written to your Logbook" }).click();
    const n = await page.evaluate(() => JSON.parse(localStorage.getItem("ofp-planner:logbook") ?? "[]").filter((x) => x.from === "KCLT").length);
    again === "Written to your Logbook" && n === 1 ? pass("log arrival: writing it again replaces the same entry") : fail(`log arrival: again ${again} n ${n}`);
    await page.getByRole("link", { name: "Open the Logbook" }).click();
    await page.waitForURL(/\/logbook/);
    await page.waitForSelector("text=KJFK", { timeout: 15_000 }).catch(() => {});
    (await page.locator("text=KJFK").count()) > 0 ? pass("log arrival: the flight is in the Logbook") : fail("log arrival: not shown in the Logbook");
    errors.length ? fail(`log arrival: errors ${errors.join(" ")}`) : pass("log arrival: 0 page errors");
    // a rehearsal is not a flight: nothing offered while the preview plays the recording
    await page.goto(`${base}/board?tab=gate&sb=example-pilot`, { waitUntil: "networkidle" });
    await page.locator(".dk-rs summary").click();
    await page.waitForSelector(".rs-b");
    await page.locator(".rs-b", { hasText: "Arrived" }).click();
    await page.getByRole("button", { name: "▶ Rehearse in 60 s" }).click();
    await page.waitForTimeout(4000);
    (await page.locator(".la").count()) === 0 ? pass("log arrival: a rehearsal offers nothing for the Logbook") : fail("log arrival: offered during a rehearsal");
    await ctx.close();
  });

  /* ---------- 1.22.15: a finished flight: "complete" with the sim closed, and still there for the Logbook after the next OFP ---------- */
  await section("log arrival after the next OFP", async () => {
    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
    const A = { LUX: { icao_code: "ELLX", pos_lat: "49.6233", pos_long: "6.2044", name: "LUXEMBOURG" }, TLS: { icao_code: "LFBO", pos_lat: "43.6291", pos_long: "1.3638", name: "TOULOUSE" }, NCE: { icao_code: "LFMN", pos_lat: "43.6584", pos_long: "7.2159", name: "NICE" } };
    const ofp = (o, d, n, std) => ({ fetch: { status: "Success" }, general: { icao_airline: "EJU", flight_number: n, initial_altitude: "31000", gc_distance: "430" }, atc: { callsign: `EJU${n}` }, origin: A[o], destination: A[d], times: { sched_out: iso(std), est_out: iso(std), sched_block: "01:30:00", taxi_out: "00:10:00" }, aircraft: { icaocode: "A320", reg: "G-ABCD" }, params: { time_generated: iso(now - 3 * 36e5) }, navlog: [] });
    const first = ofp("LUX", "TLS", "44H", now - 87 * 6e4);
    let cur = first;
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
    await ctx.addInitScript(SEED);
    await ctx.route(/simbrief\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(cur) }));
    let flying = true;
    // the page has two connections (the readings, and the settings): both get the readings, like OFP Tower
    const sends = [];
    const send = (...a) => sends.forEach((f) => f(...a));
    await ctx.routeWebSocket(/localhost:47800/, (ws) => {
      ws.send(JSON.stringify({ type: "hello", app: "OFP Tower", aircraft: "Fenix A320" }));
      if (!flying) return;
      let t = now - 600e3;
      const S = (o, dt = 1000) => ws.send(JSON.stringify({ type: "sample", hdg: 140, ...o, zulu: ((t += dt) % 86400000) / 1000 }));
      for (let i = 0; i < 60; i++) S({ lat: 43.7 - i * 0.0011, lon: 1.3 + i * 0.001, alt: 3000 - i * 42, gs: 140, onGround: false, vs: -750, engines: [true, true], seatbelts: true });
      for (let i = 0; i < 20; i++) S({ lat: 43.6291, lon: 1.3638, alt: 499, gs: Math.max(15, 120 - i * 6), onGround: true, vs: 0, engines: [true, true], seatbelts: true });
      for (let i = 0; i < 60; i++) S({ lat: 43.6291, lon: 1.3638, alt: 499, gs: 0, onGround: true, vs: 0, engines: [false, false], seatbelts: false, parkingBrake: true }, 3000);
      sends.push(S);
    });
    const errors = [];
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    const la = async () => (await page.locator(".la").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
    const store = (k) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]"), k);
    await page.goto(`${base}/board?tab=gate&sb=example-pilot&feed=link`);
    await page.waitForSelector(".la", { timeout: 20_000 });
    const before = await la();
    cur = ofp("TLS", "NCE", "77K", now + 36e5);
    if (!(await page.getByPlaceholder("Your SimBrief username").count())) await page.locator("[aria-controls=dk-flight-src]").click();
    await page.getByPlaceholder("Your SimBrief username").fill("example-pilot");
    await page.getByRole("button", { name: "Reload OFP" }).click();
    await page.waitForFunction(() => /77K/.test(document.querySelector("#gs-preview")?.textContent ?? ""), null, { timeout: 15_000 }).catch(() => {});
    const loaded = /77K/.test(await page.locator("#gs-preview").innerText());
    await page.waitForTimeout(500);
    const after = await la();
    const endingOfFirst = await page.evaluate(() => localStorage.getItem("ofp-planner:ending"));
    const keptRoute = JSON.parse(endingOfFirst ?? "null")?.route;
    loaded && before.length === 1 && after.length === 1 && /ELLX → LFBO/i.test(after[0]) && !/LFMN/.test(after[0]) && keptRoute === "ELLX-LFBO"
      ? pass("log arrival: Reload OFP fetches the next flight, and the finished one keeps its own route and times")
      : fail(`log arrival: next OFP ${JSON.stringify({ loaded, before, after, keptRoute })}`);
    // 1.22.16: the next flight on the same open page: boarding again, then its own times, and both flights offered
    {
      const park = { lat: 43.6291, lon: 1.3638, alt: 499, onGround: true, vs: 0 };
      const shown = async () => (await page.locator("#gs-preview").innerText()).replace(/\s+/g, " ");
      for (let i = 0; i < 5; i++) send({ ...park, gs: 0, engines: [false, false], seatbelts: false, parkingBrake: true }, 5000);
      await page.waitForTimeout(600);
      const gate2 = [await shown(), await la()];
      for (let i = 0; i < 30; i++) send({ ...park, lat: 43.6291 + i * 1e-4, gs: 12, engines: [true, true], seatbelts: true, beacon: true });
      for (let i = 0; i < 80; i++) send({ lat: 43.64 + i * 0.0003, lon: 1.4 + i * 0.0725, alt: i < 40 ? 500 + i * 300 : 12500 - (i - 40) * 300, gs: 250, onGround: false, vs: i < 40 ? 1500 : -900, engines: [true, true], seatbelts: true }, 20000);
      for (let i = 0; i < 10; i++) send({ lat: 43.6584, lon: 7.2159, alt: 12, gs: 20, onGround: true, vs: 0, engines: [true, true], seatbelts: true }, 5000);
      for (let i = 0; i < 5; i++) send({ lat: 43.6584, lon: 7.2159, alt: 12, gs: 0, onGround: true, vs: 0, engines: [false, false], seatbelts: false, parkingBrake: true }, 3000);
      await page.waitForTimeout(800);
      const w = await store("ofp-planner:log-waiting");
      const a = w.find((x) => x.to === "LFBO");
      const b = w.find((x) => x.to === "LFMN");
      const m = (x) => (x ? +x.slice(0, 2) * 60 + +x.slice(3) : NaN);
      const gone = b && ((m(b.off) - m(a?.in) + 1440) % 1440);
      !/arrived|on stand|at the gate/i.test(gate2[0]) && /Not in your Logbook yet: EJU44H/i.test(gate2[1].join()) && w.length === 2 && a.callsign === "EJU44H" && b.callsign === "EJU77K" && b.out && b.off && b.on && b.in && gone >= 0 && gone < 10
        ? pass(`log arrival: a second flight on the same page starts over, with its own times (OUT ${b.out}, OFF ${b.off}, ON ${b.on}, IN ${b.in}), and both wait for the Logbook`)
        : fail(`log arrival: second flight ${JSON.stringify({ gate2, w })}`);
      await page.locator(".la", { hasText: "LFMN" }).getByRole("button", { name: "Write to my Logbook" }).click();
      // back to the first flight's record for the checks below
      await page.evaluate((r) => localStorage.setItem("ofp-planner:ending", r), endingOfFirst);
    }
    // the sim closed and the page refreshed: it still waits, and one click writes it once
    flying = false;
    // from the top, like the other layout checks: a reload keeps the scroll, and lower down the footer moves as the flight loads
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await page.reload();
    await page.waitForSelector(".la", { timeout: 15_000 }).catch(() => {});
    const waits = await la();
    await checkPage("log arrival waiting 1366", page, []);
    await page.getByRole("button", { name: "Write to my Logbook" }).click();
    await page.waitForTimeout(300);
    const log = (await store("ofp-planner:logbook")).filter((x) => x.to === "LFBO");
    const left = await store("ofp-planner:log-waiting");
    const said = await la();
    await page.reload();
    await page.waitForTimeout(1500);
    waits.length === 1 && /Not in your Logbook yet/i.test(waits[0]) && log.length === 1 && log[0].callsign === "EJU44H" && log[0].on && log[0].in && log[0].reg === "G-ABCD" && !left.length && /Written/i.test(said[0]) && (await page.locator(".la").count()) === 0
      ? pass("log arrival: after a refresh with the sim closed the flight still waits, and is written once")
      : fail(`log arrival: waiting ${JSON.stringify({ waits, log, left, said })}`);
    // every screen says the flight is over; a new OFP on the same route isn't
    const status = async (view, sel) => {
      const p = await ctx.newPage();
      p.on("pageerror", (e) => errors.push(String(e)));
      await p.goto(`${base}/board?tab=gate&sb=example-pilot&screen=1&feed=link&view=${view}`);
      await p.waitForSelector(sel, { timeout: 15_000 }).catch(() => {});
      await p.waitForTimeout(700);
      const x = (await p.locator(sel).first().innerText().catch(() => "none")).replace(/\s+/g, " ");
      await p.close();
      return `${view}: ${x}`;
    };
    cur = first;
    const over = await Promise.all([...["frame", "map", "route", "mapwin"].map((v) => status(v, ".gv-status")), status("full", ".gs"), status("ending", ".gv-tk-top")]);
    cur = ofp("LUX", "TLS", "44H", now + 86_400_000 - 87 * 6e4);
    const again = await Promise.all([status("frame", ".gv-status"), status("full", ".gs")]);
    over.slice(0, 5).every((x) => /Flight complete/i.test(x) && /On stand/i.test(x) && !/Departed/i.test(x)) && /Complete/i.test(over[5]) && again.every((x) => !/complete|landed/i.test(x))
      ? pass(`log arrival: with the sim closed the frame, the maps, the gate screen and the ending all say complete (${over[0]}); tomorrow's OFP on the same route doesn't`)
      : fail(`log arrival: over ${JSON.stringify({ over, again })}`);
    errors.length ? fail(`log arrival after the next OFP: errors ${errors.join(" ")}`) : pass("log arrival after the next OFP: 0 page errors");
    await ctx.close();
  });

  /* ---------- 1.8.1: the track never mixes typical OUT/OFF with a scheduled ON/IN ---------- */
  await section("track estimates", async () => {
    // FR5237 EBBR-GMMX: scheduled, tracked OUT and OFF on every day it flies, never tracked arriving
    // (reported on a Tuesday as 39 min airborne; the brief shows its typical Wednesday, same gap)
    const o = await open(`/brief?f=${encodeURIComponent("RYR:RYR5237:EBBR-GMMX:2367")}`);
    await o.page.waitForSelector(".bp-trk .rh-line");
    const tr = await o.page.evaluate(() => {
      const tick = (sel, i = 0) => {
        const z = document.querySelectorAll(sel)[i]?.querySelector(".rh-z");
        return { t: z?.querySelector(".mono")?.textContent ?? "", est: !!z?.querySelector(".est-badge") };
      };
      const top = ".bp-trk .rh-ticks.top > span";
      return { off: tick(top, 0), on: tick(top, 1), out: tick(".bp-trk .rh-ticks > .l"), in: tick(".bp-trk .rh-ticks > .r") };
    });
    const min = (s) => (/(\d\d):?(\d\d)Z/.test(s) ? +RegExp.$1 * 60 + +RegExp.$2 : NaN);
    const air = (min(tr.on.t) - min(tr.off.t) + 1440) % 1440;
    tr.out.t === "21:42Z" && tr.off.t === "21:55Z" && !tr.out.est && !tr.off.est ? pass("track estimates: OUT and OFF are the typical tracked times") : fail(`track estimates: ${JSON.stringify(tr)}`);
    tr.on.est && tr.in.est ? pass("track estimates: ON and IN carry EST.") : fail(`track estimates: ON/IN not marked EST. ${JSON.stringify(tr)}`);
    air > 120 && air < 240 ? pass(`track estimates: airborne ${air} min, not 39`) : fail(`track estimates: airborne ${air} min ${JSON.stringify(tr)}`);
    (min(tr.in.t) - min(tr.on.t) + 1440) % 1440 === 6 ? pass("track estimates: IN is ON plus taxi-in") : fail(`track estimates: ON→IN ${JSON.stringify(tr)}`);
    await o.ctx.close();
  });

  await section("boarding pass behaviour", async () => {
    const FR658 = encodeURIComponent("RYR:RYR658:EBBR-EIDW:1234567");
    const start = async (display, opts = {}) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: opts.theme ?? "light", reducedMotion: opts.reduce ? "reduce" : "no-preference" });
      await ctx.addInitScript(SEED);
      if (display) await ctx.addInitScript((d) => localStorage.getItem("ofp-planner:display") ?? localStorage.setItem("ofp-planner:display", JSON.stringify(d)), display);
      // SimBrief opens in a new tab: answered here, so nothing leaves the machine
      await ctx.route(/simbrief\.com/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>stub</title>" }));
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      return { ctx, page, errors };
    };

    // the band is the airline's colour with readable text on it, in both themes, also while a flight number is being added
    for (const theme of ["light", "dark"]) {
      const { ctx, page, errors } = await start(null, { theme });
      await page.goto(`${base}/?al=RYR&dep=EBBR&f=${FR658}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".drawer .bp");
      const band = await page.locator(".drawer .fcard-head").evaluate((h) => ({ bg: getComputedStyle(h).backgroundColor, fg: getComputedStyle(h.querySelector(".fcard-no")).color }));
      band.bg === "rgb(7, 53, 144)" && band.fg === "rgb(255, 255, 255)" ? pass(`pass band ${theme}: Ryanair's blue with white text`) : fail(`pass band ${theme}: ${JSON.stringify(band)}`);
      await page.goto(`${base}/?al=EZY&dep=EGKK`, { waitUntil: "networkidle" });
      await page.waitForSelector("table.flights tbody tr");
      const rows = page.locator("table.flights tbody tr");
      let found = false;
      for (let i = 0; i < Math.min(40, await rows.count()) && !found; i++) {
        await rows.nth(i).click();
        await page.waitForSelector(".drawer .fcard");
        found = (await page.locator(".drawer .fn-add", { hasText: "Add flight number" }).count()) > 0;
      }
      if (found) {
        await page.waitForTimeout(400);
        const a = await page.evaluate(CONTRAST);
        await page.locator(".drawer .fn-add").click();
        await page.locator(".drawer .fn-edit input").fill("x");
        await page.locator(".drawer .fn-edit").getByRole("button", { name: "Save" }).click();
        await page.waitForSelector(".drawer .fn-err");
        const b = await page.evaluate(CONTRAST);
        a.length + b.length === 0 ? pass(`pass band ${theme}: adding a flight number on the band (button, form, error) is AA`) : fail(`pass band ${theme}: contrast ${JSON.stringify([...a, ...b].slice(0, 4))}`);
      } else fail(`pass band ${theme}: no callsign-only easyJet flight found to test the add-number button`);
      errors.length ? fail(`pass band ${theme}: console errors ${JSON.stringify(errors.slice(0, 2))}`) : null;
      await ctx.close();
    }

    // flip: the times table is the back of the pass; the button and F turn it over, only one face is reachable
    {
      const { ctx, page, errors } = await start(null);
      await page.goto(`${base}/?al=RYR&dep=EBBR&f=${FR658}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".drawer .bp");
      const faces = () =>
        page.evaluate(() => {
          const q = (s) => document.querySelector(`.drawer ${s}`);
          return { back: q(".bp").classList.contains("is-back"), frontInert: q(".bp-face-front").inert, backInert: q(".bp-face-back").inert, oooiVisible: getComputedStyle(q(".bp-face-back")).visibility === "visible", h: Math.round(q(".bp").getBoundingClientRect().height), under: !!q(".fcard-rest .oooi:not(.week-tbl)") };
        });
      const f0 = await faces();
      await page.locator(".drawer .bp-flip").click();
      await page.waitForTimeout(700);
      const f1 = await faces();
      const pressed = await page.locator(".drawer .bp-flip").getAttribute("aria-pressed");
      const typical = (await page.locator(".drawer .bp-face-back .oooi tbody tr").nth(1).innerText()).replace(/\s+/g, " ");
      !f0.back && f0.backInert && !f0.frontInert && !f0.oooiVisible && f1.back && f1.frontInert && !f1.backInert && f1.oooiVisible && pressed === "true" && f0.h === f1.h && !f0.under && /Typical/i.test(typical)
        ? pass(`pass flip: Times turns the pass over (same height ${f1.h}px, the other face inert), the table is on the back`)
        : fail(`pass flip: ${JSON.stringify({ f0, f1, pressed, typical: typical.slice(0, 40) })}`);
      await checkPage("pass turned over 1280 light", page, errors);
      await shot(page, "pass-back-day");
      await page.locator(".drawer .bp-flip").focus();
      await page.keyboard.press("f");
      await page.waitForTimeout(600);
      const f2 = await faces();
      await page.locator(".drawer .dispatch-type select").focus();
      await page.keyboard.press("f");
      await page.waitForTimeout(300);
      const f3 = await faces();
      !f2.back && !f3.back ? pass("pass flip: F turns it back; F in the aircraft list doesn't flip") : fail(`pass flip: F ${JSON.stringify({ f2: f2.back, f3: f3.back })}`);

      // the stub: Open in SimBrief stamps it Dispatched, and the stamp is still there after a reload
      const [popup] = await Promise.all([ctx.waitForEvent("page"), page.locator(".drawer .bp-stub a.btn-primary").click()]);
      await popup.close();
      await page.locator(".drawer .bp-stamp").waitFor({ timeout: 3000 });
      const stamp = (await page.locator(".drawer .bp-stamp").innerText()).replace(/\s+/g, " ");
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForSelector(".drawer .bp");
      const kept = await page.locator(".drawer .bp-stamp").count();
      /^DISPATCHED \d\d:\d\dZ$/i.test(stamp) && kept === 1 ? pass(`pass stub: Open in SimBrief stamps it (“${stamp}”), kept after a reload`) : fail(`pass stub: stamp “${stamp}” kept ${kept}`);
      await checkPage("pass stamped 1280 light", page, errors);
      await ctx.close();
    }

    // "Times always open": no flip button, the table under the map as before 1.8
    {
      const { ctx, page } = await start({ passFlip: false });
      await page.goto(`${base}/?al=RYR&dep=EBBR&f=${FR658}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".drawer .bp");
      const r = await page.evaluate(() => ({ flip: document.querySelectorAll(".drawer .bp-flip, .drawer .bp-face-back").length, under: document.querySelectorAll(".drawer .fcard-rest .oooi:not(.week-tbl)").length }));
      r.flip === 0 && r.under === 1 ? pass("pass flip off: the times table stays open under the map, no flip button") : fail(`pass flip off: ${JSON.stringify(r)}`);
      await ctx.close();
    }

    // a choice saved before 1.8 carries over: boarding pass → side stub, timeline and departure board → track
    for (const [old, now] of [["pass", "side"], ["board", "track"], ["timeline", "track"]]) {
      const { ctx, page } = await start({ routeHead: old, airlineTag: "edge" });
      await page.goto(`${base}/?al=RYR&dep=EBBR&f=${FR658}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".drawer .bp");
      const cls = await page.locator(".drawer .fcard").getAttribute("class");
      await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
      const picked = await page.locator('input[name="pass"]:checked').evaluate((i) => i.closest("label").innerText.split("\n")[0]);
      const tag = await page.locator('input[name="airlineTag"]:checked').evaluate((i) => i.closest("label").innerText.split("\n")[0]);
      cls.includes(`bp-${now}`) && /edge/i.test(tag) ? pass(`pass: a saved “${old}” style opens as ${now} (${picked.trim()}), other choices kept`) : fail(`pass migration ${old}: class ${cls}, picked ${picked}, tag ${tag}`);
      await ctx.close();
    }

    // the panel unfolds out of the picked row; with reduced motion nothing animates
    for (const reduce of [false, true]) {
      const { ctx, page } = await start(null, { reduce });
      // the unfold lasts 220 ms, so note it as it starts rather than racing it
      await page.addInitScript(() => {
        const animate = Element.prototype.animate;
        window.__unfold = 0;
        Element.prototype.animate = function (frames, options) {
          if (this.classList.contains("drawer") && JSON.stringify(frames).includes("clipPath")) window.__unfold++;
          return animate.call(this, frames, options);
        };
      });
      await page.goto(`${base}/?al=RYR&dep=EBBR`, { waitUntil: "networkidle" });
      await page.waitForSelector("table.flights tbody tr");
      await page.locator("table.flights tbody tr").nth(2).click();
      await page.waitForSelector(".drawer .bp-trk .rh-line");
      const anim = await page.evaluate(() => {
        const name = (s) => getComputedStyle(document.querySelector(`.drawer ${s}`)).animationName;
        return { unfold: window.__unfold, track: name(".bp-trk .rh-line"), slide: getComputedStyle(document.querySelector(".drawer")).animationName, turn: getComputedStyle(document.querySelector(".drawer .bp-face")).transitionDuration };
      });
      (reduce ? anim.unfold === 0 && anim.track === "none" && anim.slide === "none" && parseFloat(anim.turn) < 0.01 : anim.unfold === 1 && anim.track === "bp-draw" && parseFloat(anim.turn) > 0.2)
        ? pass(reduce ? "pass motion: reduced motion → no unfold, no track draw, no slide, the pass turns at once" : "pass motion: the panel unfolds from the picked row, the track draws")
        : fail(`pass motion (reduce ${reduce}): ${JSON.stringify(anim)}`);
      await ctx.close();
    }

    // favourites and recent as small tickets (airline colour on the spine), or plain rows
    for (const tickets of [true, false]) {
      const { ctx, page, errors } = await start({ tickets });
      await page.goto(`${base}/?al=RYR&dep=EBBR&f=${FR658}`, { waitUntil: "networkidle" });
      await page.locator(".drawer .fav").click();
      await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
      await page.waitForSelector("#favourites .fl-row");
      const t = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("#favourites .fl-row")];
        const cs = getComputedStyle(rows[0]);
        const stub = getComputedStyle(rows[0].querySelector(".fl-actions"));
        return { n: rows.length, lists: document.querySelectorAll("#favourites .fl-list.tickets").length, spine: `${cs.borderLeftWidth} ${cs.borderLeftColor}`, perf: stub.borderLeftStyle };
      });
      (tickets ? t.lists === 2 && t.spine === "8px rgb(7, 53, 144)" && t.perf === "dashed" : t.lists === 0 && t.perf !== "dashed")
        ? pass(tickets ? `tickets: ${t.n} saved flights as tickets, Ryanair's blue on the spine, a perforated stub` : "tickets off: plain rows")
        : fail(`tickets ${tickets}: ${JSON.stringify(t)}`);
      if (tickets) {
        await page.locator("#favourites").scrollIntoViewIfNeeded();
        await checkPage("settings with tickets 1280 light", page, errors);
        await shot(page, "tickets-day");
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(300);
        const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        const bad = await page.evaluate(CONTRAST);
        sw <= 0 && bad.length === 0 ? pass("tickets 390: no sideways scroll, text contrast AA") : fail(`tickets 390: scroll ${sw}, contrast ${JSON.stringify(bad.slice(0, 3))}`);
      }
      await ctx.close();
    }
  });

  /* ---------- journeys: multi-leg search ---------- */
  await section("journeys", async () => {
    const cards = (page) => page.locator(".jr-card .jr-chain").evaluateAll((els) => els.map((e) => [...e.querySelectorAll(".jr-stop")].map((s) => s.textContent.trim())));
    const go = async (page, qs) => {
      await page.goto(`${page.url().split("/journeys")[0]}/journeys?${qs}`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.querySelector(".jr-card, .jr-results .empty-note") && !document.querySelector(".jr-split.is-stale"), null, { timeout: 60000 });
      await page.waitForTimeout(200);
    };
    const { ctx, page, errors } = await open("/journeys");
    await page.locator(".jr-example", { hasText: "EGBB → LOWI, shortest" }).click();
    await page.waitForSelector(".jr-card", { timeout: 60000 });
    /from=EGBB&to=LOWI/.test(page.url()) ? pass("journeys: an example fills the form and the URL") : fail(`journeys: example URL ${page.url()}`);
    let c = await cards(page);
    c.length && c.every((s) => s[0] === "EGBB" && s.at(-1) === "LOWI" && s.length === 3) ? pass(`journeys: no direct EGBB–LOWI, fewest is 2 legs (${c.length} routes)`) : fail(`journeys: fewest ${JSON.stringify(c.slice(0, 3))}`);
    await go(page, "from=EGBB&to=LOWI&legs=5");
    c = await cards(page);
    c.length >= 30 && c.every((s) => s.length === 6 && new Set(s).size === 6) ? pass("journeys: exactly 5 legs, no airport twice") : fail(`journeys: 5 legs ${JSON.stringify(c.slice(0, 2))}`);
    await go(page, "from=EGBB&via=EHAM&to=LEMD&t=1&sort=quickest");
    c = await cards(page);
    c.length && c.every((s) => s.join() === "EGBB,EHAM,LEMD") ? pass("journeys: timed via EHAM keeps the stop") : fail(`journeys: via ${JSON.stringify(c)}`);
    const turns = await page.locator(".jr-turn b:last-child").allTextContents();
    turns.length && turns.every((t) => { const m = t.match(/(?:(\d+)h )?(\d+)m/); const min = m ? +(m[1] ?? 0) * 60 + +m[2] : -1; return min >= 35 && min <= 180; }) ? pass(`journeys: turnarounds within 35 min–3 h (${turns.join(", ")})`) : fail(`journeys: turns ${turns}`);
    await go(page, "to=EPPO&legs=u6&t=1&sort=most&duty=360");
    c = await cards(page);
    const duties = await page.locator(".jr-card .jr-meta").allTextContents();
    const dutyMin = duties.map((t) => { const m = t.match(/duty (?:(\d+)h )?(\d+)m/); return m ? +(m[1] ?? 0) * 60 + +m[2] : 9999; });
    c.length && c.every((s) => s.at(-1) === "EPPO") && dutyMin.every((d) => d <= 360) ? pass(`journeys: 6 h duty ending in EPPO (${c.length} shown, max ${Math.max(...dutyMin)} min)`) : fail(`journeys: duty ${JSON.stringify(dutyMin.slice(0, 5))}`);
    await go(page, "from=EGBB&to=EGBB&legs=2&t=1&one=1");
    c = await cards(page);
    const als = await page.locator(".jr-card .jr-als").allTextContents();
    c.length && c.every((s) => s[0] === "EGBB" && s[2] === "EGBB") && als.every((a) => !a.includes("·")) ? pass("journeys: round trip on one airline") : fail(`journeys: round trip ${JSON.stringify(c.slice(0, 3))} ${als.slice(0, 3)}`);
    await go(page, "from=EGBB&to=LOWI");
    await page.getByRole("button", { name: "Find timed connections on this route" }).click();
    await page.waitForURL(/t=1/);
    /via=EHAM/.test(page.url()) && /legs=2/.test(page.url()) ? pass("journeys: a network route opens as timed connections on the same airports") : fail(`journeys: timed from route ${page.url()}`);
    // list sorting: Distance up, then down (reverses), Legs down = most legs
    await go(page, "from=EGBB&to=LOWI&legs=u4");
    const nms = async () => (await page.locator(".jr-card .jr-meta").allTextContents()).map((t) => +t.match(/([\d,]+) nm/)[1].replace(",", ""));
    let a = await nms();
    await page.locator(".jr-sort", { hasText: "Distance" }).click();
    await page.waitForURL(/dir=desc/);
    await page.waitForTimeout(300);
    let b = await nms();
    a.every((x, i) => !i || a[i - 1] <= x) && b.every((x, i) => !i || b[i - 1] >= x) && b[0] > a[0] ? pass(`journeys: list sorts by distance, up and down (${a[0]} → ${b[0]} nm first)`) : fail(`journeys: distance sort ${a.slice(0, 4)} / ${b.slice(0, 4)}`);
    await page.locator(".jr-sort", { hasText: "Legs" }).click();
    await page.locator(".jr-sort", { hasText: "Legs" }).click();
    await page.waitForURL(/sort=fewest&dir=desc/);
    await page.waitForFunction(() => !document.querySelector(".jr-split.is-stale") && !/updating/.test(document.querySelector(".jr-count")?.textContent ?? ""), null, { timeout: 60000 });
    c = await cards(page);
    c[0]?.length === 5 ? pass("journeys: Legs ▼ puts the most legs first") : fail(`journeys: most legs first ${JSON.stringify(c[0])}`);
    // timings: soonest date first; picking another date changes the legs and the brief link's date
    await go(page, "from=EGBB&via=EHAM&to=LEMD&t=1&sort=next");
    const at = await page.locator(".jr-tim-tbl tbody tr").count();
    const dates = await page.locator(".jr-tim-date").allTextContents();
    const out1 = await page.locator(".jr-times").first().textContent();
    // pick the first date whose times differ (some weekdays fly the same times, so a fixed row depends on today)
    let out2 = out1;
    for (let i = 1; i < at && out2 === out1; i++) {
      await page.locator(".jr-tim-tbl tbody tr").nth(i).click();
      out2 = await page.locator(".jr-times").first().textContent();
    }
    const href = await page.locator(".jr-leg-acts a", { hasText: "Brief" }).first().getAttribute("href");
    at >= 8 && /today|tomorrow/.test(dates[0]) && out1 !== out2 && /&d=\d{4}-\d{2}-\d{2}/.test(href) ? pass(`journeys: timings table, soonest first (${dates[0]}); a picked date sets the legs and the brief date`) : fail(`journeys: timings ${at} ${dates[0]} ${out1}/${out2} ${href}`);
    await page.locator(".jr-tim-tbl thead button", { hasText: "Duty" }).click();
    const duties2 = (await page.locator(".jr-tim-tbl tbody td.num:nth-of-type(4)").allTextContents()).map((t) => { const m = t.match(/(?:(\d+)h )?(\d+)m/); return m ? +(m[1] ?? 0) * 60 + +m[2] : -1; });
    duties2.length && duties2.every((x, i) => !i || duties2[i - 1] <= x) ? pass("journeys: timings sort by duty") : fail(`journeys: timings duty sort ${duties2}`);
    // clear
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await page.waitForSelector(".jr-intro");
    !new URL(page.url()).search ? pass("journeys: Clear empties the form and the URL") : fail(`journeys: clear left ${page.url()}`);
    await go(page, "from=EGBB&via=EHAM&to=LEMD&t=1&sort=quickest");
    await page.getByRole("button", { name: "Save as a favourites group" }).click();
    await page.waitForSelector(".jr-acts [role=status]");
    await page.goto(page.url().replace(/\/journeys.*$/, "/brief"), { waitUntil: "networkidle" });
    await page.waitForSelector(".grp .fl-row");
    const legsSaved = await page.locator(".grp", { hasText: "EGBB → LEMD via 1 stop" }).locator(".fl-row").count();
    legsSaved === 2 ? pass("journeys: saved as a favourites group with both legs, on the brief") : fail(`journeys: saved group has ${legsSaved} rows`);
    errors.length ? fail(`journeys: console errors ${JSON.stringify(errors.slice(0, 2))}`) : pass("journeys: 0 console errors");
    await ctx.close();
  });

  /* ---------- 1.2.3: airport names, country filter, finder → journeys, journeys help ---------- */
  await section("1.2.3 fixes", async () => {
    const { ctx, page, errors } = await open("/?al=&dep=EGJJ&view=places");
    await page.waitForSelector(".place-list li");
    const labels = await page.locator(".place-label").allTextContents();
    labels.includes("Birmingham Airport") && labels.includes("London Gatwick Airport") && !labels.some((l) => /West Midlands|St\. Peter/.test(l))
      ? pass("airport names: no city or region prefix (Birmingham Airport, London Gatwick Airport)")
      : fail(`airport names: ${labels.slice(0, 6)}`);
    // Airports tab: every origin, then one country
    await page.goto(page.url().split("/?")[0] + "/?al=&view=places", { waitUntil: "networkidle" });
    await page.waitForSelector(".place-list li");
    const all = await page.locator(".place-list li").count();
    await page.locator(".places-cc").selectOption("PL");
    await page.waitForURL(/cc=PL/);
    const pl = await page.locator(".place-code").allTextContents();
    pl.length && pl.length < all && pl.every((c) => c.startsWith("EP")) ? pass(`airports tab: country filter lists Poland's ${pl.length} airports of ${all}`) : fail(`airports tab: country ${pl.length}/${all} ${pl.slice(0, 5)}`);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".place-list li");
    (await page.locator(".places-cc").inputValue()) === "PL" && (await page.locator(".place-list li").count()) === pl.length ? pass("airports tab: the country survives a reload") : fail("airports tab: country lost on reload");
    // a route with no flight offers Journeys, prefilled
    await page.goto(page.url().split("/?")[0] + "/?al=&dep=EGBB&arr=LOWI", { waitUntil: "networkidle" });
    const link = page.getByRole("link", { name: "Find a journey with stops" });
    await link.waitFor({ timeout: 20000 });
    await link.click();
    await page.waitForURL(/\/journeys\?from=EGBB&to=LOWI/);
    await page.waitForSelector(".jr-card", { timeout: 60000 });
    pass("finder: no EGBB–LOWI flight links to Journeys with the route filled in");
    // Journeys: Now beside First OUT after, help on the labels, guide and example cards
    await page.goto(page.url().split("/journeys")[0] + "/journeys?from=EGBB&t=1&legs=2", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Now", exact: true }).click();
    await page.waitForURL(/after=\d{4}/);
    const now = new Date();
    const want = `${String(now.getUTCHours()).padStart(2, "0")}`;
    new URL(page.url()).searchParams.get("after").startsWith(want) ? pass("journeys: Now fills First OUT after with the UTC time") : fail(`journeys: now ${page.url()}`);
    const tips = await page.locator(".jr-form .ctl-label .tip").evaluateAll((els) => els.map((e) => e.textContent.trim()));
    ["Legs", "Times", "Detour", "Day (UTC)", "First OUT after (Z)", "Duty limit", "Report before OUT", "Turnaround"].every((t) => tips.includes(t)) ? pass(`journeys: ${tips.length} labels explain themselves on hover`) : fail(`journeys: tips ${tips}`);
    await page.locator(".jr-guide summary").click();
    const defs = await page.locator(".jr-guide .jr-defs dt").count();
    defs === 15 ? pass("journeys: 'What the options mean' lists all 15 options") : fail(`journeys: guide has ${defs}`);
    await page.goto(page.url().split("/journeys")[0] + "/journeys", { waitUntil: "networkidle" });
    const cards = await page.locator(".jr-ex-card").count();
    const chips = await page.locator(".jr-example").count();
    cards === chips && cards >= 9 && (await page.locator(".jr-intro .jr-defs dt").count()) === 15 ? pass(`journeys: intro shows ${cards} examples and the option guide`) : fail(`journeys: intro ${cards}/${chips}`);
    for (let i = 5; i < cards; i++) {
      await page.goto(page.url().split("/journeys")[0] + "/journeys", { waitUntil: "networkidle" });
      const name = await page.locator(".jr-ex-card b").nth(i).textContent();
      await page.locator(".jr-ex-card").nth(i).click();
      await page.waitForFunction(() => document.querySelector(".jr-card, .jr-results .empty-note") && !document.querySelector(".jr-split.is-stale") && !/Searching|updating/.test(document.querySelector(".jr-results")?.textContent ?? ""), null, { timeout: 90000 });
      const n = await page.locator(".jr-card").count();
      n ? pass(`journeys: example “${name}” finds journeys (${n} shown)`) : fail(`journeys: example “${name}” found none`);
    }
    errors.length ? fail(`1.2.3: console errors ${JSON.stringify(errors.slice(0, 2))}`) : pass("1.2.3: 0 console errors");
    await ctx.close();
  });

  /* ---------- board: airport FIDS and gate screen ---------- */
  await section("board", async () => {
    const { ctx, page, errors } = await open("/board?ap=EGKK&h=12");
    await page.waitForSelector(".fids-tbl tbody tr", { timeout: 30000 });
    const n = await page.locator(".fids-tbl tbody tr").count();
    const rmk = await page.locator(".fids-rmk").allTextContents();
    const okRmk = rmk.every((r) => /^(On time|Expected \d\d:\d\d|Gate open|Boarding|Final call|Gate closed|Departed)$/.test(r));
    n > 5 && okRmk && (await page.locator(".bd-map svg").count()) > 0 ? pass(`board: EGKK departures (${n} rows, remarks from the clock, map)`) : fail(`board: ${n} rows, remarks ${rmk.slice(0, 5)}`);
    await page.getByRole("radio", { name: "Arrivals" }).click();
    await page.waitForURL(/side=arr/);
    await page.waitForSelector(".fids-tbl tbody tr", { timeout: 30000 });
    (await page.locator(".fids-head h2").textContent()) === "Arrivals" && (await page.locator(".fids-tbl tbody tr").count()) > 0 ? pass("board: arrivals") : fail("board: arrivals");
    await page.getByRole("radio", { name: "Departures" }).click();
    await page.waitForSelector(".fids-tbl tbody tr");
    // a narrowbody row opens its gate screen
    const row = page.locator(".fids-tbl tbody tr", { has: page.locator(".fids-ac", { hasText: /A3[12]|A2[01]N|A319|B73|B38M/ }) }).first();
    await row.locator(".fids-flight").click();
    await page.waitForURL(/tab=gate/);
    await page.waitForSelector(".gs-dest");
    const gateUrl = new URL(page.url());
    (await page.locator(".gs-dest").textContent()).length > 1 && gateUrl.searchParams.get("f") ? pass(`board: a row opens its gate screen (${await page.locator(".gs-dest").textContent()})`) : fail(`board: gate ${page.url()}`);
    await checkPage("gate screen 1280 light", page, errors);
    const statusAt = async (params) => {
      const u = new URL(gateUrl);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      await page.goto(u.toString(), { waitUntil: "networkidle" });
      await page.waitForSelector(".gs-status b");
      return (await page.locator(".gs-status").innerText()).replace(/\s+/g, " ");
    };
    const s90 = await statusAt({ in: "90" });
    const s30 = await statusAt({ in: "30" });
    const s17 = await statusAt({ in: "17" });
    const s0 = await statusAt({ in: "-1" });
    const sLate = await statusAt({ in: "90", late: "20" });
    const newTime = await page.locator(".gs-new b").count();
    const sCx = await statusAt({ in: "30", cx: "1" });
    /ON TIME/i.test(s90) && /BOARDING/i.test(s30) && /FINAL CALL/i.test(s17) && /PUSHBACK/i.test(s0) && /DELAYED/i.test(sLate) && newTime === 1 && /CANCELLED/i.test(sCx)
      ? pass("gate screen: virtual clock steps (on time → boarding → final call → pushback), delayed with a new time, cancelled")
      : fail(`gate screen: steps ${[s90, s30, s17, s0, sLate, newTime, sCx].join(" | ")}`);
    // controls: delay, gate change, message
    await statusAt({ in: "90", rot: "0" });
    await page.getByRole("button", { name: "+15", exact: true }).click();
    await page.locator(".dk-right input[placeholder='e.g. 12']").fill("12");
    await page.locator(".dk-right input[placeholder='e.g. 14']").fill("14");
    await page.getByRole("button", { name: "Change", exact: true }).click();
    const st = (await page.locator(".gs-status").innerText()).replace(/\s+/g, " ");
    /DELAYED/i.test(st) && /Gate change: 12 → 14/.test(st) && (await page.locator(".gs-gate b").textContent()) === "14" && /late=15/.test(page.url()) && /gate=14/.test(page.url())
      ? pass("gate screen: controls set the delay and a gate change, kept in the URL")
      : fail(`gate screen: controls ${st} ${page.url()}`);
    // the screen window follows the controls (BroadcastChannel), and has keys of its own
    const screenUrl = new URL(page.url());
    screenUrl.searchParams.set("screen", "1");
    screenUrl.searchParams.set("ch", "verify1");
    screenUrl.searchParams.set("late", "0");
    const ctlUrl = new URL(page.url());
    ctlUrl.searchParams.set("ch", "verify1");
    ctlUrl.searchParams.set("late", "0");
    await page.goto(ctlUrl.toString(), { waitUntil: "networkidle" });
    const scr = await ctx.newPage();
    await scr.goto(screenUrl.toString(), { waitUntil: "networkidle" });
    await scr.waitForSelector(".screen-root .gs");
    const chrome = await scr.locator(".topbar").isVisible();
    await page.getByRole("button", { name: "+30", exact: true }).click();
    await scr.waitForSelector(".gs-new", { timeout: 5000 });
    await scr.keyboard.press("0");
    await scr.waitForSelector(".gs-new", { state: "detached", timeout: 5000 });
    !chrome ? pass("gate screen window: screen only, follows the controls (+30 → new time), 0 key puts it back on time") : fail("gate screen window: page chrome visible");
    await scr.close();
    // SimBrief: the pilot's latest OFP (mocked here)
    await page.route(/simbrief\.com\/api\/xml\.fetcher\.php/, (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          fetch: { status: "Success" },
          general: { icao_airline: "EZY", flight_number: "8101", initial_altitude: "35000", gc_distance: "750" },
          atc: { callsign: "EZY81AB" },
          origin: { icao_code: "EGKK", pos_lat: "51.148", pos_long: "-0.190", name: "GATWICK", plan_rwy: "26L" },
          destination: { icao_code: "LEMD", pos_lat: "40.472", pos_long: "-3.561", name: "BARAJAS" },
          times: { sched_out: new Date(Date.now() + 3 * 3600e3).toISOString(), est_out: new Date(Date.now() + 3 * 3600e3 + 10 * 60e3).toISOString(), sched_block: "02:20:00", taxi_out: "00:15:00" },
          aircraft: { icaocode: "A20N", name: "A320-251N", reg: "G-ABCD" },
          weights: { pax_count: "180" },
          params: { time_generated: new Date().toISOString() },
        }),
      }),
    );
    await page.goto(base + "/board?tab=gate", { waitUntil: "networkidle" });
    await page.getByPlaceholder("Your SimBrief username").fill("example-pilot");
    await page.getByRole("button", { name: "Use my latest OFP" }).click();
    await page.waitForSelector(".gs-dest");
    const sb = { dest: await page.locator(".gs-dest").textContent(), sub: await page.locator(".gs-dest-sub").textContent(), brand: await page.locator(".gs-wordmark").textContent(), st: await page.locator(".gs-status").innerText() };
    sb.dest === "Madrid" && /G-ABCD/.test(sb.sub) && sb.brand === "easyJet" && /sb=example-pilot/.test(page.url()) && /late=10/.test(page.url())
      ? pass("gate screen: a SimBrief OFP fills the screen (easyJet, Madrid, G-ABCD, its 10 min delay)")
      : fail(`gate screen: SimBrief ${JSON.stringify(sb)} ${page.url()}`);
    // entry points
    await page.goto(base + "/?al=EZY&dep=EGKK", { waitUntil: "networkidle" });
    await page.waitForSelector("table.flights tbody tr");
    await page.locator("table.flights tbody tr").first().click();
    await page.getByRole("link", { name: "Gate screen" }).click();
    await page.waitForURL(/\/board\?.*tab=gate/);
    await page.waitForSelector(".gs-dest");
    pass("finder: the flight card opens its gate screen");
    errors.filter((e) => !e.startsWith("__weather_") && !/Failed to load resource|ws:\/\/localhost:47800/.test(e)).length ? fail(`board: console errors ${JSON.stringify(errors.slice(0, 3))}`) : pass("board: 0 console errors");
    await ctx.close();
    for (const [width, theme] of [[1280, "dark"], [390, "light"], [390, "dark"]]) {
      const o = await open(gateUrl.pathname + gateUrl.search, { width, height: width < 500 ? 844 : 900, theme });
      await o.page.waitForSelector(".gs-dest");
      await checkPage(`gate screen ${width}px ${theme}`, o.page, o.errors);
      await o.ctx.close();
    }
  });

  /* ---------- every page × width × theme ---------- */
  const pages = ["/?al=EZY&dep=EGKK", "/?al=EZY&dep=EGKK&view=places", "/?al=&view=places&cc=GB", "/?al=&dep=EGBB&arr=LOWI", "/?al=&dep=LEMD&arr=C:ES&view=map", "/brief", "/settings", "/journeys", "/journeys?from=EGBB&to=LOWI&legs=5", "/journeys?from=EGBB&via=EHAM&to=LEMD&t=1&sort=quickest", "/board", "/board?ap=EGKK&h=12", "/range", "/landings"];
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390])
      for (const path of pages) {
        const { ctx, page, errors } = await open(path, { width, height: width < 500 ? 844 : 900, theme });
        if (path.startsWith("/?")) await page.waitForSelector(path.includes("places") ? ".place-list li" : path.includes("LOWI") ? ".empty-note .btn" : path.includes("map") ? ".routes-tbl tbody tr" : "table.flights tbody tr", { timeout: 20000 });
        if (path === "/brief") await page.waitForTimeout(300);
        if (path.startsWith("/journeys?")) await page.waitForSelector(".jr-detail .jr-leg", { timeout: 60000 });
        if (path.startsWith("/board?")) await page.waitForSelector(".fids-tbl tbody tr", { timeout: 30000 });
        if (path === "/range") await page.waitForSelector(".range-ring", { timeout: 20000 });
        await checkPage(`${path} ${width}px ${theme}`, page, errors);
        await ctx.close();
      }

  /* ---------- brief with a flight: weather ---------- */
  await section("brief", async () => {
    const { ctx, page, errors } = await open("/?al=EZY&dep=EGKK");
    await page.waitForSelector("table.flights tbody tr");
    await page.locator("table.flights tbody tr").first().click();
    await page.getByRole("link", { name: /Open brief/ }).click();
    await page.waitForURL(/\/brief/);
    await page.waitForSelector(".fcard");
    await page.waitForTimeout(4000);
    const wx = await page.locator("#weather").innerText();
    /kt|KT/.test(wx) ? pass("brief: weather rendered") : fail(`brief: no weather values (${wx.slice(0, 120)})`);
    const parts = await page.evaluate(() => ({
      halves: document.querySelectorAll("#weather .wb-half").length,
      scenes: document.querySelectorAll("#weather .wb-scene").length,
      strip: document.querySelectorAll("#weather .wb-tl-bar i").length,
      fcst: [...document.querySelectorAll("#weather .pp-line:not(.pp-foot)")].filter((p) => p.textContent.startsWith("FCST")).length,
    }));
    await page.locator("#weather .wtoggle summary").click();
    const cmpRows = await page.locator("#weather .wb-cmp tbody tr").count();
    parts.halves === 2 && parts.scenes === 2 && parts.strip === 48 && parts.fcst === 2 && cmpRows === 10
      ? pass(`brief: verdict, 2 scenes, trip strip (48 hours), 2 FCST lines, comparison table (${cmpRows} rows)`)
      : fail(`brief: weather parts ${JSON.stringify({ ...parts, cmpRows })}`);
    await checkPage("brief with flight 1280 light", page, errors);
    await shot(page, "brief-day");
    // next leg on the brief: the full list link, then the sample (previewed below its button)
    const destBefore = (await page.locator(".fcard-end.arr .code-flap .flap").getAttribute("aria-label"))?.slice(0, 4);
    const allHref = await page.getByRole("link", { name: /Next leg: all flights from/ }).getAttribute("href");
    allHref?.includes(`dep=${destBefore}`) ? pass(`brief: Next leg links to all flights from ${destBefore}`) : fail(`brief: next-leg link ${allHref}`);
    await page.waitForSelector(".nextleg-preview .leg-badge, .nextleg-preview .muted.small:not(:empty)");
    const preview = await page.locator(".nextleg-preview").innerText();
    if (await page.locator(".nextleg-preview .leg-badge").count()) {
      await page.getByRole("button", { name: "A sample next leg" }).click();
      await page.waitForTimeout(1500);
      const origAfter = (await page.locator(".fcard-end.dep .code-flap .flap").getAttribute("aria-label"))?.slice(0, 4);
      origAfter === destBefore ? pass(`brief: sample next leg (${preview.split("\n")[0].replace(/\s+/g, " ")}) departs ${destBefore}`) : fail(`brief: sample leg departs ${origAfter}, expected ${destBefore}`);
    } else pass(`brief: no sample leg available (${preview})`);
    // an airport on the brief opens the finder with it as the origin
    const arrIcao = (await page.locator(".fcard-end.arr .code-flap .flap").getAttribute("aria-label"))?.slice(0, 4);
    const placeHref = await page.locator(".fcard-end.arr a.fcard-placelink").getAttribute("href");
    placeHref === `/?al=&dep=${arrIcao}` ? pass(`brief: arrival airport links to finder from ${arrIcao}`) : fail(`brief: airport link ${placeHref}`);

    // and back to the finder with that flight open
    await page.getByRole("link", { name: /Back to finder/ }).click();
    await page.waitForSelector(".drawer .fcard");
    pass("brief: back to finder opens the flight");
    await page.goBack({ waitUntil: "networkidle" });
    await page.waitForSelector(".fcard");
    await page.locator("#weather").scrollIntoViewIfNeeded();
    await shot(page, "brief-weather-day");
    const briefPath = page.url().replace(/^https?:\/\/[^/]+/, "");
    await ctx.close();
    const n = await open(briefPath, { theme: "dark" });
    await n.page.waitForSelector(".fcard");
    await n.page.waitForTimeout(2500);
    await checkPage("brief with flight 1280 dark", n.page, n.errors);
    await n.page.locator("#weather").scrollIntoViewIfNeeded();
    await shot(n.page, "brief-weather-night");
    await n.ctx.close();
  });

  /* ---------- settings: add an airframe, then it's offered ---------- */
  await section("settings", async () => {
    const { ctx, page, errors } = await open("/settings");
    await page.getByLabel("Name", { exact: true }).fill("G-TEST");
    await page.getByLabel("ICAO type").fill("A21N");
    await page.getByLabel("SimBrief airframe id or Plan link").fill("https://dispatch.simbrief.com/options/custom?type=1_2");
    await page.getByRole("button", { name: "Add airframe" }).click();
    const rowText = await page.locator(".airframes tbody").innerText();
    rowText.includes("G-TEST") && rowText.includes("1_2") ? pass("settings: airframe added from a pasted Plan link") : fail("settings: airframe not added");
    // display options apply in the finder
    await page.getByRole("radio", { name: /Split pill/ }).check();
    await page.getByRole("radio", { name: /Airline, then flight/ }).check();
    await page.locator("input[name=typeTheme]").nth(1).check();
    await page.locator("input[name=mapCodes]").nth(2).check();
    await page.goto(page.url().replace(/\/settings.*$/, "/?al=EZY&dep=EGKK"), { waitUntil: "networkidle" });
    await page.waitForSelector("table.flights tbody tr");
    const split = await page.locator("table.flights tbody tr").first().locator(".split-pill > *").first().getAttribute("class");
    const side = await page.locator("table.flights tbody .tbadge.tb-side").count();
    await page.getByRole("tab", { name: /Destinations/ }).click();
    await page.waitForSelector(".places .map svg");
    const codesOff = await page.locator(".places .map-port:not(.hub):not(.on) text").count();
    codesOff === 0 ? pass("settings: Destination codes off hides map codes") : fail(`settings: ${codesOff} codes still shown`);
    split?.includes("split-al") && side > 0 ? pass("settings: display choices apply (split pill, airline first, edge badges)") : fail(`settings: display not applied (${split}, ${side})`);
    await checkPage("finder with alt display 1280 light", page, errors);
    await page.goto(page.url().replace(/\/\?.*$/, "/settings"), { waitUntil: "networkidle" });
    await shot(page, "settings-day");
    // backup: download (gzip), clear everything, restore → the airframe and display choices come back
    await page.evaluate(() => localStorage.setItem("ofp-planner:logbook", JSON.stringify([{ id: "x", date: "2026-10-03", from: "EGBB", to: "LEMD" }])));
    const [bk] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Download a backup/ }).click()]);
    const gz = readFileSync(await bk.path());
    const backup = JSON.parse(gunzipSync(gz).toString("utf8"));
    gz[0] === 0x1f && gz[1] === 0x8b && /\.json\.gz$/.test(bk.suggestedFilename()) && backup.schema === "ofp-planner/backup" && backup.entries["ofp-planner:airframes"]?.includes("G-TEST")
      ? pass(`settings: backup downloads as gzip with everything stored (${Object.keys(backup.entries).length} keys, ${gz.length} B)`)
      : fail(`settings: backup ${bk.suggestedFilename()} ${backup.schema} ${Object.keys(backup.entries ?? {})}`);
    await page.getByRole("button", { name: "Clear all saved data…" }).click();
    await page.getByRole("button", { name: "Yes, clear everything" }).click();
    const cleared = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ofp-planner:")).length);
    await page.locator(".backup input[type=file]").setInputFiles({ name: "ofp-planner-backup.json.gz", mimeType: "application/gzip", buffer: gz });
    const confirmText = await page.locator(".backup .note-red").innerText();
    await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Yes, restore" }).click()]);
    await page.waitForSelector(".airframes tbody");
    const restored = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith("ofp-planner:")).map((k) => [k, localStorage.getItem(k)])));
    const same = Object.entries(backup.entries).every(([k, v]) => restored[k] === v) && Object.keys(restored).length === Object.keys(backup.entries).length;
    cleared === 0 && /1 logbook flight/.test(confirmText) && same && (await page.locator(".airframes tbody").innerText()).includes("G-TEST")
      ? pass("settings: restoring the backup after Clear all brings every entry back exactly")
      : fail(`settings: restore (cleared ${cleared}, confirm "${confirmText}", same ${same})`);
    await page.locator(".backup input[type=file]").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from('{"schema":"other"}') });
    (await page.locator(".backup .form-err").innerText()).includes("isn't an OFP Planner backup") ? pass("settings: a file that isn't a backup is refused") : fail("settings: bad backup not refused");
    errors.length ? fail(`settings: console errors ${JSON.stringify(errors)}`) : pass("settings: 0 console errors");
    await ctx.close();
  });

  /* ---------- 1.8: Settings → Display in groups, Rows | Preview ---------- */
  await section("settings display", async () => {
    const { ctx, page, errors } = await open("/settings");
    await page.waitForSelector(".dp-badges .dp-tr");
    // groups on the left with how many settings each holds
    const groups = await page.locator(".dp-nav-i").evaluateAll((b) => b.map((x) => x.innerText.replace(/\s+/g, " ").trim()));
    groups.join("|").toLowerCase() === "Finder layout 1|Flights list 6|Flight card 4|Maps 2|Logbook 2|What’s listed 2".toLowerCase()
      ? pass(`display: groups with their counts (${groups.join(", ")})`)
      : fail(`display: groups ${JSON.stringify(groups)}`);
    // one row per setting, a segmented control of real radios, "changed · undo", Reset all
    const before = await page.locator(".dp-changed").innerText();
    await page.getByRole("radio", { name: "Tinted" }).check();
    await page.getByRole("radio", { name: "Nothing" }).check();
    const changed = await page.locator(".dp-changed").innerText();
    const undos = await page.locator(".dp-undo").count();
    const plain = await page.locator(".dp-badges .tbadge").evaluateAll((b) => b.every((x) => x.classList.contains("tb-ink")));
    const key = await page.locator(".dp-key").innerText();
    await page.getByRole("button", { name: /Aircraft badge colour changed: undo/ }).click();
    const afterUndo = await page.locator(".dp-changed").innerText();
    const makerKey = await page.locator(".dp-key").innerText();
    await page.getByRole("button", { name: "Reset all" }).click();
    const afterReset = await page.locator(".dp-changed").innerText();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("ofp-planner:display")));
    before.startsWith("All") && changed === "2 changed from default" && undos === 2 && plain && /plain/.test(key) && afterUndo === "1 changed from default" && /Airbus/.test(makerKey) && afterReset.startsWith("All") && stored.airlineTag === "solid"
      ? pass("display: a segment changes the setting, “changed · undo” puts one back, Reset all the rest; “Nothing” makes plain badges and the key says so")
      : fail(`display: rows ${JSON.stringify({ before, changed, undos, plain, key, afterUndo, makerKey, afterReset, tag: stored.airlineTag })}`);
    // filled is one recipe: by airline it's a tint of the airline's colour with its edge, text in ink
    await page.getByRole("radio", { name: "Airline", exact: true }).check();
    const tint = await page.locator(".dp-badges .tbadge").first().evaluate((b) => {
      const cs = getComputedStyle(b);
      return { bg: cs.backgroundColor, border: cs.borderTopColor, ink: cs.color === getComputedStyle(document.body).color };
    });
    tint.bg !== tint.border && tint.ink ? pass(`display: filled by airline is a tint with the airline's edge (${tint.bg} / ${tint.border})`) : fail(`display: airline fill ${JSON.stringify(tint)}`);
    await checkPage("settings display rows 1280 light", page, errors);
    await shot(page, "settings-display-rows-day");
    // the pass style is three picture cards
    const cards = await page.locator(".dp-card:has(input[name=pass])").count();
    await page.locator(".dp-card").filter({ hasText: "Ticket, city first" }).click();
    const pass3 = await page.evaluate(() => JSON.parse(localStorage.getItem("ofp-planner:display")).pass);
    cards === 3 && pass3 === "city" ? pass("display: the pass style is three picture cards") : fail(`display: pass cards ${cards} ${pass3}`);
    // Preview: one live preview beside the rows; pointing at a row outlines what it changes; the view is remembered
    await page.getByRole("radio", { name: "Preview" }).check();
    await page.locator(".dp-nav-i", { hasText: "Flight card" }).click();
    await page.waitForSelector(".dp-pv .bp-sample.bp-city");
    await page.locator(".dp-row", { hasText: "Times by day" }).hover();
    const hot = await page.locator(".dp-pv .pv-hot").getAttribute("class");
    await page.getByRole("radio", { name: "Track" }).check();
    const live = await page.locator(".dp-pv .bp-sample").getAttribute("class");
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    const kept = await page.locator("input[name=settingsView]:checked").evaluate((i) => i.closest("label").innerText);
    hot?.includes("dp-pv-week") && live?.includes("bp-track") && kept === "Preview" && (await page.locator(".dp-pv").count()) === 1
      ? pass("display: Preview redraws the pass live, outlines what the pointed-at row changes, and is remembered")
      : fail(`display: preview ${JSON.stringify({ hot, live, kept })}`);
    await page.locator(".dp-nav-i", { hasText: "Flights list" }).click();
    await page.waitForSelector(".dp-pv .dp-tr");
    await checkPage("settings display preview 1280 light", page, errors);
    await shot(page, "settings-display-preview-day");
    await ctx.close();
    // a choice saved before 1.8 (edge badges by airline) shows as Airline + Edge
    {
      const o = await open("/settings");
      await o.page.evaluate(() => localStorage.setItem("ofp-planner:display", JSON.stringify({ typeColour: "airline", typeTheme: "side", settingsView: "nonsense" })));
      await o.page.reload({ waitUntil: "networkidle" });
      const c = await o.page.locator("input[name=typeColour]:checked").evaluate((i) => i.closest("label").innerText);
      const t = await o.page.locator("input[name=typeTheme]:checked").evaluate((i) => i.closest("label").innerText);
      const v = await o.page.locator("input[name=settingsView]:checked").evaluate((i) => i.closest("label").innerText);
      c === "Airline" && t === "Edge" && v === "Rows" ? pass("display: saved badge choices carry over (Airline + Edge); an unknown view falls back to Rows") : fail(`display: carry-over ${c} ${t} ${v}`);
      await o.ctx.close();
    }
    // both views at phone width and at night
    for (const [w, theme, view] of [
      [1280, "dark", "rows"],
      [1280, "dark", "preview"],
      [390, "light", "rows"],
      [390, "dark", "preview"],
    ]) {
      const o = await open("/settings", { width: w, height: 844, theme });
      await o.page.evaluate((v) => localStorage.setItem("ofp-planner:display", JSON.stringify({ settingsView: v })), view);
      await o.page.reload({ waitUntil: "networkidle" });
      await o.page.evaluate(() => (window.__cls = 0));
      await o.page.locator("#display").scrollIntoViewIfNeeded();
      if (view === "preview") {
        await o.page.locator(".dp-nav-i", { hasText: "Flight card" }).click();
        await o.page.waitForSelector(".dp-pv .bp-sample");
      } else await o.page.waitForSelector(".dp-badges .dp-tr");
      await checkPage(`settings display ${view} ${w} ${theme}`, o.page, o.errors);
      if (w === 390) await shot(o.page, `settings-display-${view}-phone-${theme}`);
      await o.ctx.close();
    }
  });

  /* ---------- 1.8: Finder layouts (Full, Calm, Roll first, In place) and the Full tweaks ---------- */
  await section("finder layouts", async () => {
    const at = async (display, path, opts) => {
      const o = await open("/settings", opts);
      await o.page.evaluate((d) => localStorage.setItem("ofp-planner:display", JSON.stringify(d)), display);
      await o.page.goto(`${base}${path}`, { waitUntil: "networkidle" });
      return o;
    };
    // Full (default), T4: the filters you haven't set fold behind More filters on a desktop too; a filter in use shows them
    {
      const o = await at({}, "/?al=RYR&dep=EBBR");
      await o.page.waitForSelector("table.flights tbody tr");
      const folded = await o.page.evaluate(() => ({ days: getComputedStyle(document.querySelector(".filters-grid > .days")).display, more: getComputedStyle(document.querySelector(".more-filters")).display }));
      await o.page.goto(`${base}/?al=RYR&dep=EBBR&days=1`, { waitUntil: "networkidle" });
      const shown = await o.page.evaluate(() => getComputedStyle(document.querySelector(".filters-grid > .days")).display);
      folded.days === "none" && folded.more !== "none" && shown !== "none" ? pass("full: unused filters fold behind More filters at 1280; a filter in use opens them") : fail(`full T4: ${JSON.stringify({ folded, shown })}`);
      // T3: the panel opens with the pass and the map; Times/Week/Details fold, and what was left open is remembered
      await o.page.locator("table.flights tbody tr").first().click();
      await o.page.waitForSelector(".drawer .fc-fold");
      const secs = await o.page.locator(".drawer .fc-fold > summary").allInnerTexts();
      const closed = await o.page.locator(".drawer .fc-fold[open]").count();
      const map = await o.page.locator(".drawer .fcard-rest > .route-map, .drawer .fcard-rest svg").count();
      await o.page.locator(".drawer .fc-fold > summary", { hasText: "Details" }).click();
      await o.page.locator("table.flights tbody tr").nth(1).click();
      await o.page.waitForTimeout(300);
      const kept = await o.page.locator('.drawer .fc-fold[data-sec="details"][open] .facts').count();
      secs.map((x) => x.toLowerCase()).includes("details") && closed === 0 && map > 0 && kept === 1
        ? pass(`full: the panel opens with pass and map, ${secs.join(", ")} folded; Details stays open for the next flight`)
        : fail(`full T3: ${JSON.stringify({ secs, closed, map, kept })}`);
      await checkPage("finder full 1280 light", o.page, o.errors);
      await o.ctx.close();
    }
    // T1 and T2: a dot for times that vary (explained once in the heading); what the filter pins shown short
    {
      const o = await at({ variesMark: "dot", pinShort: true }, "/?al=RYR&dep=EBBR");
      await o.page.waitForSelector("table.flights tbody tr");
      const t = await o.page.evaluate(() => ({
        dots: document.querySelectorAll("table.flights tbody .var-dot").length,
        head: document.querySelectorAll("table.flights thead .th-dot").length,
        tags: document.querySelectorAll("table.flights tbody .var-tag").length,
        sq: document.querySelectorAll("table.flights tbody .al-sq").length,
        names: document.querySelectorAll("table.flights tbody .al-tag, table.flights tbody .split-pill").length,
        fromCity: document.querySelector("table.flights tbody tr td:nth-child(2) small.city"),
        toCity: !!document.querySelector("table.flights tbody tr td:nth-child(3) small.city"),
      }));
      t.dots > 0 && t.head >= 1 && t.tags === 0 && t.sq > 0 && !t.fromCity && t.toCity
        ? pass(`full: VAR as a dot (${t.dots}, heading explains it); one airline as its colour square, the pinned origin as its code`)
        : fail(`full T1/T2: ${JSON.stringify(t)}`);
      await checkPage("finder full dot + short 1280 light", o.page, o.errors);
      await o.ctx.close();
    }
    // Calm: the sentence, short rows, the panel with tabs (the tab is remembered)
    {
      const o = await at({ finder: "calm" }, "/?al=RYR&dep=EBBR");
      await o.page.waitForSelector("table.flights tbody tr");
      const heads = await o.page.locator("table.flights thead th").allInnerTexts();
      const sentence = await o.page.locator(".sf").innerText();
      const day = await o.page.getByLabel("Day", { exact: true }).count();
      await o.page.locator("table.flights tbody tr").first().click();
      await o.page.waitForSelector(".drawer .fc-tabs");
      const tabs = await o.page.locator(".drawer .fc-tab").allInnerTexts();
      await o.page.getByRole("tab", { name: "Details" }).click();
      const facts = await o.page.locator(".drawer .fc-tabpanel .facts").count();
      await o.page.locator("table.flights tbody tr").nth(1).click();
      await o.page.waitForTimeout(300);
      const still = await o.page.locator(".drawer .fc-tab[aria-selected=true]").innerText();
      const h = heads.map((x) => x.trim().toLowerCase());
      !h.includes("from") && !h.includes("dist") && !h.includes("freq") && /flights from/.test(sentence) && day === 1 && tabs.length >= 2 && facts === 1 && /details/i.test(still)
        ? pass(`calm: “${sentence.replace(/\s+/g, " ").trim()}”; short rows (${h.join(", ")}); panel tabs ${tabs.join(" | ")}, the last tab kept`)
        : fail(`calm: ${JSON.stringify({ h, sentence, day, tabs, facts, still })}`);
      await checkPage("finder calm 1280 light", o.page, o.errors);
      await o.ctx.close();
    }
    // Roll first: opens on the question with a rolled flight; Roll again changes it; a row from the list lands in the hero
    {
      const o = await at({ finder: "roll" }, "/?al=RYR&dep=EBBR");
      await o.page.waitForSelector(".roll-hero .rh-card .fcard");
      const q = await o.page.locator("#rh-q").innerText();
      const first = await o.page.locator(".rh-card .fcard-no").innerText();
      let again = first;
      for (let i = 0; i < 5 && again === first; i++) {
        await o.page.getByRole("button", { name: "Roll again" }).click();
        again = await o.page.locator(".rh-card .fcard-no").innerText();
      }
      const row = o.page.locator("table.flights tbody tr").nth(3);
      const ident = (await row.locator(".row-btn").innerText()).replace(/\s+/g, "");
      await row.click();
      await o.page.waitForTimeout(300);
      const inHero = (await o.page.locator(".rh-card .fcard-no").innerText()).replace(/\s+/g, "");
      const drawers = await o.page.locator(".drawer").count();
      /where are you flying from/i.test(q) && again !== first && inHero.includes(ident.replace(/^[A-Z]{2,3}(?=\d)/, "")) && drawers === 0
        ? pass(`roll first: opens on “${q}” with ${first.replace(/\s+/g, " ")} rolled; Roll again → ${again.replace(/\s+/g, " ")}; ${ident} from the list lands in the hero`)
        : fail(`roll: ${JSON.stringify({ q, first, again, ident, inHero, drawers })}`);
      await checkPage("finder roll 1280 light", o.page, o.errors);
      await o.ctx.close();
    }
    // In place: the row opens under itself (pass and map), no floating panel; picking it again closes it
    {
      const o = await at({ finder: "place" }, "/?al=RYR&dep=EBBR");
      await o.page.waitForSelector("table.flights tbody tr");
      await o.page.locator("table.flights tbody tr").nth(2).click();
      await o.page.waitForSelector("tr.row-open .fcard");
      const r = await o.page.evaluate(() => {
        const open = document.querySelector("tr.row-open");
        return { prev: open.previousElementSibling.classList.contains("sel"), drawer: document.querySelectorAll(".drawer").length, map: !!open.querySelector(".fc-tabpanel svg, .fc-tabpanel canvas") };
      });
      await checkPage("finder in place 1280 light", o.page, o.errors);
      await o.page.locator("table.flights tbody tr.sel .row-btn").click();
      const closed = await o.page.locator("tr.row-open").count();
      r.prev && r.drawer === 0 && r.map && closed === 0 ? pass("in place: the picked row opens under itself with the pass and the map, no panel; picking it again closes it") : fail(`place: ${JSON.stringify({ ...r, closed })}`);
      await o.ctx.close();
    }
    // every layout at 1280 and 390, day and night, with a flight open
    for (const layout of ["full", "calm", "roll", "place"])
      for (const [w, theme] of [
        [1280, "dark"],
        [390, "light"],
        [390, "dark"],
      ]) {
        const o = await at({ finder: layout }, "/?al=RYR&dep=EBBR", { width: w, height: 844, theme });
        await o.page.waitForSelector(layout === "roll" ? ".rh-card .fcard" : "table.flights tbody tr");
        await o.page.evaluate(() => (window.__cls = 0));
        if (layout !== "roll") {
          await o.page.locator("table.flights tbody tr .row-btn").nth(1).click();
          await o.page.waitForSelector(layout === "place" ? "tr.row-open .fcard" : ".drawer .fcard");
        }
        await o.page.waitForTimeout(500);
        await checkPage(`finder ${layout} ${w} ${theme}`, o.page, o.errors);
        if (w === 390) await shot(o.page, `finder-${layout}-phone-${theme}`);
        else await shot(o.page, `finder-${layout}-${theme}`);
        await o.ctx.close();
      }
  });

  /* ---------- 1.5.0: one row per flight, times by weekday ---------- */
  await section("1.5.0", async () => {
    const FR = encodeURIComponent("RYR:RYR658:EBBR-EIDW:1234567");
    const fr658 = async (page) => {
      await page.waitForSelector("table.flights tbody tr");
      const row = page.locator("table.flights tbody tr", { hasText: "FR658" });
      return { n: await row.count(), dep: (await row.first().locator("td:nth-child(4)").textContent())?.trim() ?? "" };
    };
    const { ctx, page, errors } = await open("/?al=RYR&dep=EBBR&arr=EIDW&days=1");
    const mon = await fr658(page);
    await page.goto(`${base}/?al=RYR&dep=EBBR&arr=EIDW&days=3`, { waitUntil: "networkidle" });
    const wed = await fr658(page);
    mon.n === 1 && wed.n === 1 && /^07:35VAR$/.test(mon.dep) && /^08:30VAR$/.test(wed.dep)
      ? pass(`per-day: FR658 is one row; Monday shows 07:35, Wednesday 08:30, with the VAR mark (${mon.dep} / ${wed.dep})`)
      : fail(`per-day: FR658 rows/times ${JSON.stringify({ mon, wed })}`);
    for (const q of ["FR658", "FR 658"]) {
      await page.goto(`${base}/?al=RYR&dep=EBBR&arr=EIDW&q=${encodeURIComponent(q)}`, { waitUntil: "networkidle" });
      const n = (await fr658(page)).n;
      n === 1 ? pass(`search: "${q}" (IATA code) finds FR658`) : fail(`search: "${q}" found ${n} FR658 rows`);
    }
    await page.goto(`${base}/?al=RYR&dep=EBBR&arr=EIDW&days=3&after=0820&ref=out&sched=1`, { waitUntil: "networkidle" });
    const wedAfter = (await fr658(page)).n;
    await page.goto(`${base}/?al=RYR&dep=EBBR&arr=EIDW&days=1&after=0820&ref=out&sched=1`, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    const monAfter = await page.locator("table.flights tbody tr", { hasText: "FR658" }).count();
    await page.goto(`${base}/?al=RYR&dep=EBBR&arr=EIDW&days=1,3&after=0820&ref=out&sched=1`, { waitUntil: "networkidle" });
    const eitherAfter = (await fr658(page)).n;
    wedAfter === 1 && monAfter === 0 && eitherAfter === 1
      ? pass("per-day: After 08:20Z uses the chosen day's times (Wed 08:30 in, Mon 07:35 out, Mon+Wed in)")
      : fail(`per-day: after by day wed ${wedAfter} mon ${monAfter} either ${eitherAfter}`);
    // the brief: the next Monday shows Monday's times and highlights Monday in the week table
    // (a date in the past is ignored by design, so this can't be a fixed date)
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
    await page.goto(`${base}/brief?f=${FR}&d=${monday.toISOString().slice(0, 10)}`, { waitUntil: "networkidle" });
    await page.waitForSelector(".week-tbl tr.cur");
    const cur = (await page.locator(".week-tbl tr.cur th").textContent())?.trim();
    const oooiOut = (await page.locator(".oooi").first().locator("tbody tr").first().locator("td").first().textContent())?.trim();
    const weekRows = await page.locator(".week-tbl tbody tr").count();
    cur === "Mon" && oooiOut?.startsWith("07:35Z") && weekRows === 7
      ? pass(`brief: Monday's times (STD ${oooiOut?.slice(0, 6)}), the week table's Monday row highlighted, 7 days`)
      : fail(`brief: per-day ${cur} ${oooiOut} rows ${weekRows}`);
    await checkPage("brief week table 1280 light", page, errors);
    await ctx.close();
    // the other styles from Settings → Display, and the day tabs switching the OOOI table
    for (const [week, sel] of [
      ["grouped", ".week-grp tbody tr"],
      ["timeline", ".week-tl-row:not(.week-tl-axis)"],
      ["tabs", ".week-tab"],
    ]) {
      const o = await open(`/brief?f=${FR}&d=2026-10-12`, { theme: week === "timeline" ? "dark" : "light" });
      await o.page.evaluate((w) => localStorage.setItem("ofp-planner:display", JSON.stringify({ week: w })), week);
      await o.page.reload({ waitUntil: "networkidle" });
      // the day tabs go with the times table, which is the back of the pass: turn it over
      if (week === "tabs") await o.page.locator(".bp-flip").click();
      await o.page.waitForSelector(sel);
      const n = await o.page.locator(sel).count();
      let extra = "";
      if (week === "tabs") {
        await o.page.getByRole("button", { name: /^Wed/ }).click();
        extra = (await o.page.locator(".oooi").first().locator("tbody tr").first().locator("td").first().textContent())?.trim().slice(0, 6) ?? "";
      }
      const ok = week === "grouped" ? n === 5 : week === "timeline" ? n === 7 : n === 7 && extra === "08:30Z";
      ok ? pass(`brief: times by day as ${week} (${n}${extra ? `, Wed tab → ${extra}` : ""})`) : fail(`brief: ${week} ${n} ${extra}`);
      await checkPage(`brief week ${week} ${week === "timeline" ? "1280 dark" : "1280 light"}`, o.page, o.errors);
      await o.ctx.close();
    }
    // phone width: the week table fits
    const ph = await open(`/brief?f=${FR}&d=2026-10-12`, { width: 390, height: 844 });
    await ph.page.waitForSelector(".week-tbl");
    await checkPage("brief week table 390 light", ph.page, ph.errors);
    await ph.ctx.close();
    // the varies mark as a word; an id from before the merge still opens the flight; the gate screen uses that day's time
    const w = await open("/?al=RYR&dep=EBBR&arr=EIDW&days=1");
    await w.page.evaluate(() => localStorage.setItem("ofp-planner:display", JSON.stringify({ variesMark: "word" })));
    await w.page.reload({ waitUntil: "networkidle" });
    const word = (await fr658(w.page)).dep;
    /07:35\s*varies/i.test(word) ? pass(`finder: varies mark as a word (${word.replace(/\s+/g, " ")})`) : fail(`finder: varies word ${word}`);
    await w.page.goto(`${base}/brief?f=${encodeURIComponent("RYR:RYR658:EBBR-EIDW:234567~1")}`, { waitUntil: "networkidle" });
    await w.page.waitForSelector(".fcard-no");
    (await w.page.locator(".fcard-no").textContent())?.includes("658") ? pass("brief: a saved id from before the merge still finds FR658") : fail("brief: old id not found");
    await w.page.goto(`${base}/board?tab=gate&f=${FR}&d=2026-10-14`, { waitUntil: "networkidle" });
    await w.page.waitForSelector(".gs-status b");
    const gs = (await w.page.locator("main").innerText()).replace(/\s+/g, " ");
    /10:30/.test(gs) ? pass("gate screen: Wednesday's FR658 departs 10:30 local (08:30Z)") : fail(`gate screen: per-day time ${gs.slice(0, 200)}`);
    await w.ctx.close();
  });

  /* ---------- 1.3.1: board rows, favourites drag, route sort and flags, journeys avoid ---------- */
  await section("1.3.1", async () => {
    const { ctx, page, errors } = await open("/board?ap=EHAM");
    await page.waitForSelector(".fids-tbl tbody tr", { timeout: 30000 });
    const off = await page.$$eval(".fids-tbl tbody tr", (trs) => trs.slice(0, 12).flatMap((tr) => [...tr.cells].map((c) => Math.abs(c.getBoundingClientRect().bottom - tr.getBoundingClientRect().bottom))));
    off.length && Math.max(...off) < 1 ? pass(`board: every cell meets its row's bottom border (${off.length} cells)`) : fail(`board: cell bottoms off by ${Math.max(...off)} px`);

    // favourites: two groups seeded from real flights; drag within a group, across groups, and with the keyboard
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    const ids = await page.evaluate(async () => {
      const fl = (await fetch("/data/airlines/EZY.json").then((r) => r.json())).flights.slice(0, 5);
      const fav = fl.map((f, i) => ({ id: `EZY:${f.cs}:${f.o}-${f.d}:${f.days.join("")}`, al: "EZY", op: f.op, fn: f.fn, cs: f.cs, o: f.o, d: f.d, std: null, at: i, days: f.days, group: i < 3 ? "A" : "B" }));
      localStorage.setItem("ofp-planner:favourites", JSON.stringify(fav));
      localStorage.setItem("ofp-planner:fav-groups", JSON.stringify(["A", "B"]));
      return fav.map((f) => f.id);
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("[data-fav]");
    await page.evaluate(() => document.querySelector("#lib-fav-h").scrollIntoView({ block: "start" }));
    const order = () => page.$$eval("[data-fav-group]", (gs) => Object.fromEntries(gs.map((g) => [g.dataset.favGroup, [...g.querySelectorAll("[data-fav]")].map((r) => r.dataset.fav)])));
    const drag = async (from, to) => {
      const a = await from.boundingBox();
      const b = await to();
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 12, { steps: 3 });
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
    };
    const lastRowA = async () => {
      const r = await page.locator('[data-fav-group="A"] [data-fav]').nth(2).boundingBox();
      return { x: r.x + 300, y: r.y + r.height - 4 };
    };
    await drag(page.locator(".fl-grip").first(), lastRowA);
    let o = await order();
    o.A.join() === [ids[1], ids[2], ids[0]].join() ? pass("favourites: dragging a row below another reorders the group") : fail(`favourites: reorder ${JSON.stringify(o.A)}`);
    await drag(page.locator(".fl-grip").first(), async () => {
      const h = await page.locator('[data-fav-group="B"] .grp-head').boundingBox();
      return { x: h.x + 300, y: h.y + h.height / 2 };
    });
    o = await order();
    o.A.length === 2 && o.B.at(-1) === ids[1] ? pass("favourites: dropping on another group moves the flight to its end") : fail(`favourites: move ${JSON.stringify(o)}`);
    await page.locator(`[data-grip="${ids[1]}"]`).focus();
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(100);
    o = await order();
    const focused = await page.evaluate(() => document.activeElement?.dataset.grip);
    o.B.indexOf(ids[1]) === 1 && focused === ids[1] ? pass("favourites: arrow keys on the grip move a row and keep focus") : fail(`favourites: keyboard ${JSON.stringify(o.B)} focus ${focused}`);
    await checkPage("settings favourites after drag 1280 light", page, errors);

    // map tab: city and flag on each route, distance sort
    await page.goto(`${base}/?al=&dep=EGKK&view=map`, { waitUntil: "networkidle" });
    await page.waitForSelector(".routes-tbl tbody tr");
    const flags = await page.locator(".routes-tbl tbody tr").first().locator(".route-names .flag").count();
    const aps = await page.locator(".routes-tbl tbody tr").first().locator(".route-aps > span").count();
    flags === 2 && aps === 2 ? pass("map tab: each route shows both cities with their flags, and the airport names beside them") : fail(`map tab: ${flags} flags, ${aps} airport names on the first route`);
    const sorted0 = await page.locator(".routes-tbl th[aria-sort]").evaluateAll((t) => t.map((x) => `${x.textContent}:${x.getAttribute("aria-sort")}`));
    sorted0.length === 1 && /Flights \/ week.*descending/.test(sorted0[0]) ? pass("map tab: sorted by flights a week by default") : fail(`map tab: default sort ${sorted0}`);
    await page.getByRole("button", { name: "Distance" }).click();
    const nm = (await page.locator(".routes-tbl tbody tr td:last-child").allTextContents()).map((t) => parseInt(t)).filter((n) => !Number.isNaN(n));
    nm.length > 5 && nm.every((x, i) => !i || nm[i - 1] >= x) ? pass(`map tab: Distance sorts longest first (${nm[0]} nm)`) : fail(`map tab: distance sort ${nm.slice(0, 6)}`);
    await page.getByRole("button", { name: "Busiest first" }).click();
    const sorted1 = await page.locator(".routes-tbl th[aria-sort]").evaluateAll((t) => t.map((x) => `${x.textContent}:${x.getAttribute("aria-sort")}`));
    sorted1.length === 1 && /Flights \/ week.*descending/.test(sorted1[0]) ? pass("map tab: Busiest first goes back to flights a week") : fail(`map tab: reset gave ${sorted1}`);

    // journeys: avoid Germany
    const stops = async (qs) => {
      await page.goto(`${base}/journeys?${qs}`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.querySelector(".jr-card, .jr-results .empty-note") && !document.querySelector(".jr-split.is-stale"), null, { timeout: 60000 });
      return page.locator(".jr-card .jr-chain").evaluateAll((els) => els.map((e) => [...e.querySelectorAll(".jr-stop")].map((s) => s.textContent.trim())));
    };
    const plain = await stops("from=EGBB&to=LTFM&legs=2");
    const avoided = await stops("from=EGBB&to=LTFM&legs=2&avoid=C:DE");
    const chip = await page.locator(".jr-chip-avoid").allTextContents();
    plain.some((s) => s.some((x) => x.startsWith("ED"))) && avoided.length && !avoided.some((s) => s.some((x) => x.startsWith("ED"))) && chip.some((c) => c.includes("Germany"))
      ? pass(`journeys: avoid Germany drops the German stops (${plain.length} → ${avoided.length} journeys)`)
      : fail(`journeys: avoid ${JSON.stringify(avoided.slice(0, 3))} chips ${chip}`);
    errors.length ? fail(`1.3.1: console errors ${JSON.stringify(errors.slice(0, 2))}`) : pass("1.3.1: 0 console errors");
    await ctx.close();
  });

  /* ---------- logbook: import, map, totals, add, export ---------- */
  await section("logbook", async () => {
    const ROW = ".log-tbl tbody tr:not(.log-detail):not(.log-month)";
    const { ctx, page, errors } = await open("/logbook");
    await page.waitForSelector(".log-form");
    const file = {
      schema: "ofp-planner/logbook",
      version: 1,
      flights: [
        { date: "2026-10-03", from: "EGBB", to: "LEMD", callsign: "EZY22N", flight: "U2227", type: "A20N", reg: "G-ABCD", airMin: 128, landingFpm: -407, status: "on-time" },
        { date: "2026-10-05", from: "LOWI", to: "EGBB", callsign: "EZY34MH", type: "A20N", std: "16:00", sta: "17:50", out: "16:05", off: "16:18", on: "18:02", in: "18:10", landingFpm: 180 },
        { date: "2026-10-06", from: "XX", to: "EGBB" },
      ],
    };
    await page.locator("input[type=file]").setInputFiles({ name: "log.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
    await page.waitForSelector(".log-tbl tbody tr");
    const msg = await page.locator(".log-io [role=status]").innerText();
    const rows = await page.locator(ROW).count();
    /2 new/.test(msg) && /Skipped 1/.test(msg) && rows === 2 ? pass("logbook: import adds good flights and names the skipped one") : fail(`logbook: import ${msg} rows ${rows}`);
    const late = await page.locator(ROW, { hasText: "EZY34MH" }).first().innerText();
    /LATE/.test(late) && /-180(?!\d)/.test(late) && /2h 05m/.test(late) ? pass("logbook: status, landing rate and block time from OOOI (late +20, -180 fpm, 2h 05m)") : fail(`logbook: derived ${late.replace(/\s+/g, " ")}`);
    await page.waitForSelector(".log-map .map-route", { timeout: 20000 });
    (await page.locator(".log-map .map-route").count()) === 2 ? pass("logbook: map draws each route flown") : fail("logbook: map routes");
    // the list: month headings, a scrolling box, hover → route on the map, tooltips for times and airports
    const month = await page.locator(".log-tbl .log-month").first().innerText();
    const box = await page.locator(".log-wrap").evaluate((el) => getComputedStyle(el).maxHeight);
    /OCTOBER 2026/i.test(month) && /2 flights/.test(month) && box !== "none" ? pass(`logbook: flights under month headings in a box of at most ${box} (${month.replace(/\s+/g, " ")})`) : fail(`logbook: month ${month} box ${box}`);
    await page.locator(ROW, { hasText: "EZY34MH" }).first().hover();
    await page.waitForTimeout(200);
    const lit = await page.locator(".log-map .map-route.on").count();
    await page.locator(ROW, { hasText: "EZY34MH" }).first().locator(".log-status").hover();
    await page.waitForTimeout(200);
    const timesTip = await page.locator("#ofp-tip").innerText();
    lit === 1 && /OUT\s+16:05Z\s+sched 16:00 · \+5m/.test(timesTip) && /IN\s+18:10Z/.test(timesTip) && /Block 2h 05m/.test(timesTip)
      ? pass("logbook: hovering a flight lights its route; its status shows OUT/OFF/ON/IN against the schedule")
      : fail(`logbook: hover lit ${lit}, tip ${timesTip.replace(/\s+/g, " ")}`);
    await page.locator(ROW, { hasText: "EZY34MH" }).first().locator(".log-place").first().hover();
    await page.waitForTimeout(200);
    const apTip = await page.locator("#ofp-tip").innerText();
    /Innsbruck/.test(apTip) && /Austria/.test(apTip) && /ICAO\s+LOWI/.test(apTip) && /IATA\s+INN/.test(apTip) && /1 time/.test(apTip)
      ? pass("logbook: an airport's city shows its name, country, codes and your visits")
      : fail(`logbook: airport tip ${apTip.replace(/\s+/g, " ")}`);
    await page.getByRole("button", { name: "Punctuality" }).click();
    await page.waitForTimeout(200);
    const bars = await page.locator(".log-tbl .log-bar").count();
    const barTip = await page.locator(ROW, { hasText: "EZY34MH" }).first().locator(".log-bar").getAttribute("aria-label");
    await page.getByRole("button", { name: "Airports" }).click();
    bars === 1 && barTip === "scheduled 16:00–17:50Z, flown 16:05–18:10Z" && (await page.locator(".log-tbl .log-place").count()) === 4
      ? pass("logbook: the Punctuality switch shows scheduled vs flown bars (none for a flight without times), and Airports switches back")
      : fail(`logbook: punctuality bars ${bars} ${barTip}`);
    const f = page.locator("#log-form");
    await f.getByRole("combobox", { name: "From" }).fill("EGKK");
    await page.keyboard.press("Enter");
    await f.getByRole("combobox", { name: "To" }).fill("LFPG");
    await page.keyboard.press("Enter");
    await f.getByLabel("Callsign").fill("EZY8011");
    // the optional groups are folded on an empty form; open one to fill it
    const folded = await f.locator("details.log-opt:not([open])").count();
    folded === 2 ? pass("logbook: an empty form folds Times and Landing and more (date, route, save)") : fail(`logbook: ${folded} groups folded`);
    await f.locator("summary", { hasText: "Landing and more" }).click();
    await f.getByLabel("Landing rate (fpm)").fill("-95");
    await f.getByRole("button", { name: "Add to logbook" }).click();
    await page.waitForTimeout(300);
    (await page.locator(ROW).count()) === 3 ? pass("logbook: a flight added by hand joins the list") : fail("logbook: add by hand");
    await page.locator(ROW, { hasText: "U2227" }).first().click();
    await page.locator(".log-detail").getByRole("button", { name: "Edit" }).click();
    await f.getByLabel(/Listed time/).fill("17:35");
    await f.getByRole("button", { name: "Save changes" }).click();
    await page.waitForTimeout(300);
    const edited = (await page.locator(ROW, { hasText: "U2227" }).first().locator(".log-status").getAttribute("data-tip-rows")) ?? "";
    /17:35/.test(edited) && (await page.locator(ROW).count()) === 3 ? pass("logbook: editing a flight's listed time updates it in place") : fail(`logbook: edit listed time ${edited}`);
    await page.locator(ROW, { hasText: "EZY34MH" }).first().click();
    await page.locator(".log-detail").getByRole("button", { name: "Edit" }).click();
    await f.getByLabel("Status").selectOption("delayed");
    await f.getByRole("button", { name: "Save changes" }).click();
    await page.waitForTimeout(300);
    const chosen = await page.locator(ROW, { hasText: "EZY34MH" }).first().innerText();
    /DELAYED/.test(chosen) && !/LATE/.test(chosen) ? pass("logbook: a chosen status overrides the one from the times (late → delayed)") : fail(`logbook: chosen status ${chosen.replace(/\s+/g, " ")}`);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^Export/ }).click()]);
    const out = JSON.parse(readFileSync(await dl.path(), "utf8"));
    out.schema === "ofp-planner/logbook" && out.flights.length === 3 ? pass("logbook: export writes the same file format back") : fail(`logbook: export ${out.schema} ${out.flights?.length}`);
    // layout shift is measured on a fresh load with flights in the logbook
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.goto(`${base}/logbook`, { waitUntil: "networkidle" });
    await page.waitForSelector(".log-map .map-route", { timeout: 20000 });
    await checkPage("logbook 1280 light", page, errors);
    await shot(page, "logbook-day");
    // Settings → Display: flight strips
    await page.evaluate(() => localStorage.setItem("ofp-planner:display", JSON.stringify({ logbook: "strips" })));
    await page.goto(`${base}/logbook`, { waitUntil: "networkidle" });
    await page.waitForSelector(".log-strips .strip");
    const strips = await page.locator(".log-strips .strip").count();
    await page.locator(".strip", { hasText: "EZY34MH" }).first().hover();
    await page.waitForTimeout(200);
    const stripLit = await page.locator(".log-map .map-route.on").count();
    await page.locator(".strip", { hasText: "EZY34MH" }).locator(".log-date").click();
    const stripOpen = await page.locator(".strip-detail").getByRole("button", { name: "Edit" }).count();
    strips === 3 && stripLit === 1 && stripOpen === 1 && !(await page.locator(".log-tbl").count())
      ? pass("logbook: flight strips (Settings) list every flight, light the route on hover and open the details")
      : fail(`logbook: strips ${strips} lit ${stripLit} open ${stripOpen}`);
    await checkPage("logbook strips 1280 light", page, errors);
    await ctx.close();
    const m = await open("/logbook", { width: 390, height: 844, theme: "dark" });
    await m.page.waitForSelector(".log-form");
    await checkPage("logbook 390 dark", m.page, m.errors);
    // Settings → Display → route lines: great circle (straight here) or rhumb line (bends with the grid)
    const bend = async (lines) => {
      await m.page.evaluate((l) => {
        localStorage.setItem("ofp-planner:display", JSON.stringify({ mapLines: l }));
        localStorage.setItem("ofp-planner:logbook", JSON.stringify([{ id: "b", date: "2026-10-05", from: "EGKK", to: "LTAI", callsign: "EZY1", landingFpm: -100 }]));
      }, lines);
      await m.page.goto(`${base}/logbook`, { waitUntil: "networkidle" });
      await m.page.waitForSelector(".log-map .map-line");
      await m.page.waitForTimeout(1600);
      // furthest the drawn line strays from the straight chord between its ends, in px
      return m.page.locator(".log-map .map-line").first().evaluate((el) => {
        const n = el.getTotalLength();
        const a = el.getPointAtLength(0);
        const b = el.getPointAtLength(n);
        let max = 0;
        for (let i = 1; i < 20; i++) {
          const p = el.getPointAtLength((n * i) / 20);
          max = Math.max(max, Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / Math.hypot(b.x - a.x, b.y - a.y));
        }
        return Math.round(max * 10) / 10;
      });
    };
    const great = await bend("great");
    const rhumb = await bend("rhumb");
    great < 1.5 && rhumb > 4
      ? pass(`map lines: shortest way is straight (${great} px off the chord), along the grid bends (${rhumb} px) — Gatwick → Antalya`)
      : fail(`map lines: great ${great} px, rhumb ${rhumb} px`);
    for (const style of ["table", "strips"]) {
      await m.page.evaluate((s) => {
        localStorage.setItem("ofp-planner:display", JSON.stringify({ logbook: s }));
        localStorage.setItem("ofp-planner:logbook", JSON.stringify([{ id: "a", date: "2026-10-05", from: "LOWI", to: "EGBB", callsign: "EZY34MH", flight: "U2234", type: "A20N", std: "16:00", sta: "17:50", out: "16:05", in: "18:10", landingFpm: -180 }]));
      }, style);
      await m.page.goto(`${base}/logbook`, { waitUntil: "networkidle" });
      await m.page.waitForSelector(".log-wrap");
      const w = await m.page.locator(".log-wrap").evaluate((el) => [el.scrollWidth, el.clientWidth]);
      w[0] <= w[1] ? pass(`logbook: ${style} fits a 390 px phone without sideways scrolling`) : fail(`logbook: ${style} at 390 is ${w[0]} in ${w[1]}`);
      await checkPage(`logbook ${style} 390 dark`, m.page, m.errors);
    }
    await m.ctx.close();
  });

  /* ---------- 1.5.2: one flight in two favourite groups (a leg two saved journeys share) ---------- */
  await section("shared favourites", async () => {
    const { ctx, page, errors } = await open("/journeys?from=EGBB&via=EHAM&to=LEMD&t=1&sort=quickest");
    await page.waitForFunction(() => document.querySelector(".jr-card") && !document.querySelector(".jr-split.is-stale"), null, { timeout: 60000 });
    // the same journey saved twice: both groups keep both legs
    for (let i = 0; i < 2; i++) {
      await page.getByRole("button", { name: "Save as a favourites group" }).click();
      await page.waitForFunction((n) => document.querySelector(".jr-acts [role=status]")?.textContent.includes(n ? "via 1 stop 2" : "via 1 stop"), i);
    }
    const said = await page.locator(".jr-acts [role=status]").textContent();
    /Shared/.test(said) && /also in “EGBB → LEMD via 1 stop”/.test(said) ? pass("shared favourites: saving a journey says which legs are already in another group") : fail(`shared favourites: status "${said}"`);
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-fav]");
    const g1 = '[data-fav-group="EGBB → LEMD via 1 stop"]';
    const g2 = '[data-fav-group="EGBB → LEMD via 1 stop 2"]';
    const rows = async (g) => page.locator(`${g} .fl-row`).count();
    const [a, b] = [await rows(g1), await rows(g2)];
    const head = await page.locator(`${g1} .grp-shared`).textContent();
    a === 2 && b === 2 && /2 shared/.test(head) ? pass("shared favourites: both groups keep both legs and say 2 shared") : fail(`shared favourites: rows ${a}/${b} head "${head}"`);
    await page.locator(`${g1} .fl-row`).first().hover();
    const lit = await page.locator(`${g2} .fl-row.is-twin`).count();
    lit === 1 ? pass("shared favourites: hovering a shared leg lights its row in the other group") : fail(`shared favourites: ${lit} twins lit`);
    const id = await page.locator(`${g1} .fl-row`).first().getAttribute("data-fav");
    await page.locator(`${g1} .fl-row`).first().getByRole("button", { name: /stays in/ }).click();
    const after = [await rows(g1), await rows(g2), await page.locator(`${g2} [data-fav="${id}"]`).count()];
    after.join() === "1,2,1" ? pass("shared favourites: removing a shared leg from one group keeps it in the other") : fail(`shared favourites: after remove ${after}`);
    await checkPage("settings shared favourites 1280 light", page, errors);
    // the flight card: ticks for each group, and a note when it's in more than one
    await page.goto(`${base}/brief?f=${encodeURIComponent(id)}`, { waitUntil: "networkidle" });
    await page.waitForSelector(".fav-group-chip");
    const on1 = await page.locator(".fav-group-chip.on").count();
    await page.locator(".fav-group-chip:not(.on)", { hasText: /via 1 stop$/ }).click();
    const on2 = await page.locator(".fav-group-chip.on").count();
    const note = await page.locator(".fav-group .badge").textContent();
    on1 === 1 && on2 === 2 && /shared by 2/.test(note) ? pass("shared favourites: the flight card adds a starred flight to another group as well") : fail(`shared favourites: card ${on1}→${on2} "${note}"`);
    await ctx.close();
    const m = await open("/settings", { width: 390, height: 844, theme: "dark" });
    await m.page.evaluate((fid) => {
      const f = { id: fid, al: "EZY", op: "EZY", fn: null, cs: "EZY1", o: "EGBB", d: "EHAM", std: null, at: 0 };
      localStorage.setItem("ofp-planner:favourites", JSON.stringify([{ ...f, group: "A" }, { ...f, group: "B" }]));
      localStorage.setItem("ofp-planner:fav-groups", JSON.stringify(["A", "B"]));
    }, id);
    await m.page.reload({ waitUntil: "networkidle" });
    await m.page.waitForSelector(".fl-shared");
    await checkPage("settings shared favourites 390 dark", m.page, m.errors);
    await m.ctx.close();
  });

  /* ---------- clicking a route line focuses its flights in the list beside the map ---------- */
  await section("map line clicks", async () => {
    // points along a line to try, middle first (5% steps)
    const SPOTS = Array.from({ length: 19 }, (_, i) => 0.5 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.05);
    // click a visible point of a route line (the topmost element there must be that line)
    const clickLine = async (page, sel) => {
      const pt = await page.evaluate(([sel, SPOTS]) => {
        const g = document.querySelector(sel);
        if (!g) return null;
        g.closest(".map").scrollIntoView({ block: "center" });
        const hit = g.querySelector(".map-route-hit");
        const L = hit.getTotalLength();
        const m = hit.getScreenCTM();
        for (const t of SPOTS) {
          const p = hit.getPointAtLength(L * t);
          const x = m.a * p.x + m.c * p.y + m.e;
          const y = m.b * p.x + m.d * p.y + m.f;
          if (document.elementFromPoint(x, y)?.closest(".map-route") === g) return { x, y };
        }
        return null;
      }, [sel, SPOTS]);
      if (!pt) return false;
      await page.mouse.move(pt.x, pt.y);
      await page.waitForTimeout(120);
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(250);
      return true;
    };
    // the first of these route keys with a stretch of line not covered by another (fan maps overlap near the hub)
    const freeLine = (page, scope, keys) =>
      page.evaluate(
        ([scope, keys, SPOTS]) =>
          keys.find((k) => {
            const g = document.querySelector(`${scope} .map-route[data-route="${k}"]`);
            if (!g) return false;
            const hit = g.querySelector(".map-route-hit");
            if (!hit.getAttribute("d")) return false; // out of view
            const L = hit.getTotalLength();
            const m = hit.getScreenCTM();
            return SPOTS.some((t) => {
              const p = hit.getPointAtLength(L * t);
              return document.elementFromPoint(m.a * p.x + m.c * p.y + m.e, m.b * p.x + m.d * p.y + m.f)?.closest(".map-route") === g;
            });
          }) ?? null,
        [scope, keys, SPOTS],
      );
    const inView = (page, sel) =>
      page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        let box = el.parentElement;
        while (box && getComputedStyle(box).overflowY === "visible") box = box.parentElement;
        const b = box && box !== document.body && box !== document.documentElement ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
        return r.top >= Math.max(0, b.top) - 1 && r.bottom <= Math.min(innerHeight, b.bottom) + 1;
      }, sel);

    // logbook: two flights on one route (all marked, then each in turn, then all again), one on another (open, then let go)
    const { ctx, page, errors } = await open("/logbook");
    await page.evaluate(() => {
      const many = Array.from({ length: 14 }, (_, i) => ({ id: `f${i}`, date: `2026-09-${String(10 + i).padStart(2, "0")}`, from: "EGKK", to: "LFPG", callsign: `EZY${i}` }));
      localStorage.setItem(
        "ofp-planner:logbook",
        JSON.stringify([
          { id: "a", date: "2026-10-03", from: "EGBB", to: "LEMD", callsign: "EZY22N" },
          { id: "b", date: "2026-10-05", from: "LOWI", to: "EGBB", callsign: "EZY34MH" },
          ...many,
          { id: "c", date: "2026-09-01", from: "EGBB", to: "LEMD", callsign: "EZY23N" },
        ]),
      );
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('.log-map .map-route[data-route="EGBB-LEMD"]', { timeout: 20000 });
    const LINE = '.log-map .map-route[data-route="EGBB-LEMD"]';
    const state = () =>
      page.evaluate(() => ({
        mark: [...document.querySelectorAll(".log-tbl tbody tr.mark")].map((r) => r.dataset.log).join(),
        sel: [...document.querySelectorAll(".log-tbl tbody tr.sel")].map((r) => r.dataset.log).join(),
        on: document.querySelector('.log-map .map-route[data-route="EGBB-LEMD"]')?.classList.contains("on"),
      }));
    const steps = [];
    let lowVisible = false;
    for (let i = 0; i < 4; i++) {
      (await clickLine(page, LINE)) || steps.push("missed");
      steps.push(await state());
      // the third click opens the older flight, below the fold of the list's box: it scrolls into view
      if (i === 2) for (let w = 0; w < 15 && !lowVisible; w++) (lowVisible = await inView(page, '.log-tbl tbody tr[data-log="c"]')) || (await page.waitForTimeout(100));
    }
    const want = [
      { mark: "a,c", sel: "", on: true },
      { mark: "", sel: "a", on: true },
      { mark: "", sel: "c", on: true },
      { mark: "a,c", sel: "", on: true },
    ];
    JSON.stringify(steps) === JSON.stringify(want)
      ? pass("map lines: logbook route with 2 flights marks both, then opens each in turn, then marks both again; its line stays lit")
      : fail(`map lines: logbook steps ${JSON.stringify(steps)}`);
    lowVisible ? pass("map lines: the logbook list scrolls to the flight found (the oldest, below the fold of its box)") : fail("map lines: logbook row c not scrolled into view");
    await clickLine(page, '.log-map .map-route[data-route="LOWI-EGBB"]');
    const one = await state();
    await clickLine(page, '.log-map .map-route[data-route="LOWI-EGBB"]');
    const none = await state();
    one.sel === "b" && one.mark === "" && none.sel === "" && none.mark === ""
      ? pass("map lines: a route with one logbook flight opens it, and a second click lets go")
      : fail(`map lines: one-flight route ${JSON.stringify([one, none])}`);
    await checkPage("logbook map line 1280 light", page, errors);

    // favourites: a group's map marks the flights on the clicked route
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      const f = (id, o, d) => ({ id, al: "EZY", op: "EZY", fn: null, cs: id, o, d, std: null, at: 0, group: "Trip" });
      localStorage.setItem("ofp-planner:favourites", JSON.stringify([f("EZY1", "EGBB", "EHAM"), f("EZY2", "EHAM", "LEMD"), f("EZY3", "EGBB", "EHAM")]));
      localStorage.setItem("ofp-planner:fav-groups", JSON.stringify(["Trip"]));
    });
    await page.reload({ waitUntil: "networkidle" });
    const G = '[data-fav-group="Trip"]';
    await page.locator(`${G} .grp-head`).getByRole("button", { name: "Map" }).click();
    await page.waitForSelector(`${G} .map-route[data-route="EGBB-EHAM"]`, { timeout: 20000 });
    const favMarks = () => page.$$eval(`${G} .fl-row.is-mark`, (rs) => rs.map((r) => r.dataset.fav).join());
    await clickLine(page, `${G} .map-route[data-route="EGBB-EHAM"]`);
    const f1 = await favMarks();
    await clickLine(page, `${G} .map-route[data-route="EGBB-EHAM"]`);
    const f2 = await favMarks();
    await clickLine(page, `${G} .map-route[data-route="EHAM-LEMD"]`);
    const f3 = await favMarks();
    f1 === "EZY1,EZY3" && f2 === "EZY1" && f3 === "EZY2"
      ? pass("map lines: a favourites group's map marks both flights on a route, then the first, then another route's")
      : fail(`map lines: favourites ${JSON.stringify([f1, f2, f3])}`);
    await checkPage("favourites map line 1280 light", page, errors);
    await ctx.close();

    // board: an airport with several flights: all of them, then the first. A fan of lines covers itself near the
    // hub (the line on top is the one hovered and clicked), so look for a line with room to click: a quieter airport
    // first, zoomed in if need be.
    const b = await open("/board");
    let other = null;
    for (const ap of ["LPMA", "EGKK"]) {
      await b.page.goto(`${base}/board?ap=${ap}&h=24`, { waitUntil: "networkidle" });
      await b.page.waitForSelector(".bd-map .map-route", { timeout: 30000 });
      await b.page.locator(".bd-map").scrollIntoViewIfNeeded();
      const counts = await b.page.evaluate(() => {
        const n = new Map();
        for (const r of document.querySelectorAll(".fids-tbl tbody tr[data-other]")) n.set(r.dataset.other, (n.get(r.dataset.other) ?? 0) + 1);
        return [...n].filter(([, c]) => c >= 2).sort((x, y) => y[1] - x[1]);
      });
      for (let zoom = 0; zoom < 3 && !other; zoom++) {
        if (zoom) {
          await b.page.locator(".bd-map .map-zbtn[aria-label='Zoom in']").click();
          await b.page.waitForTimeout(400);
        }
        const free = await freeLine(b.page, ".bd-map", counts.map(([k]) => k));
        other = counts.find(([k]) => k === free) ?? null;
      }
      if (other) break;
    }
    if (!other) fail("map lines: no board line with two or more flights has room to click (LPMA, EGKK)");
    else {
      const [k, n] = other;
      await clickLine(b.page, `.bd-map .map-route[data-route="${k}"]`);
      const all = await b.page.locator(`.fids-tbl tbody tr.is-mark[data-other="${k}"]`).count();
      const lit = await b.page.locator(`.bd-map .map-route[data-route="${k}"].on`).count();
      await clickLine(b.page, `.bd-map .map-route[data-route="${k}"]`);
      const first = await b.page.$$eval(".fids-tbl tbody tr.is-mark", (rs) => rs.map((r) => r.dataset.mv));
      const firstOf = await b.page.$eval(`.fids-tbl tbody tr[data-other="${k}"]`, (r) => r.dataset.mv);
      all === Math.min(n, 40) && lit === 1 && first.length === 1 && first[0] === firstOf
        ? pass(`map lines: board marks all ${all} flights to ${k}, then the first of them`)
        : fail(`map lines: board ${k} all ${all}/${n} lit ${lit} then ${first}`);
      await checkPage("board map line 1280 light", b.page, b.errors);
    }
    await b.ctx.close();

    // journeys: a leg's line marks that leg
    const j = await open("/journeys?from=EGBB&via=EHAM&to=LEMD&t=1&sort=quickest");
    await j.page.waitForFunction(() => document.querySelector(".jr-detail .map-route[data-route='1']") && !document.querySelector(".jr-split.is-stale"), null, { timeout: 60000 });
    await clickLine(j.page, ".jr-detail .map-route[data-route='1']");
    const leg = await j.page.$$eval(".jr-legs-list > li.is-mark", (ls) => ls.map((l) => l.dataset.leg).join());
    await clickLine(j.page, ".jr-detail .map-route[data-route='1']");
    const legOff = await j.page.locator(".jr-legs-list > li.is-mark").count();
    leg === "1" && legOff === 0 ? pass("map lines: a journey leg's line marks that leg, and a second click lets go") : fail(`map lines: journeys leg ${leg} then ${legOff}`);
    await j.ctx.close();

    // finder: a destination's line opens its flights, a route's line narrows to that route
    const fd = await open("/?al=&dep=EGKK&view=places");
    await fd.page.waitForSelector(".places .map-route", { timeout: 30000 });
    await fd.page.locator(".places .map").scrollIntoViewIfNeeded();
    const dest = await freeLine(fd.page, ".places", await fd.page.$$eval(".places .map-route", (gs) => gs.map((g) => g.dataset.route)));
    await clickLine(fd.page, `.places .map-route[data-route="${dest}"]`);
    const du = new URL(fd.page.url()).searchParams;
    du.get("arr") === dest && !du.get("view") ? pass(`map lines: a destination's line opens its flights (EGKK → ${dest})`) : fail(`map lines: destination click gave ${du}`);
    await fd.page.goto(`${base}/?al=&dep=LEMD&arr=C:ES&view=map`, { waitUntil: "networkidle" });
    await fd.page.waitForSelector(".routes-view .map-route", { timeout: 30000 });
    const rk = await fd.page.$eval(".routes-view .map-route", (g) => g.dataset.route);
    await clickLine(fd.page, `.routes-view .map-route[data-route="${rk}"]`);
    const ru = new URL(fd.page.url()).searchParams;
    `${ru.get("dep")}-${ru.get("arr")}` === rk && !ru.get("view") ? pass(`map lines: a route's line on the Map tab opens its flights (${rk})`) : fail(`map lines: route click ${rk} gave ${ru}`);
    await fd.ctx.close();
  });

  /* ---------- range rings: origin, payload, your airports ---------- */
  // 1.21.0: the Landings page: OFP Tower recordings read in the browser, each landing in its runway's frame
  await section("landings", async () => {
    // a recording: header, a loading-screen spot, a Fenix plan, a 3° final to EGLL 27R, touchdown ~450 m in, a bounce, the exit left
    const thr = { lat: 51.47768, lon: -0.43323 }, hdg = 269.7, k = Math.PI / 180, R = 6371000;
    const at = (a, c) => {
      const h = hdg * k, x = a * Math.sin(h) + c * Math.cos(h), y = a * Math.cos(h) - c * Math.sin(h);
      return { lat: +(thr.lat + y / R / k).toFixed(6), lon: +(thr.lon + x / (R * Math.cos(thr.lat * k)) / k).toFixed(6) };
    };
    const L = [JSON.stringify({ v: 2, kind: "ofp-recording", sim: "MSFS2024", started: 1796500000000, title: "A319", atcId: "G-ABCD", profile: "Fenix" })];
    L.push(JSON.stringify({ t: 1796500000500, zulu: 1, lat: 0.0, lon: 90.0003, alt: 0, gs: 0, onGround: true }));
    L.push(JSON.stringify({ type: "plan", source: "fenix-fms", origin: "EDDF", destination: "EGLL", destinationRunway: "27R", flightNumber: "DLH920", t: 1796500001000 }));
    const T0 = 1796502000000, tdT = T0 + 600000;
    let a = 0;
    for (let i = 0; i <= 720; i++) {
      const t = T0 + i * 1000, gs = t < tdT ? 140 : Math.max(10, 140 - ((t - tdT) / 1000) * 3);
      let h = 0, c = 0, g = false, o = {};
      if (t < tdT) {
        a = 450 - ((tdT - t) / 1000) * gs * 0.5144;
        h = a > 0 ? ((450 - a) / 450) * 30 : 50 + (-a * Math.tan(3 * k)) / 0.3048;
      } else {
        a += gs * 0.5144;
        g = true;
        if (t - tdT > 50000 && gs < 40) c = -((t - tdT - 50000) / 1000) * 6;
      }
      if (t === tdT) o = { touchdowns: [{ n: 1, bounce: false, landingRate: -147, tdSim: -150 }], landingRate: -147, tdSim: -150 };
      if (t === tdT + 2000) o = { touchdowns: [{ n: 2, bounce: true, landingRate: -40 }], tdPeakG: { n: 1, peakG: 1.12 } };
      L.push(JSON.stringify({ t, zulu: 60000 + i, ...at(a, c), alt: 78 + h, agl: h + 11, gs, ias: gs, vs: t < tdT ? -700 : 0, hdg, trk: hdg, onGround: g, ...o }));
      if (i % 50 === 0) L.push(JSON.stringify({ type: "mcdu", unit: 1, rows: ["x"] }));
    }
    const lib = await import(join(process.cwd(), "src/lib/landings.ts"));
    const rows = JSON.parse(readFileSync(join(process.cwd(), "public/data/runways.json"), "utf8")).runways;
    const sc = await lib.scanLines("r.jsonl", L);
    const ref = sc.landings[0];
    const d = lib.buildLanding(await lib.windowLines(L, ref.t), ref, rows);
    const egll = rows.filter((r) => r[0] === "EGLL");
    const ok =
      sc.landings.length === 1 && ref.rate === -147 && ref.peakG === 1.12 && ref.bounces === 1 && ref.plan?.destination === "EGLL" && ref.plan?.runway === "27R" &&
      ref.start === null &&
      d.known && d.runway.ident === "27R" && Math.abs(d.stats.touchdownPastThrM - 450) < 5 && Math.abs(d.stats.touchdownOffC) < 2 &&
      d.stats.at1000 && Math.abs(lib.devOf(d.stats.at1000)) < 10 && d.stats.exit && d.stats.exit.c < 0 && d.stats.contactRates.join() === "-147,-40" &&
      // the plan's runway wins over a nearer centreline; a touchdown off any runway gets none
      lib.matchRunway(egll, { lat: 51.4771, lon: -0.46, trk: 270 }, "27L")?.ident !== undefined &&
      lib.matchRunway(egll, { lat: 51.49, lon: -0.46, trk: 270 }) === null &&
      lib.isPlaceholder(0.0002, 90) && !lib.isPlaceholder(51.47, -0.45);
    ok
      ? pass("landings: a recording's landing found (rate, peak g, a bounce, the Fenix plan's EGLL 27R), the loading spot skipped; in 27R's frame 450 m past the threshold on the centreline, the 1,000 ft gate on the path, the exit to the left")
      : fail(`landings: lib ${JSON.stringify({ n: sc.landings.length, ref, rw: d?.runway, st: d && { ...d.stats, at1000: null, at500: null, exit: d.stats.exit?.c } })}`);

    // 1.21.1: no plan: the origin is where it took off (Birmingham), not where the window starts; a touchdown
    // right after a teleport (a sim replay in a recording from before Tower marked them) isn't a landing
    {
      const samples = L.filter((x) => !x.includes('"type"') && !x.includes('"kind"') && !x.includes('"lat":0,'));
      const bhx = [
        JSON.stringify({ t: T0 - 7200000, zulu: 50000, lat: 52.4539, lon: -1.748, alt: 325, gs: 0, onGround: true }),
        JSON.stringify({ t: T0 - 7199000, zulu: 50001, lat: 52.4545, lon: -1.745, alt: 400, gs: 160, onGround: false }),
      ];
      const lastT = T0 + 721000;
      const tele = [
        JSON.stringify({ t: lastT, zulu: 60721, lat: 51.5, lon: -0.2, alt: 1500, gs: 140, onGround: false }),
        JSON.stringify({ t: lastT + 30000, zulu: 60751, lat: 51.47, lon: -0.25, alt: 80, gs: 130, onGround: true, touchdowns: [{ n: 1, landingRate: -90 }] }),
      ];
      const L2 = [L[0], ...bhx, ...samples, ...tele];
      const sc2 = await lib.scanLines("r2.jsonl", L2);
      const g = new lib.ReplayGuard();
      const flags = [{ t: 0, zulu: 0, lat: 51, lon: 0, gs: 0, onGround: true }, { t: 1000, zulu: 1, lat: 51.2, lon: 0, gs: 0, onGround: true }, { t: 2000, zulu: 2, lat: 51.2, lon: 0, gs: 0, onGround: true }, { t: 3000, zulu: 3, lat: 51.0005, lon: 0, gs: 0, onGround: true }].map((x) => g.check(x));
      sc2.landings.length === 1 && sc2.landings[0].plan === null && sc2.landings[0].start && Math.abs(sc2.landings[0].start.lat - 52.4539) < 0.01 && sc2.landings[0].zulu === 60600 &&
      flags.join() === "false,true,true,false"
        ? pass("landings: without a plan the origin is the spot it took off from (Birmingham); a touchdown 30 s after a 3 nm teleport is dropped; a replay ends when the aircraft is back where it was")
        : fail(`landings: replay/origin ${JSON.stringify({ n: sc2.landings.length, l: sc2.landings.map((x) => [x.t, x.start, x.zulu]), flags })}`);
    }

    // 1.21.2: a bounce isn't a take-off: BHX → BRU with the aircraft airborne again for a second after the touchdown (28 Nov)
    {
      const B = [JSON.stringify({ v: 2, kind: "ofp-recording", title: "A319", profile: "Fenix" })];
      let t = 1796000000000, z = 40000;
      const s = (o) => B.push(JSON.stringify({ t, zulu: z, alt: 300, gs: 0, onGround: true, ...o }));
      for (let i = 0; i < 5; i++) s({ lat: 52.456, lon: -1.739 }), (t += 1000), (z += 1);
      for (let i = 0; i <= 40; i++) {
        if (i) (t += 1000), (z += 150);
        s({ lat: 52.457 + ((50.902 - 52.457) * i) / 40, lon: -1.735 + ((4.49 + 1.735) * i) / 40, gs: i ? 400 : 150, onGround: false, alt: 20000 });
      }
      (t += 1000), (z += 1);
      s({ lat: 50.902, lon: 4.49, gs: 140, onGround: true, touchdowns: [{ n: 1, landingRate: -300 }] }), (t += 1000), (z += 1);
      s({ lat: 50.9022, lon: 4.492, gs: 138, onGround: false, alt: 310 }), (t += 4000), (z += 4);
      s({ lat: 50.9025, lon: 4.496, gs: 130, onGround: true, touchdowns: [{ n: 2, landingRate: -409 }] });
      // 1.21.3: the real plan (EGBB → EBBR BAW221), then the Fenix's EBBR → EBBR with no flight number 13 min out
      B.splice(1, 0, JSON.stringify({ type: "plan", source: "fenix-fms", origin: "EGBB", destination: "EBBR", flightNumber: "BAW221", destinationRunway: "25R" }));
      B.splice(30, 0, JSON.stringify({ type: "plan", source: "fenix-fms", origin: "EBBR", destination: "EBBR", flightNumber: null, destinationRunway: "25L" }));
      const sb = await lib.scanLines("b.jsonl", B);
      sb.landings.length === 1 && sb.landings[0].start && Math.abs(sb.landings[0].start.lat - 52.456) < 0.01 && sb.landings[0].bounces === 1 &&
      sb.landings[0].plan?.origin === "EGBB" && sb.landings[0].plan?.flight === "BAW221" && sb.landings[0].plan?.runway === "25L"
        ? pass("landings: a plan from and to the same airport (EBBR → EBBR, no flight) doesn't replace the flight's (EGBB → EBBR BAW221), its runway still counts; a bounce after the touchdown isn't a take-off: the origin stays Birmingham (a lift-off counts after a minute airborne, on the wall or the sim's clock)")
        : fail(`landings: bounce origin ${JSON.stringify(sb.landings.map((x) => [x.start, x.bounces, x.plan]))}`);
    }

    const { ctx, page, errors } = await open("/landings");
    // 1.21.1: off by default: no tab elsewhere, a note here; one click turns it on (Settings → Display → Logbook switches it)
    {
      const note = await page.locator(".ld-off").innerText().catch(() => "");
      await page.goto(page.url().replace("/landings", "/logbook"), { waitUntil: "networkidle" });
      const tabOff = await page.locator('.pagenav-tab[href="/landings"]').count();
      await page.goto(page.url().replace("/logbook", "/landings"), { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "Turn on Landings" }).click();
      await page.waitForSelector(".ld-pick");
      const tabOn = await page.locator('.pagenav-tab[href="/landings"]').count();
      /Turn on Landings|off until you turn it on/.test(note) && tabOff === 0 && tabOn === 1
        ? pass("landings: off by default (no tab in the menu, a note on the page); turned on, it has its tab")
        : fail(`landings: setting ${JSON.stringify({ note, tabOff, tabOn })}`);
    }
    await page.locator("input[type=file]").setInputFiles({ name: "r.jsonl", mimeType: "application/json", buffer: Buffer.from(L.join("\n")) });
    await page.waitForSelector(".ld-row");
    const row = (await page.locator(".ld-row").first().innerText()).replace(/\s+/g, " ");
    await page.locator(".ld-row").first().click();
    await page.waitForSelector(".ld-view");
    const head = (await page.locator(".ld-head").innerText()).replace(/\s+/g, " ");
    const sum = await page.locator(".ld-summary").innerText();
    const gates = (await page.locator(".ld-gates").innerText()).replace(/\s+/g, " ");
    /London/.test(row) && /FRA → LHR · 27R · DLH920/.test(row) && /-147 fpm/.test(row) && /1\.12 g · 1 bounce/.test(row) &&
    /DLH920 into London 27R/.test(head) && /Touchdown was 450 m past the threshold, on the centreline, at -147 fpm/.test(sum) && /turned off to the left/.test(sum) &&
    /1,000 FT GATE/i.test(gates) && /2nd contact -40 fpm/.test(gates) && (await page.locator(".ld-scene canvas, .ld-err").count()) === 1
      ? pass("landings: the page lists it (London, FRA → LHR · 27R · DLH920, -147 fpm, 1.12 g · 1 bounce) and opens it: heading, the summary in words, the gates and the 3D view")
      : fail(`landings: page ${JSON.stringify({ row, head, sum, gates })}`);
    // 1.21.1: fast is a double-tap of W (held) or F; Ctrl is never taken (Ctrl+W closes the tab, Ctrl+D bookmarks)
    {
      const c = page.locator(".ld-scene canvas");
      await c.focus();
      const move = async () => (await page.locator(".ld-hud").innerText()).match(/Move\s+(.+)/)?.[1]?.trim();
      await page.keyboard.press("KeyW");
      await page.keyboard.down("KeyW");
      const held = await move();
      await page.keyboard.up("KeyW");
      const after = await move();
      await page.keyboard.press("KeyF");
      const locked = await move();
      await page.keyboard.press("KeyF");
      const unlocked = await move();
      const taken = await c.evaluate((el) => ["KeyW", "KeyD"].map((code) => { const e = new KeyboardEvent("keydown", { code, ctrlKey: true, cancelable: true, bubbles: true }); el.dispatchEvent(e); return e.defaultPrevented; }));
      const space = await c.evaluate((el) => { const e = new KeyboardEvent("keydown", { code: "Space", cancelable: true, bubbles: true }); el.dispatchEvent(e); return e.defaultPrevented; });
      const hint = await page.locator(".ld-keys").innerText();
      held === "fast ×4" && after === "normal" && locked === "fast ×4" && unlocked === "normal" && taken.join() === "false,false" && space && /double-tap/.test(hint) && /full screen/.test(hint) && (await page.getByRole("button", { name: "Fly full screen" }).count()) === 1
        ? pass("landings: double-tap and hold W is fast (shown in the HUD), released it's normal; F switches fast on and off; Ctrl+W / Ctrl+D are left to the browser; Space doesn't scroll the page")
        : fail(`landings: keys ${JSON.stringify({ held, after, locked, unlocked, taken, space, hint })}`);
    }
    await checkPage("landings 1280 light", page, errors);
    await ctx.close();
  });

  await section("range", async () => {
    const { ctx, page, errors } = await open("/range");
    await page.waitForSelector(".range-ring", { timeout: 20000 });
    const rings = await page.locator(".range-ring").count();
    const mine = await page.locator("#range-mine .range-tbl tbody tr").count();
    rings === 6 && mine === 5 ? pass("range: six base rings and the five seeded airports (LEPA LEMD LSGG ENBR TNCM)") : fail(`range: rings ${rings} airports ${mine}`);
    // terrain is off by default (plain land and sea), and on draws bands across the whole globe
    const bandsOff = await page.locator(".range-map .map-height, .range-map .map-depth").count();
    await page.getByRole("radio", { name: "On", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".range-map .map-height").length >= 8, null, { timeout: 15000 }).catch(() => {});
    const bandsOn = await page.locator(".range-map .map-height").count();
    const contourOn = ((await page.locator(".range-map .map-height .map-contour").first().getAttribute("d")) ?? "").length;
    bandsOff === 0 && bandsOn >= 8 && contourOn > 0
      ? pass(`range: terrain off by default; on draws the site's bands with contour lines (${bandsOn} height layers)`)
      : fail(`range: terrain off ${bandsOff} on ${bandsOn} contour ${contourOn}`);
    // zoom out to the chart's disc (6,000 NM round the origin, not the whole globe): its rim comes into view, centred
    const zout = page.locator(".range-map .map-zbtn[aria-label='Zoom out']");
    for (let i = 0; i < 10 && !(await zout.isDisabled()); i++) await zout.click();
    await page.waitForTimeout(400);
    const rim = await page.evaluate(() => {
      const fig = document.querySelector(".range-map").getBoundingClientRect();
      const hub = document.querySelector(".range-home").getBoundingClientRect();
      return { space: (document.querySelector(".range-map .map-space")?.getAttribute("d") ?? "").split("M").length, dx: hub.x + hub.width / 2 - (fig.x + fig.width / 2) };
    });
    (await zout.isDisabled()) && rim.space > 2 && Math.abs(rim.dx) < 40
      ? pass(`range: zooms out to its 6,000 NM disc, the origin in the middle (${rim.dx.toFixed(0)} px off centre)`)
      : fail(`range: globe zoom ${JSON.stringify(rim)}`);
    await page.locator(".range-map .map-zreset").click();
    await page.getByRole("radio", { name: "Off", exact: true }).click();
    // the model: Fenix A320 CFM at full payload is MTOW-limited to 12.7 t and about 1,840 NM
    await page.getByRole("radio", { name: "Full" }).click();
    const a320 = (await page.locator(".range-fam", { hasText: "Fenix A320" }).locator(".range-row").first().innerText()).replace(/\s+/g, " ");
    /1,840 NM/.test(a320) && /61\.0 \+ 12\.7 t/.test(a320) ? pass(`range: full payload limits the A320 by MTOW (${a320})`) : fail(`range: A320 full ${a320}`);
    // your own ZFW + FOB: each aircraft checks them against its own limits
    await page.getByRole("radio", { name: "Custom" }).click();
    await page.locator("#range-zfw").fill("60");
    await page.locator("#range-fob").fill("15");
    const why319 = await page.locator(".range-fam", { hasText: "Fenix A319" }).locator(".range-row.blocked").count();
    const why320 = await page.locator(".range-fam", { hasText: "Fenix A320" }).locator(".range-why").first().innerText();
    const ok321 = (await page.locator(".range-fam", { hasText: "Fenix A321" }).locator(".range-row").first().innerText()).replace(/\s+/g, " ");
    const customRings = await page.locator(".range-ring").count();
    why319 === 4 && /MTOW/.test(why320) && /60\.0 \+ 15\.0 t/.test(ok321) && customRings === 4
      ? pass(`range: custom 60 t + 15 t greys out the A319 (MZFW) and A320 (MTOW), flies the A321 (${ok321})`)
      : fail(`range: custom 319 ${why319} / 320 ${why320} / 321 ${ok321} / rings ${customRings}`);
    const build = (await page.locator(".range-loads").innerText()).replace(/\s+/g, " ");
    /Full 58\.5 17\.2 75\.5 \d+\.\d The MTOW/.test(build) ? pass("range: the weight panel lists ZFW, FOB, TOW and LW for each payload") : fail(`range: build ${build.slice(0, 160)}`);
    await page.locator(".range-build-pick select").selectOption("fnx-a321-cfm");
    const a321 = (await page.locator(".range-loads").innerText()).replace(/\s+/g, " ");
    /Full 74\.8 18\.6 93\.2 77\.8 Full tanks · payload cut for the MLW/.test(a321)
      ? pass("range: the A321's full payload is cut to 74.8 t so it lands within its 77.8 t MLW")
      : fail(`range: A321 MLW ${a321.slice(0, 200)}`);
    await page.locator("#range-zfw").fill("75");
    await page.locator("#range-fob").fill("18");
    const mlwWhy = await page.locator(".range-fam", { hasText: "Fenix A321" }).locator(".range-row").first().innerText();
    /MLW/.test(mlwWhy) ? pass("range: custom 75 t + 18 t greys out the A321: it would land over its MLW") : fail(`range: custom MLW ${mlwWhy.replace(/\s+/g, " ")}`);
    await page.getByRole("radio", { name: "Full" }).click();
    // origin from the picker
    const origin = page.getByRole("combobox", { name: "Origin" });
    await origin.click();
    await origin.fill("LEMD");
    await page.keyboard.press("Enter");
    const meta = await page.locator("#range-map .sheet-meta").innerText();
    const home = await page.locator(".range-home text").textContent();
    /LEMD/.test(meta) && home === "LEMD" ? pass("range: the origin picker re-centres the map") : fail(`range: origin ${meta} / ${home}`);
    // an airport by position, then hover it for which aircraft reach it
    await page.locator("#range-own-icao").fill("ZZZZ");
    await page.locator("#range-own-lat").fill("28.0");
    await page.locator("#range-own-lon").fill("-15.4");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const added = await page.locator("#range-mine .range-tbl tbody tr", { hasText: "ZZZZ" }).innerText();
    /NM/.test(added) && /6\/6/.test(added) ? pass(`range: an airport added by position is measured and in reach (${added.replace(/\s+/g, " ").slice(0, 40)})`) : fail(`range: added ${added}`);
    await page.locator(".range-map").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.locator('.range-pt[aria-label^="ZZZZ"] .map-hit').hover();
    await page.waitForTimeout(250);
    const tip = await page.locator("#ofp-tip").innerText();
    /from LEMD/.test(tip) && (tip.match(/\bIN\b/g) ?? []).length === 6 ? pass("range: a dot's tooltip lists each aircraft shown as in reach") : fail(`range: tip ${tip.replace(/\s+/g, " ")}`);
    // nothing in the tooltip runs out of its box (long names like "A321 IAE · sharklets · 2 ACT" wrap)
    await page.locator(".range-quick button", { hasText: "All" }).click();
    await page.locator('.range-pt[aria-label^="ZZZZ"] .map-hit').hover();
    await page.waitForTimeout(250);
    const spill = await page.evaluate(() => {
      const tip = document.getElementById("ofp-tip").getBoundingClientRect();
      return [...document.querySelectorAll("#ofp-tip .tip-row > span")].filter((el) => el.getBoundingClientRect().right > tip.right + 0.5 || el.scrollWidth > el.clientWidth + 1).length;
    });
    const rowsAll = await page.locator("#ofp-tip .tip-row").count();
    spill === 0 && rowsAll === 22 ? pass(`range: all ${rowsAll} tooltip rows fit inside the tooltip`) : fail(`range: ${spill} of ${rowsAll} tooltip rows spill out`);
    await page.locator(".range-quick button", { hasText: "Base models" }).click();
    // clicking a dot makes it the origin; everything survives a reload
    await page.locator('.range-pt[aria-label^="ZZZZ"] .map-hit').click();
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".range-ring");
    const after = await page.locator("#range-map .sheet-meta").innerText();
    /ZZZZ · full payload/.test(after) ? pass("range: clicking a dot makes it the origin, kept with the payload after a reload") : fail(`range: after reload ${after}`);
    await shot(page, "range");
    errors.length ? fail(`range: console errors ${JSON.stringify(errors.slice(0, 2))}`) : pass("range: 0 console errors");
    await ctx.close();
  });

  /* ---------- Extra+ airlines listed only when Settings → Display asks for them ---------- */
  await section("extra airlines", async () => {
    const { ctx, page, errors } = await open("/?al=");
    const extras = await page.evaluate(async () => (await fetch("/data/manifest.json").then((r) => r.json())).airlines.filter((a) => a.extra).map((a) => [a.icao, a.name]));
    if (!extras.length) {
      pass("extra airlines: skipped, no Extra+ airlines in this snapshot");
      await ctx.close();
      return;
    }
    const [icao, name] = extras[0];
    const listed = async () => {
      await page.waitForSelector("table.flights tbody tr", { timeout: 30000 });
      await page.locator(".filters .multi-btn").first().click();
      await page.waitForSelector(".multi-pop li");
      const r = await page.evaluate(() => [...document.querySelectorAll(".multi-pop li")].map((l) => [l.querySelector(".multi-label")?.firstChild?.textContent, !!l.querySelector(".multi-tag")]));
      await page.keyboard.press("Escape");
      return r;
    };
    const off = await listed();
    !off.some(([n]) => n === name) ? pass(`extra airlines: hidden from the Finder picker by default (${name})`) : fail(`extra airlines: ${name} listed by default`);
    await page.evaluate(() => localStorage.setItem("ofp-planner:display", JSON.stringify({ airlines: "extra" })));
    await page.reload({ waitUntil: "networkidle" });
    const on = await listed();
    on.some(([n, tag]) => n === name && tag) ? pass(`extra airlines: Common + Extra+ lists ${name} with its tag`) : fail(`extra airlines: ${name} not listed with Extra+ on`);
    // a link naming an Extra+ airline still loads it with the default setting
    await page.evaluate(() => localStorage.removeItem("ofp-planner:display"));
    await page.goto(`${base}/?al=${icao}`, { waitUntil: "networkidle" });
    await page.waitForSelector("table.flights tbody tr", { timeout: 30000 });
    const rows = await page.locator("table.flights tbody tr").count();
    rows > 0 ? pass(`extra airlines: ?al=${icao} still shows its ${rows} flights with Extra+ hidden`) : fail(`extra airlines: ?al=${icao} shows nothing`);
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    await page.waitForSelector("#dp-listed .dp-s .mono");
    await checkPage("settings extra airlines 1280 light", page, errors);
    await ctx.close();
  });

  /* ---------- airports guessed from the climb-out (Pristina has no low coverage) ---------- */
  await section("guessed airports", async () => {
    const { ctx, page, errors } = await open("/?al=EWG&dep=BKPR&arr=EDDF");
    const rows = async () => {
      await page.waitForFunction(() => document.querySelector("table.flights tbody tr, .empty-note, .empty"), null, { timeout: 30000 });
      await page.waitForTimeout(300);
      return page.$$eval("table.flights tbody tr", (trs) => trs.map((tr) => tr.textContent));
    };
    const hidden = (await rows()).filter((t) => /EWG18UG|18UG/.test(t)).length;
    await page.evaluate(() => localStorage.setItem("ofp-planner:display", JSON.stringify({ guessed: true })));
    await page.reload({ waitUntil: "networkidle" });
    const shown = await rows();
    const marks = await page.locator("table.flights tbody tr .guess-mark").count();
    hidden === 0 && shown.length >= 1 && marks >= 1
      ? pass(`guessed airports: EW6612 Pristina → Frankfurt (origin guessed) hidden by default, listed with the mark when on (${shown.length} row, ${marks} mark)`)
      : fail(`guessed airports: hidden ${hidden}, shown ${shown.length}, marks ${marks}`);
    await page.locator("table.flights tbody tr").first().click();
    await page.waitForSelector(".fcard .guess-mark:visible");
    const cardMarks = await page.locator(".fcard .guess-mark:visible").count();
    // the panel scrolls into place first, and any scroll closes tooltips
    await page.waitForTimeout(1200);
    await page.mouse.move(5, 5);
    await page.locator(".fcard .guess-mark:visible").first().hover();
    await page.waitForTimeout(250);
    const tip = await page.locator("#ofp-tip").innerText();
    cardMarks === 1 && /Origin guessed/.test(tip) && /Prishtina|Pristina/.test(tip)
      ? pass("guessed airports: the flight card marks the guessed origin and explains it on hover")
      : fail(`guessed airports: ${cardMarks} card marks, tip "${tip.replace(/\s+/g, " ")}"`);
    await checkPage("finder guessed airport 1280 light", page, errors);
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    await page.waitForSelector(".guess-sample");
    await checkPage("settings guessed airports 1280 light", page, errors);
    await ctx.close();
  });

  /* ---------- 1.7.2: saving that fails, malformed stored data, load errors, coverage on phones ---------- */
  await section("review fixes", async () => {
    const flight = (o) => ({ date: "2026-10-03", from: "EGBB", to: "LEMD", callsign: "EZY22N", ...o });
    const logFile = (flights) => ({ name: "log.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ schema: "ofp-planner/logbook", version: 1, flights })) });
    // storage refused: an import says so and nothing pretends to be saved
    const { ctx, page, errors } = await open("/logbook");
    await page.waitForSelector(".log-form");
    await page.evaluate(() => {
      const real = Storage.prototype.setItem;
      window.__realSet = real;
      Storage.prototype.setItem = function (k, v) {
        if (String(k).startsWith("ofp-planner:logbook")) throw new DOMException("full", "QuotaExceededError");
        return real.call(this, k, v);
      };
    });
    await page.locator(".log-io input[type=file]").setInputFiles(logFile([flight({})]));
    const refused = await page.locator(".log-io [role=status]").innerText();
    const stored = await page.evaluate(() => localStorage.getItem("ofp-planner:logbook"));
    /Couldn’t import/.test(refused) && /Nothing was imported/.test(refused) && stored == null
      ? pass("review: a logbook import the browser refuses to store says so (nothing saved, keep the file)")
      : fail(`review: refused import "${refused}" stored ${stored}`);
    await page.evaluate(() => (Storage.prototype.setItem = window.__realSet));
    // impossible dates and out-of-range numbers are skipped with a reason
    await page.locator(".log-io input[type=file]").setInputFiles(logFile([flight({}), flight({ date: "2026-99-99", callsign: "EZY1" }), flight({ blockMin: -50, callsign: "EZY2" }), flight({ pax: -7, callsign: "EZY3" })]));
    const strict = await page.locator(".log-io [role=status]").innerText();
    /1 new/.test(strict) && /Skipped 3/.test(strict) && /real YYYY-MM-DD/.test(strict) && /blockMin must be 0–1440/.test(strict)
      ? pass("review: import skips an impossible date and negative block time / pax, naming why")
      : fail(`review: strict import "${strict}"`);
    // malformed stored values: a list that isn't a list reads as empty, bad entries are dropped, the page still works
    await page.evaluate(() => localStorage.setItem("ofp-planner:logbook", "{}"));
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".log-form");
    await page.evaluate(() => localStorage.setItem("ofp-planner:logbook", JSON.stringify([{ id: "a" }, 7, { id: "b", date: "2026-10-04", from: "EGBB", to: "LOWI" }])));
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".log-tbl tbody tr");
    const kept = await page.locator(".log-tbl tbody tr:not(.log-detail):not(.log-month)").count();
    kept === 1 && !errors.length ? pass("review: a malformed stored logbook doesn't break the page (bad entries dropped, 1 kept)") : fail(`review: malformed logbook rows ${kept} errors ${JSON.stringify(errors)}`);
    await checkPage("logbook after malformed data 1280 light", page, errors);
    // a backup with values the app can't read is refused before anything is replaced
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    const before = await page.evaluate(() => localStorage.getItem("ofp-planner:logbook"));
    for (const [k, v, why] of [
      ["ofp-planner:logbook", "{}", /logbook should be a list/],
      ["ofp-planner:airframes", "null", /airframes is empty/],
      ["ofp-planner:favourites", JSON.stringify([{ id: "x" }]), /favourites has a malformed entry \(#1\)/],
    ]) {
      const bad = { schema: "ofp-planner/backup", version: 1, createdAt: "2026-11-09T00:00:00Z", entries: { [k]: v } };
      await page.locator(".backup input[type=file]").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(bad)) });
      // the same element shows each refusal in turn: wait for this one's text
      await page.locator(".backup .form-err", { hasText: why }).waitFor({ timeout: 5000 }).catch(() => undefined);
      const t = await page.locator(".backup .form-err").innerText();
      const after = await page.evaluate(() => localStorage.getItem("ofp-planner:logbook"));
      why.test(t) && /Nothing was restored/.test(t) && after === before ? pass(`review: backup with a bad ${k.slice(12)} is refused, nothing replaced`) : fail(`review: bad backup ${k} "${t}"`);
    }
    await ctx.close();
    // Journeys: each failed file shows an error with Retry, and Retry recovers with the form kept
    for (const [label, url, rx] of [
      ["manifest", "/journeys?from=EGBB&to=LOWI", /\/data\/manifest\.json/],
      ["route index", "/journeys?from=EGBB&to=LOWI", /\/data\/routes\.json/],
      ["airline file", "/journeys?from=EGBB&to=LOWI&t=1", /\/data\/airlines\/EZY\.json/],
    ]) {
      const j = await open("/settings");
      await j.page.route(rx, (r) => r.fulfill({ status: 503, body: "down" }));
      await j.page.goto(base + url, { waitUntil: "networkidle" });
      const err = j.page.getByText(/Couldn’t load the schedule snapshot/);
      await err.waitFor({ timeout: 15000 }).catch(() => undefined);
      const shown = await err.isVisible();
      await j.page.unroute(rx);
      await j.page.getByRole("button", { name: "Retry" }).click().catch(() => undefined);
      await j.page.waitForLoadState("networkidle");
      await j.page.getByText(/Route network|Timed connections/).first().waitFor({ timeout: 30000 }).catch(() => undefined);
      const back = await j.page.getByText(/Route network|Timed connections/).first().isVisible().catch(() => false);
      const kept = new URL(j.page.url()).searchParams.get("from") === "EGBB";
      shown && back && kept ? pass(`review: Journeys shows a failed ${label} with Retry, and recovers with the plan kept`) : fail(`review: Journeys ${label} error ${shown} recovered ${back} kept ${kept}`);
      await j.ctx.close();
    }
    // the Finder names the days the schedules cover, on a phone too
    const man = JSON.parse(readFileSync(join(OUT, "data", "manifest.json"), "utf8"));
    const ph = await open("/?al=EZY", { width: 390, height: 844 });
    await ph.page.waitForSelector(".st-cover");
    const cover = (await ph.page.locator(".st-cover").innerText()).replace(/\s+/g, " ");
    const times = await ph.page.locator(".st-cover > time").evaluateAll((t) => t.map((x) => x.getAttribute("dateTime")));
    times[0] === man.coverage.from && times[1] === man.coverage.to && (await ph.page.locator(".st-cover > time").first().isVisible()) && !/built/.test(cover)
      ? pass(`review: phone Finder shows the schedule coverage, not the build date ("${cover.trim()}")`)
      : fail(`review: phone coverage "${cover}" ${times}`);
    await checkPage("finder coverage 390 light", ph.page, ph.errors);
    await ph.ctx.close();
  });

  /* ---------- 1.7.3: findings from the review of the live site ---------- */
  await section("live review", async () => {
    // gate screen: one step line from the first marker to the last, the done part over it up to the clock
    const b = await open("/board?ap=EGKK");
    await b.page.locator(".fids-tbl tbody tr").first().waitFor({ timeout: 30000 });
    const head = (await b.page.locator(".fids-head").innerText()).replace(/\s+/g, " ");
    /LGW · EGKK/.test(head) && /\d\d:\d\d ?UTC(\+\d+)?/.test(head) ? pass(`live: the board names the airport's codes and its clock's zone ("${head}")`) : fail(`live: board header "${head}"`);
    await b.page.locator(".fids-tbl tbody tr").first().click();
    await b.page.waitForURL(/tab=gate/);
    const gu = new URL(b.page.url());
    await b.ctx.close();
    const gateQ = `f=${encodeURIComponent(gu.searchParams.get("f"))}&d=${gu.searchParams.get("d")}`;
    const LINE = () => {
      const ol = document.querySelector(".gs-steps");
      const r = ol.getBoundingClientRect();
      const px = (pseudo) => {
        const cs = getComputedStyle(ol, pseudo);
        return { l: r.left + parseFloat(cs.left), w: parseFloat(cs.width), y: r.top + parseFloat(cs.top) + parseFloat(cs.height) / 2 };
      };
      const marks = [...ol.querySelectorAll("i")].map((i) => {
        const m = i.getBoundingClientRect();
        return { x: m.left + m.width / 2, y: m.top + m.height / 2, z: Number(getComputedStyle(i).zIndex) };
      });
      return { track: px("::before"), done: px("::after"), marks, now: [...ol.children].findIndex((li) => li.classList.contains("is-now")), lastDone: [...ol.children].findLastIndex((li) => li.classList.contains("is-done")) };
    };
    for (const [w, h, extra] of [
      [1920, 1080, "&screen=1"],
      [390, 844, ""],
    ]) {
      const g = await open(`/board?tab=gate&${gateQ}&in=90${extra}`, { width: w, height: h });
      const bad = [];
      for (const [name, q] of [
        ["before the gate opens", "in=90"],
        ["boarding", "in=35"],
        ["between boarding and final call", "in=31"],
        ["final call", "in=20"],
        ["ready", "in=4"],
        ["pushback", "in=0"],
        ["pinned boarding", "in=90&pin=boarding"],
        ["cancelled", "in=30&cx=1"],
      ]) {
        await g.page.goto(`${base}/board?tab=gate&${gateQ}&${q}${extra}`, { waitUntil: "networkidle" });
        await g.page.locator(".gs-steps").waitFor();
        await g.page.waitForTimeout(1200); // the done part eases over 1 s
        const l = await g.page.evaluate(LINE);
        const first = l.marks[0].x;
        const end = l.marks.at(-1).x;
        const doneEnd = l.done.l + l.done.w;
        const ok =
          Math.abs(l.track.l - first) < 1 &&
          Math.abs(l.track.l + l.track.w - end) < 1 &&
          l.marks.every((m) => Math.abs(m.y - l.track.y) < 1 && m.z > 0) &&
          Math.abs(l.done.l - l.track.l) < 0.5 &&
          (l.now >= 0 ? doneEnd >= l.marks[l.now].x - 0.5 && doneEnd <= l.marks[l.now + 1]?.x + 0.5 : l.lastDone < 0 ? l.done.w < 0.5 : Math.abs(doneEnd - end) < 1);
        if (!ok) bad.push(`${name}: ${JSON.stringify({ track: l.track, done: l.done, first, end, now: l.now })}`);
      }
      !bad.length ? pass(`live: gate screen ${w}px, one step line from gate open to take-off, the done part ends between the right markers (8 states)`) : fail(`live: gate line ${w}px ${bad.join(" | ")}`);
      // every time on the screen says its zone
      const zones = (await g.page.locator(".gs-times small, .gs-clock small").allInnerTexts()).join(" | ");
      (zones.match(/UTC/g) ?? []).length >= 2 ? pass(`live: gate screen ${w}px labels its times' zones ("${zones.replace(/\s+/g, " ")}")`) : fail(`live: gate zones "${zones}"`);
      await g.ctx.close();
    }

    // failures say they're failures: Board, Brief, weather
    const fid = gu.searchParams.get("f");
    const down = (r) => r.fulfill({ status: 503, body: "down" });
    {
      const o = await open("/settings");
      const rx = /\/data\/routes\.json/;
      await o.page.route(rx, down);
      await o.page.goto(`${base}/board?ap=EGKK`, { waitUntil: "networkidle" });
      await o.page.getByText(/Couldn’t load the schedule snapshot/).waitFor({ timeout: 15000 }).catch(() => undefined);
      const st = await o.page.locator(".statusline").innerText();
      const panel = await o.page.locator(".board-body").innerText();
      await o.page.unroute(rx);
      await o.page.getByRole("button", { name: "Retry" }).first().click();
      await o.page.waitForLoadState("networkidle");
      await o.page.locator(".fids-tbl tbody tr").first().waitFor({ timeout: 30000 }).catch(() => undefined);
      const rows = await o.page.locator(".fids-tbl tbody tr").count();
      /Couldn’t load/.test(st) && !/\b0 flights/.test(st) && /isn’t empty/.test(panel) && rows > 0
        ? pass(`live: Board with a failed route index says so with Retry (no "0 flights"), Retry brings ${rows} rows`)
        : fail(`live: Board routes failure "${st}" | "${panel.slice(0, 160)}" rows ${rows}`);
      await o.ctx.close();
    }
    {
      const o = await open("/settings");
      const rx = /\/data\/manifest\.json/;
      await o.page.route(rx, down);
      await o.page.goto(`${base}/brief?f=${encodeURIComponent(fid)}`, { waitUntil: "networkidle" });
      await o.page.locator(".brief-kicker").waitFor({ timeout: 15000 });
      const kicker = await o.page.locator(".brief-kicker").innerText();
      const st = await o.page.locator(".statusline").innerText();
      await o.page.unroute(rx);
      await o.page.getByRole("button", { name: "Retry" }).first().click();
      await o.page.locator(".fcard").first().waitFor({ timeout: 20000 }).catch(() => undefined);
      const back = await o.page.locator(".fcard").count();
      await o.page.goto(`${base}/brief?f=EZY:EZYNOPE1:EGKK-LEMD:1`, { waitUntil: "networkidle" });
      await o.page.locator(".brief-kicker").waitFor({ timeout: 15000 });
      const miss = await o.page.locator(".brief-kicker").innerText();
      /couldn’t load the flight/i.test(kicker) && !/isn’t in the current snapshot/i.test(kicker) && /Couldn’t load/.test(st) && back > 0 && /isn’t in the current snapshot/i.test(miss)
        ? pass("live: Brief tells a failed download (Retry, in place) from a flight that isn't in the snapshot")
        : fail(`live: Brief failure kicker "${kicker}" status "${st}" back ${back} miss "${miss}"`);
      await o.ctx.close();
    }
    {
      const o = await open("/settings");
      await o.page.route(/open-meteo\.com|vatsim\.net/, down);
      await o.page.goto(`${base}/brief?f=${encodeURIComponent(fid)}`, { waitUntil: "networkidle" });
      await o.page.locator(".wx-err-inline").nth(1).waitFor({ timeout: 20000 }).catch(() => undefined);
      await o.page.waitForFunction(() => !/fetching/.test(document.querySelector(".wx-age")?.textContent ?? "fetching"), null, { timeout: 15000 }).catch(() => undefined);
      const adv = await o.page.locator(".wb-advice").innerText();
      const age = await o.page.locator(".wx-age").innerText();
      !/No significant weather/.test(adv) && /unknown/.test(adv) && /unavailable/.test(age)
        ? pass(`live: weather that didn't load is unknown, not "no significant weather" ("${adv}", "${age.trim()}")`)
        : fail(`live: weather failure advice "${adv}" age "${age}"`);
      await o.ctx.close();
    }

    // forms: a broken %-escape in the airframe id is an inline error on that field, not an exception
    {
      const o = await open("/settings");
      await o.page.getByLabel("Name", { exact: true }).fill("REVIEW");
      await o.page.getByLabel("ICAO type").fill("A320");
      await o.page.getByLabel("SimBrief airframe id or Plan link").fill("%");
      await o.page.getByRole("button", { name: "Add airframe" }).click();
      await o.page.waitForTimeout(200);
      const msg = await o.page.locator(".af-form .form-err").innerText().catch(() => "");
      const focus = await o.page.evaluate(() => [document.activeElement?.getAttribute("name"), document.activeElement?.getAttribute("aria-invalid")]);
      await o.page.getByLabel("SimBrief airframe id or Plan link").fill("https://dispatch.simbrief.com/options/custom?type=654321_1700000000001");
      await o.page.getByRole("button", { name: "Add airframe" }).click();
      const saved = await o.page.evaluate(() => localStorage.getItem("ofp-planner:airframes") ?? "");
      /isn’t a SimBrief airframe id/.test(msg) && focus[0] === "sb" && focus[1] === "true" && saved.includes("654321_1700000000001") && !o.errors.length
        ? pass("live: an airframe id with a broken %-escape is an inline error on that field (focused); a good one then saves")
        : fail(`live: airframe % "${msg}" focus ${focus} saved ${saved.includes("654321")} errors ${JSON.stringify(o.errors)}`);
      await o.ctx.close();
    }
    // logbook: a cancelled flight stays in the list but adds no flying, distance or airports
    {
      const o = await open("/logbook");
      await o.page.waitForSelector(".log-form");
      // an empty submit points at the first missing field, once
      await o.page.getByRole("button", { name: "Add to logbook" }).click();
      await o.page.waitForTimeout(150);
      const focus = await o.page.evaluate(() => [document.activeElement?.getAttribute("name"), document.activeElement?.getAttribute("aria-invalid")]);
      const errs = await o.page.locator(".log-form .form-err").allInnerTexts();
      const hint = await o.page.locator(".log-preview").innerText();
      focus[0] === "from" && focus[1] === "true" && errs.length === 1 && /left from/.test(errs[0]) && !/left from/.test(hint)
        ? pass(`live: an empty logbook form focuses and marks From, with one error ("${errs[0]}")`)
        : fail(`live: logbook submit focus ${focus} errors ${JSON.stringify(errs)} hint "${hint}"`);
      const file = { schema: "ofp-planner/logbook", version: 1, flights: [{ date: "2026-10-03", from: "EGKK", to: "LEMD", callsign: "EZY8001", status: "cancelled" }] };
      await o.page.locator(".log-io input[type=file]").setInputFiles({ name: "log.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
      await o.page.waitForSelector(".log-totals");
      const tot = Object.fromEntries(await o.page.locator(".log-totals > div").evaluateAll((ds) => ds.map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent])));
      const rows = await o.page.locator(".log-tbl tbody tr:not(.log-detail):not(.log-month)").count();
      tot.Flights === "0 + 1 cancelled" && tot.Distance === "0 NM" && tot.Airports === "0" && rows === 1
        ? pass(`live: a cancelled-only logbook flew nothing (${tot.Flights}, ${tot.Distance}, ${tot.Airports} airports) and keeps its row`)
        : fail(`live: cancelled totals ${JSON.stringify(tot)} rows ${rows}`);
      await o.ctx.close();
    }
    // picker: text left without picking says so under the field
    {
      const o = await open("/?al=EZY");
      await o.page.getByLabel("From", { exact: true }).fill("zzqx");
      await o.page.keyboard.press("Tab");
      await o.page.waitForTimeout(400);
      const note = await o.page.locator(".combo-note").first().innerText().catch(() => "");
      const dep = new URL(o.page.url()).searchParams.get("dep");
      /“zzqx” matches no airport or country: nothing selected/.test(note) && !dep
        ? pass(`live: an unmatched airport left by Tab is named under the field ("${note}")`)
        : fail(`live: picker note "${note}" dep ${dep}`);
      await o.ctx.close();
    }

    // keyboard: the flight panel takes the focus when it opens and gives it back; on a phone the list behind it is out of reach
    for (const [w, h] of [
      [1280, 900],
      [390, 844],
    ]) {
      const o = await open("/?al=EZY&dep=EGKK", { width: w, height: h });
      const row = o.page.locator("table.flights tbody .row-btn").first();
      await row.waitFor({ timeout: 20000 });
      await row.focus();
      await o.page.keyboard.press("Enter");
      await o.page.waitForSelector(".drawer");
      await o.page.waitForTimeout(150);
      const inPanel = await o.page.evaluate(() => !!document.querySelector(".drawer")?.contains(document.activeElement));
      const tabs = [];
      for (let i = 0; i < 12; i++) {
        await o.page.keyboard.press("Tab");
        tabs.push(await o.page.evaluate(() => (document.querySelector(".drawer")?.contains(document.activeElement) ? "panel" : document.activeElement?.closest(".topbar") ? "topbar" : document.activeElement?.closest(".finder") ? "list" : "other")));
      }
      const geo = await o.page.evaluate(() => ({ top: document.querySelector(".drawer").getBoundingClientRect().top, bar: document.querySelector(".topbar").getBoundingClientRect().bottom }));
      await o.page.keyboard.press("Escape");
      await o.page.waitForTimeout(150);
      const back = await o.page.evaluate(() => document.activeElement?.classList.contains("row-btn"));
      const listReached = tabs.includes("list");
      inPanel && back && (w > 640 || !listReached) && geo.top >= geo.bar - 0.5
        ? pass(`live: ${w}px flight panel takes the focus on Enter and gives it back on Escape${w <= 640 ? ", the list behind it is out of reach" : ""}, its top under the top bar (${Math.round(geo.top)} ≥ ${Math.round(geo.bar)})`)
        : fail(`live: ${w}px panel focus in ${inPanel} back ${back} tabs ${tabs.join(",")} top ${JSON.stringify(geo)}`);
      await o.ctx.close();
    }
    // Journeys: the card and the detail it opens show the same timing (sorted by duty, and by date)
    for (const sort of ["quickest", "next"]) {
      const o = await open(`/journeys?from=EGBB&via=EHAM&to=LEMD&t=1&sort=${sort}`);
      await o.page.locator(".jr-card").first().waitFor({ timeout: 60000 });
      await o.page.locator(".jr-detail").waitFor({ timeout: 30000 });
      const card = await o.page.locator('.jr-card[aria-pressed="true"]').innerText();
      const detail = await o.page.locator(".jr-detail").innerText();
      const dc = card.match(/duty (\d+h \d+m)/)?.[1];
      const dd = detail.match(/duty (\d+h \d+m)/)?.[1];
      const day = card.match(/next (\w{3} \d+ \w{3})/)?.[1];
      dc && dc === dd && day && detail.includes(day)
        ? pass(`live: Journeys sorted by ${sort === "next" ? "date" : "duty"}: the card and its detail show the same timing (${day}, duty ${dc})`)
        : fail(`live: Journeys ${sort} card duty ${dc} day ${day} vs detail duty ${dd}`);
      await o.ctx.close();
    }
    // phones: the Board's button rows keep their words whole; status lines say the short thing in full
    {
      const o = await open("/board?ap=EGKK", { width: 390, height: 844 });
      await o.page.locator(".bd-form .seg-btn").first().waitFor();
      const clipped = await o.page.locator(".bd-form .seg-btn").evaluateAll((bs) => bs.filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getClientRects().length > 1 || b.offsetHeight > 40).map((b) => b.textContent));
      const cut = [];
      for (const path of ["/board?ap=EGKK", "/settings", "/range", "/logbook", "/journeys?from=EGBB&to=LOWI&t=1"]) {
        await o.page.goto(base + path, { waitUntil: "networkidle" });
        await o.page.waitForTimeout(path.includes("t=1") ? 4000 : 800);
        const c = await o.page.evaluate(() => {
          const s = document.querySelector(".statusline-inner > *");
          return s && s.scrollWidth > s.clientWidth + 1 ? s.textContent : null;
        });
        if (c) cut.push(`${path}: ${c}`);
      }
      const jr = await o.page.locator(".statusline").innerText();
      !clipped.length && !cut.length && /\d+ \w+ – \d+ \w+/.test(jr)
        ? pass(`live: 390px Board buttons whole; Board, Settings, Range, Logbook and timed Journeys status lines fit (Journeys: "${jr.trim()}")`)
        : fail(`live: 390px clipped ${JSON.stringify(clipped)} cut ${JSON.stringify(cut)} journeys "${jr}"`);
      await o.ctx.close();
    }
    // a reversed list cut at 240 says it's the 240 kept, the other way round
    {
      const o = await open("/journeys?from=EGKK&legs=u3&sort=distance&dir=desc");
      await o.page.locator(".jr-card").first().waitFor({ timeout: 60000 });
      const count = await o.page.locator(".jr-count").innerText();
      /240\+ journeys/.test(count) && /the 240 shortest found, longest first/.test(count)
        ? pass(`live: a reversed Journeys list cut at 240 says what it is ("${count.trim()}")`)
        : fail(`live: reversed capped list "${count}"`);
      await o.ctx.close();
    }
    // a small file that unzips past 20 MB is refused while it's read, before anything is replaced
    {
      const o = await open("/settings");
      const before = await o.page.evaluate(() => localStorage.getItem("ofp-planner:airframes"));
      const bomb = gzipSync(Buffer.from(`{"schema":"ofp-planner/backup","version":1,"entries":{"x":"${" ".repeat(25 * 1024 * 1024)}"}}`));
      await o.page.locator(".backup input[type=file]").setInputFiles({ name: "big.json.gz", mimeType: "application/gzip", buffer: bomb });
      await o.page.locator(".backup .form-err").waitFor({ timeout: 15000 }).catch(() => undefined);
      const t = await o.page.locator(".backup .form-err").innerText().catch(() => "");
      const after = await o.page.evaluate(() => localStorage.getItem("ofp-planner:airframes"));
      /more than 20 MB/.test(t) && after === before
        ? pass(`live: a ${Math.round(bomb.length / 1024)} KB backup that unzips past 20 MB is refused while reading, nothing replaced`)
        : fail(`live: zip bomb "${t}"`);
      await o.ctx.close();
    }
    // radio groups: one tab stop each, the arrow keys move the choice (Board, Journeys)
    {
      const o = await open("/board?ap=EGKK");
      const dep = o.page.getByRole("radio", { name: "Departures", exact: true });
      await dep.focus();
      await o.page.keyboard.press("ArrowRight");
      await o.page.waitForTimeout(150);
      const board = await o.page.evaluate(() => [document.activeElement?.textContent, new URL(location.href).searchParams.get("side")]);
      await o.page.goto(`${base}/journeys?from=EGBB&to=LOWI`, { waitUntil: "networkidle" });
      const fewest = o.page.getByRole("radio", { name: "Fewest", exact: true });
      await fewest.focus();
      await o.page.keyboard.press("ArrowRight");
      await o.page.waitForTimeout(150);
      const jr = await o.page.evaluate(() => [document.activeElement?.textContent, document.activeElement?.getAttribute("aria-checked")]);
      const stops = await o.page.locator('[role="radiogroup"]').evaluateAll((gs) => gs.map((g) => g.querySelectorAll('[role="radio"]:not([tabindex="-1"])').length));
      board[0] === "Arrivals" && board[1] === "arr" && jr[0] === "Exactly" && jr[1] === "true" && stops.every((n) => n === 1)
        ? pass(`live: radio groups take the arrow keys (Board Departures → Arrivals, Journeys Fewest → Exactly), one tab stop each (${stops.length} groups)`)
        : fail(`live: radio keys board ${board} journeys ${jr} stops ${stops}`);
      await o.ctx.close();
    }
    // structure on every page: one h1 and one main, nothing focusable under aria-hidden, no image with buttons in it,
    // and a box that scrolls can take the focus; and at 320 px nothing runs off the page
    const A11Y = () => {
      const FOC = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']), summary";
      const live = (e) => !e.closest("[inert]") && e.getClientRects().length > 0 && !e.closest("details:not([open]) > :not(summary)");
      const hidden = [...document.querySelectorAll("[aria-hidden='true']")].flatMap((h) => [...h.querySelectorAll(FOC)].filter(live).map((e) => e.tagName));
      const img = [...document.querySelectorAll("[role='img']")].filter((i) => [...i.querySelectorAll(FOC)].some(live)).length;
      const scroll = [...document.querySelectorAll("body *")].filter((e) => {
        const cs = getComputedStyle(e);
        if (!/(auto|scroll)/.test(cs.overflowX + cs.overflowY) || !live(e)) return false;
        if (e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1) return false;
        return !(e.matches(FOC) || e.querySelector(FOC));
      }).map((e) => String(e.className).slice(0, 30));
      return { h1: document.querySelectorAll("h1").length, main: document.querySelectorAll("main").length, hidden, img, scroll };
    };
    const PAGES = ["/", "/?al=EZY&dep=EGKK&view=places", "/journeys?from=EGBB&to=LOWI", "/board?ap=EGKK", "/brief", "/logbook", "/range", "/settings"];
    for (const [w, theme] of [
      [1280, "light"],
      [390, "light"],
      [320, "dark"],
    ]) {
      const o = await open("/settings", { width: w, height: 844, theme });
      const bad = [];
      for (const path of PAGES) {
        await o.page.goto(base + path, { waitUntil: "networkidle" });
        await o.page.waitForTimeout(500);
        const r = await o.page.evaluate(A11Y);
        const sw = await o.page.evaluate(() => document.documentElement.scrollWidth);
        if (r.h1 !== 1 || r.main !== 1 || r.hidden.length || r.img || r.scroll.length || sw > w) bad.push(`${path} ${JSON.stringify({ ...r, sw })}`);
      }
      !bad.length
        ? pass(`live: ${w}px ${theme}, ${PAGES.length} pages: one h1 and main each, no focusable under aria-hidden or in an image, scroll boxes reachable, no sideways scroll`)
        : fail(`live: structure ${w}px ${bad.join(" | ")}`);
      await o.ctx.close();
    }
  });

  /* ---------- phones: the action before the detail (UI review) ---------- */
  await section("phone order", async () => {
    const o = await open("/?al=EZY&dep=EGKK", { width: 390, height: 844 });
    await o.page.locator("table.flights tbody tr").first().waitFor({ timeout: 20000 });
    const f = await o.page.evaluate(() => ({
      roll: document.querySelector(".btn-roll").getBoundingClientRect().bottom,
      row: document.querySelector("table.flights tbody tr").getBoundingClientRect().top,
      typeShown: !!document.querySelector(".filters-grid > .multi:nth-child(5)")?.getClientRects().length,
    }));
    await o.page.getByRole("button", { name: /More filters/ }).click();
    const opened = await o.page.locator(".filters-grid > .multi:nth-child(5)").isVisible();
    f.roll < 844 && f.row < 844 && !f.typeShown && opened
      ? pass(`phone: Finder folds the advanced filters, Random and the first result on the first screen (${Math.round(f.roll)}, ${Math.round(f.row)} px); More filters opens them`)
      : fail(`phone: Finder first screen ${JSON.stringify(f)} opened ${opened}`);
    await o.page.goto(`${base}/?al=EZY&dep=EGKK&type=A320`, { waitUntil: "networkidle" });
    await o.page.locator("table.flights tbody tr").first().waitFor({ timeout: 20000 }).catch(() => undefined);
    const linked = await o.page.locator(".filters-grid > .multi:nth-child(5)").isVisible();
    const badge = await o.page.locator(".more-filters").innerText();
    linked && /1 on/i.test(badge) ? pass(`phone: a link with an advanced filter shows it, counted ("${badge.replace(/\s+/g, " ")}")`) : fail(`phone: linked filter visible ${linked} "${badge}"`);
    // the flight panel: SimBrief right after the route, on the first screen
    await o.page.goto(`${base}/?al=EZY&dep=EGKK`, { waitUntil: "networkidle" });
    await o.page.locator("table.flights tbody .row-btn").first().click();
    await o.page.waitForSelector(".drawer .bp-stub");
    const sb = await o.page.evaluate(() => {
      const a = document.querySelector(".drawer a.btn-primary").getBoundingClientRect().bottom;
      const map = document.querySelector(".drawer .map")?.getBoundingClientRect().top ?? Infinity;
      return { a, map };
    });
    const fid = new URL(o.page.url()).searchParams.get("f");
    sb.a < 844 && sb.a < sb.map ? pass(`phone: the flight panel has Open in SimBrief on its first screen, above the map (${Math.round(sb.a)} px)`) : fail(`phone: panel dispatch ${JSON.stringify(sb)}`);
    await o.ctx.close();
    // Journeys stacked: the choices first, a pick scrolls to the journey, and there's a way back
    const j = await open("/journeys?from=EGBB&to=LOWI", { width: 390, height: 844 });
    await j.page.locator(".jr-card").nth(1).waitFor({ timeout: 60000 });
    const order = await j.page.evaluate(() => document.querySelector(".jr-list").getBoundingClientRect().top < document.querySelector(".jr-detail").getBoundingClientRect().top);
    await j.page.locator(".jr-card").nth(1).click();
    await j.page.waitForTimeout(900);
    const at = await j.page.evaluate(() => ({ top: document.querySelector(".jr-detail").getBoundingClientRect().top, focus: document.activeElement?.classList.contains("jr-detail") }));
    await j.page.getByRole("button", { name: /Back to the list/ }).click();
    await j.page.waitForTimeout(300);
    const back = await j.page.evaluate(() => document.activeElement?.getAttribute("aria-pressed") === "true");
    order && at.top < 300 && at.focus && back
      ? pass("phone: Journeys lists the choices before the picked journey; a pick scrolls to it, Back to the list returns to the card")
      : fail(`phone: Journeys order ${order} pick ${JSON.stringify(at)} back ${back}`);
    await j.ctx.close();
    // Brief: the flight, its date, the weather, then onward legs
    const b = await open(`/brief?f=${encodeURIComponent(fid)}`, { width: 390, height: 844 });
    await b.page.locator("#flight").waitFor({ timeout: 20000 });
    const ids = await b.page.locator("main > section.sheet").evaluateAll((ss) => ss.map((x) => x.id));
    const inCard = await b.page.locator("#flight .nextleg").count();
    ids.join(",") === "flight,when,weather,next" && !inCard ? pass(`phone: Brief reads flight, date, weather, then next leg (${ids.join(" → ")})`) : fail(`phone: Brief order ${ids} next leg in card ${inCard}`);
    await b.ctx.close();
    // Settings: an index straight to each section (Theme & backup opens and shows it)
    const st = await open("/settings", { width: 390, height: 844 });
    await st.page.locator("#device .sheet-head").click(); // fold it first
    await st.page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    await st.page.getByRole("link", { name: "Theme & backup" }).click();
    await st.page.waitForTimeout(500);
    const dev = await st.page.evaluate(() => ({ top: document.querySelector("#device").getBoundingClientRect().top, open: !document.querySelector("#device-body").hidden, toggles: document.querySelectorAll(".sheet-toggle").length }));
    dev.top < 400 && dev.open && dev.toggles >= 5 ? pass(`phone: Settings index jumps to Theme & backup and opens it (${Math.round(dev.top)} px); every section shows −/+`) : fail(`phone: settings index ${JSON.stringify(dev)}`);
    await checkPage("settings index 390 light", st.page, st.errors);
    await st.ctx.close();
  });

  /* ---------- night screenshots ---------- */
  if (SHOTS) {
    const { ctx, page } = await open("/?al=EZY&dep=EGKK", { theme: "dark" });
    await page.waitForSelector("table.flights tbody tr");
    await page.locator("table.flights tbody tr").nth(2).click();
    await page.waitForTimeout(1600);
    await shot(page, "finder-night");
    await page.getByRole("tab", { name: /Destinations/ }).click();
    await page.waitForTimeout(800);
    await shot(page, "destinations-night");
    await ctx.close();
    const m = await open("/?al=EZY&dep=EGKK", { width: 390, height: 844 });
    await m.page.waitForSelector("table.flights tbody tr");
    await m.page.locator("table.flights tbody tr").first().click();
    await m.page.waitForTimeout(1600);
    await shot(m.page, "finder-phone-day");
    await m.ctx.close();
  }

  await browser.close();
  server.close();
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed${SHOTS ? ` · screenshots in ${SHOT_DIR}` : ""}`);
  process.exit(failed ? 1 : 0);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
