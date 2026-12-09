/**
 * 1.21.0: one landing in 3D (three.js), after the BAW393 Heathrow page: the runway from its
 * threshold, the nominal 3° path (50 ft over the threshold), the track coloured above / on / below
 * it, the touchdown band and the aircraft. 1 scene unit = 100 m; x along the runway from the
 * threshold, z right of the centreline, y up (height exaggerated ×1–8).
 *
 * Controls (the owner's): WASD / arrows walk along the ground the way you face, left-drag looks
 * around in place, right-drag orbits the aircraft (or the ground at the screen's centre when the
 * aircraft is off screen) with the up/down damped, Space rises, Shift sinks, the wheel zooms. Fast:
 * double-tap W and hold it (as in Minecraft), or F to switch it on and off. Ctrl is never used:
 * Ctrl+W and Ctrl+D are the browser's (close the tab, bookmark), and no Ctrl/Meta/Alt combination
 * is taken. The view buttons are jump points.
 */
import * as THREE from "three";
import { FT2M, TCH_FT, pathFt, type LandingData, type TrackPoint } from "@/lib/landings";

const U = 100;
export type ViewName = "approach" | "side" | "top" | "flare" | "chase";

const COL = {
  above: new THREE.Color(0xff8a5c),
  on: new THREE.Color(0x3fd0a4),
  below: new THREE.Color(0x6ea8ff),
  grey: new THREE.Color(0x8fa1b3),
  taxi: new THREE.Color(0xc9d4de),
};
/** On the final: before the threshold, within 12 nm and 400 m of the centreline, airborne. */
export const onFinal = (p: TrackPoint) => !p.g && p.a < 0 && p.a > -22000 && Math.abs(p.c) < 400;
export const devFt = (p: TrackPoint) => p.h - pathFt(p.a);

export class LandingScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.02, 4000);
  private gsGroup = new THREE.Group();
  private trackGroup = new THREE.Group();
  private ac = new THREE.Group();
  private drop: THREE.Line;
  private labels: THREE.Sprite[] = [];
  private ex = 4;
  private idx = 0;
  private yaw = 0;
  private pitch = 0;
  private keys = new Set<string>();
  private drag: { btn: number; x: number; y: number } | null = null;
  private chase = false;
  /** Fast: held after a double-tap of W, or switched on with F. */
  private sprint = false;
  private fastLock = false;
  private lastW = 0;
  /** Full screen with the keyboard locked (Chrome / Edge): only then is Ctrl the fast key. */
  private locked = false;
  private ctrlFast = false;
  private playing = false;
  private speed = 25;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private ro: ResizeObserver;
  private off: (() => void)[] = [];

  constructor(
    private canvas: HTMLCanvasElement,
    private d: LandingData,
    private cb: { onIndex: (i: number) => void; onPlaying: (on: boolean) => void; onView: (v: ViewName | null) => void; onFast?: (on: boolean) => void; onFullscreen?: (s: { on: boolean; locked: boolean }) => void },
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    const T = d.track;
    const minA = Math.min(...T.map((p) => p.a)) / U, maxA = Math.max(d.runway.lenM, ...T.map((p) => p.a)) / U;
    const maxC = Math.max(20, ...T.map((p) => Math.abs(p.c) / U));
    const span = Math.max(maxA - minA, maxC * 2);
    this.scene.background = new THREE.Color(0x05090f);
    this.scene.fog = new THREE.Fog(0x05090f, span * 0.6, span * 1.6);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const midA = (minA + maxA) / 2;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.6, Math.max(span, maxC * 2.4)), new THREE.MeshBasicMaterial({ color: 0x0a1119 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(midA, -0.01, 0);
    this.scene.add(ground);
    const gridN = Math.ceil(span * 1.4 / 10) * 10;
    const grid = new THREE.GridHelper(gridN, gridN / 10, 0x1a2a3a, 0x121d29); // 1 km squares
    grid.position.set(midA, 0, 0);
    this.scene.add(grid);
    this.runway();
    this.scene.add(this.gsGroup, this.trackGroup);
    // the aircraft: a cone along its track, a halo, a line down to the ground
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.6, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    body.rotation.z = -Math.PI / 2;
    this.ac.add(body, new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffad33, transparent: true, opacity: 0.25 })));
    this.drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xffad33 }));
    this.scene.add(this.ac, this.drop);
    this.build();
    this.addLabels();
    this.bind();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement ?? canvas);
    this.resize();
    this.setView("approach");
    this.setIndex(Math.max(0, d.td - 60));
    this.raf = requestAnimationFrame((t) => {
      this.last = t;
      this.loop(t);
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.off.forEach((f) => f());
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => {
        (x as THREE.SpriteMaterial).map?.dispose();
        x.dispose();
      });
    });
    this.renderer.dispose();
  }

  /* ---------- the picture ---------- */

  private Y = (hft: number) => (Math.max(0, hft) * FT2M * this.ex) / U;
  private P = (p: TrackPoint) => new THREE.Vector3(p.a / U, this.Y(p.h), p.c / U);

  private runway() {
    const { lenM, widthM } = this.d.runway;
    const L = lenM / U, W = widthM / U;
    const add = (w: number, h: number, x: number, z: number, y: number, color: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color }));
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, y, z);
      this.scene.add(m);
    };
    add(L, W, L / 2, 0, 0.002, 0x2a2f36);
    for (let x = 0.6; x < L - 0.6; x += 0.6) add(0.3, 0.009, x, 0, 0.004, 0xdfe6ee); // centreline
    for (let i = 0; i < 8; i++) add(0.3, W * 0.04, 0.2, (i - 3.5) * W * 0.11, 0.004, 0xdfe6ee); // piano keys
    for (const z of [-0.1, 0.1]) add(0.6, 0.06, 4, z * W * 2, 0.004, 0xdfe6ee); // aiming point ~400 m
    const tdX = this.d.stats.touchdownPastThrM / U;
    add(0.15, W * 1.6, tdX, 0, 0.006, 0x2f7dff);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.5, W * 2.2), new THREE.MeshBasicMaterial({ color: 0x2f7dff, transparent: true, opacity: 0.25, depthWrite: false }));
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(tdX, 0.005, 0);
    this.scene.add(glow);
    // edge, threshold, end and approach lights as points
    const pts: number[] = [], cols: number[] = [];
    const cW = new THREE.Color(0xfff3d6), cAm = new THREE.Color(0xffb347), cG = new THREE.Color(0x46ff9a), cR = new THREE.Color(0xff4d4d);
    for (let x = 0; x <= L; x += 0.6) for (const z of [-W / 2, W / 2]) pts.push(x, 0.01, z), cols.push(...(x > L - 6 ? cAm : cW).toArray());
    for (let z = -W / 2; z <= W / 2 + 1e-6; z += 0.05) pts.push(0, 0.01, z, L, 0.01, z), cols.push(...cG.toArray(), ...cR.toArray());
    for (let x = -9; x < 0; x += 0.3) {
      pts.push(x, 0.01, 0), cols.push(...cW.toArray());
      if (Math.abs((x * 10) % 30) < 1) for (let z = -0.15; z <= 0.15; z += 0.05) pts.push(x, 0.01, z), cols.push(...cW.toArray());
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    this.scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true })));
    const ecl = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-230, 0.003, 0), new THREE.Vector3(0, 0.003, 0)]), new THREE.LineDashedMaterial({ color: 0x3b5266, dashSize: 1.2, gapSize: 1.2 }));
    ecl.computeLineDistances();
    this.scene.add(ecl);
  }

  private trackColor(p: TrackPoint) {
    if (p.g) return COL.taxi;
    if (!onFinal(p)) return COL.grey;
    const dv = devFt(p);
    if (Math.abs(dv) <= 75) return COL.on;
    const k = Math.min(1, (Math.abs(dv) - 75) / 300);
    return COL.on.clone().lerp(dv > 0 ? COL.above : COL.below, 0.35 + 0.65 * k);
  }

  private build() {
    for (const g of [this.gsGroup, this.trackGroup])
      while (g.children.length) {
        const o = g.children.pop() as THREE.Mesh;
        o.geometry?.dispose();
      }
    const far = -22000;
    const g0 = new THREE.Vector3(0, this.Y(TCH_FT), 0), g1 = new THREE.Vector3(far / U, this.Y(pathFt(far)), 0);
    this.gsGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([g0, g1]), new THREE.LineBasicMaterial({ color: 0xffad33 })));
    const cur = new THREE.BufferGeometry();
    cur.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, g0.x, g0.y, 0, far / U, 0, 0, far / U, 0, 0, g0.x, g0.y, 0, g1.x, g1.y, 0], 3));
    this.gsGroup.add(new THREE.Mesh(cur, new THREE.MeshBasicMaterial({ color: 0xffad33, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false })));
    const pos: number[] = [], col: number[] = [];
    for (const p of this.d.track) {
      const v = this.P(p);
      pos.push(v.x, v.y, v.z);
      col.push(...this.trackColor(p).toArray());
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    tg.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    this.trackGroup.add(new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true })));
    // a slightly raised copy reads as a thicker ribbon
    const tg2 = tg.clone();
    const a2 = tg2.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < a2.count; i++) a2.setY(i, a2.getY(i) + 0.015);
    this.trackGroup.add(new THREE.Line(tg2, new THREE.LineBasicMaterial({ vertexColors: true })));
    const dl: number[] = [];
    this.d.track.forEach((p, i) => {
      if (!p.g && i % 6 === 0) {
        const v = this.P(p);
        dl.push(v.x, v.y, v.z, v.x, 0, v.z);
      }
    });
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.Float32BufferAttribute(dl, 3));
    this.trackGroup.add(new THREE.LineSegments(dg, new THREE.LineBasicMaterial({ color: 0x5f7890, transparent: true, opacity: 0.35 })));
    for (const g of [this.d.stats.at1000, this.d.stats.at500]) {
      if (!g) continue;
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.025, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      r.position.copy(this.P(g));
      r.rotation.y = Math.PI / 2;
      this.trackGroup.add(r);
    }
  }

  private label(text: string, color: string, at: () => THREE.Vector3, h = 0.035, maxDist = Infinity) {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    const fs = 44, font = `600 ${fs}px system-ui, sans-serif`;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 24;
    c.width = w;
    c.height = fs + 20;
    ctx.font = font;
    ctx.fillStyle = "rgba(5,10,16,0.75)";
    ctx.fillRect(0, 0, w, c.height);
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    ctx.fillText(text, 12, c.height / 2 + 2);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
    s.userData = { aspect: w / c.height, at, h, maxDist };
    s.renderOrder = 10;
    this.scene.add(s);
    this.labels.push(s);
  }

  private addLabels() {
    const { runway: rw, stats: st, track: T } = this.d;
    const name = rw.ident ? `Runway ${rw.ident}` : "Runway (not in the table)";
    this.label(name, "#ffd28a", () => new THREE.Vector3(Math.min(14, rw.lenM / U / 2), 0, 2.2), 0.035, 400);
    this.label("Threshold", "#ffd28a", () => new THREE.Vector3(0, 0, -2.4), 0.03, 30);
    this.label(`Touchdown ${Math.round(st.touchdownPastThrM)} m`, "#6ea8ff", () => new THREE.Vector3(st.touchdownPastThrM / U, 0.3, 1.2), 0.03, 60);
    if (st.exit) this.label("Exit", "#e6edf3", () => this.P(st.exit!).add(new THREE.Vector3(0, 0.2, -2.4)), 0.03, 30);
    if (st.at1000) this.label("1,000 ft", "#ffffff", () => this.P(st.at1000!).add(new THREE.Vector3(0, 0.9, 0)));
    if (st.at500) this.label("500 ft", "#ffffff", () => this.P(st.at500!).add(new THREE.Vector3(0, 0.9, 0)));
    this.label("3° path", "#ffad33", () => new THREE.Vector3(-150, this.Y(pathFt(-15000)) + 1.2, 0));
    this.label(`${Math.round(T[0].h).toLocaleString("en-GB")} ft`, "#8fa1b3", () => this.P(T[0]).add(new THREE.Vector3(0, 1.5, 0)));
  }

  /* ---------- state ---------- */

  setExaggeration(x: number) {
    this.ex = x;
    this.build();
    this.place();
  }

  setIndex(i: number) {
    this.idx = Math.max(0, Math.min(this.d.track.length - 1, i));
    this.place();
  }

  setSpeed(x: number) {
    this.speed = x;
  }

  setPlaying(on: boolean) {
    if (on && this.idx >= this.d.track.length - 1) this.setIndex(0);
    this.playing = on;
    this.last = performance.now();
    this.acc = 0;
    this.cb.onPlaying(on);
  }

  private place() {
    const T = this.d.track, p = T[this.idx], v = this.P(p);
    this.ac.position.copy(v);
    const dir = this.P(T[Math.min(T.length - 1, this.idx + 1)]).sub(this.P(T[Math.max(0, this.idx - 1)]));
    if (dir.lengthSq() > 1e-6) this.ac.rotation.set(0, Math.atan2(-dir.z, dir.x), 0);
    const dp = this.drop.geometry.attributes.position as THREE.BufferAttribute;
    dp.setXYZ(0, v.x, v.y, v.z);
    dp.setXYZ(1, v.x, 0, v.z);
    dp.needsUpdate = true;
    this.cb.onIndex(this.idx);
  }

  /* ---------- full screen ---------- */

  /** Full screen on the view's box, then the keyboard locked where the browser can (Chrome / Edge). */
  async fullscreen(box: HTMLElement) {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
      return;
    }
    const nav = navigator as Navigator & { keyboard?: { lock?: () => Promise<void>; unlock?: () => void } };
    const done = () => {
      if (document.fullscreenElement === box) return;
      document.removeEventListener("fullscreenchange", done);
      nav.keyboard?.unlock?.();
      this.locked = false;
      this.ctrlFast = false;
      this.cb.onFast?.(this.sprint || this.fastLock);
      this.cb.onFullscreen?.({ on: false, locked: false });
    };
    await box.requestFullscreen();
    document.addEventListener("fullscreenchange", done);
    this.off.push(() => document.removeEventListener("fullscreenchange", done));
    if (nav.keyboard?.lock) {
      try {
        await nav.keyboard.lock();
        this.locked = true;
      } catch {
        this.locked = false;
      }
    }
    this.canvas.focus();
    this.cb.onFullscreen?.({ on: true, locked: this.locked });
  }

  /* ---------- the camera ---------- */

  private aim(pos: THREE.Vector3, target: THREE.Vector3) {
    this.camera.position.copy(pos);
    const d = target.clone().sub(pos).normalize();
    this.yaw = Math.atan2(d.z, d.x);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
    this.look();
  }

  private look() {
    const cp = Math.cos(this.pitch);
    const dir = new THREE.Vector3(cp * Math.cos(this.yaw), Math.sin(this.pitch), cp * Math.sin(this.yaw));
    this.camera.lookAt(this.camera.position.clone().add(dir));
  }

  setView(name: ViewName) {
    this.chase = name === "chase";
    this.cb.onView(name);
    if (this.chase) return;
    const V: Record<Exclude<ViewName, "chase">, [number[], number[]]> = {
      approach: [[-75, 22, 26], [-10, 0, 0]],
      side: [[-60, 10, 120], [-60, 4, 0]],
      top: [[-90, 230, 0.1], [-90, 0, 0]],
      flare: [[-4, 1.2, 3.2], [9, 0.2, 0]],
    };
    const [p, t] = V[name as Exclude<ViewName, "chase">];
    this.aim(new THREE.Vector3(...p), new THREE.Vector3(...t));
  }

  /** What right-drag orbits: the aircraft when it's on screen, else the ground at the screen's centre. */
  private pivot(): THREE.Vector3 {
    const a = this.ac.position.clone(), n = a.clone().project(this.camera);
    if (Math.abs(n.x) < 1 && Math.abs(n.y) < 1 && n.z < 1) return a;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    if (dir.y < -0.02) return this.camera.position.clone().addScaledVector(dir, -this.camera.position.y / dir.y);
    return this.camera.position.clone().addScaledVector(dir, 20);
  }

  private manual() {
    if (this.chase) {
      this.chase = false;
      this.cb.onView(null);
    }
  }

  private bind() {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, ev: K, f: (e: HTMLElementEventMap[K]) => void, opt?: AddEventListenerOptions) => {
      el.addEventListener(ev, f as EventListener, opt);
      this.off.push(() => el.removeEventListener(ev, f as EventListener, opt));
    };
    on(c, "contextmenu", (e) => e.preventDefault());
    on(c, "pointerdown", (e) => {
      c.focus();
      this.drag = { btn: e.button, x: e.clientX, y: e.clientY };
      c.setPointerCapture(e.pointerId);
      this.manual();
    });
    on(c, "pointerup", (e) => {
      this.drag = null;
      c.releasePointerCapture(e.pointerId);
    });
    on(c, "pointermove", (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      if (this.drag.btn === 2) {
        // orbit: across freely, up and down damped
        const pv = this.pivot(), off = this.camera.position.clone().sub(pv);
        const r = off.length();
        let az = Math.atan2(off.z, off.x), el = Math.asin(Math.max(-1, Math.min(1, off.y / r)));
        az += dx * 0.005;
        el = Math.max(0.01, Math.min(1.5, el + dy * 0.005 * 0.35));
        const pos = pv.clone().add(new THREE.Vector3(r * Math.cos(el) * Math.cos(az), r * Math.sin(el), r * Math.cos(el) * Math.sin(az)));
        this.aim(pos, pv);
      } else {
        // look around in place
        this.yaw += dx * 0.004;
        this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - dy * 0.004));
        this.look();
      }
    });
    on(
      c,
      "wheel",
      (e) => {
        e.preventDefault();
        this.manual();
        const dir = new THREE.Vector3();
        this.camera.getWorldDirection(dir);
        const dist = this.camera.position.distanceTo(this.pivot());
        const step = Math.max(0.2, dist * 0.12) * (e.deltaY < 0 ? 1 : -1);
        this.camera.position.addScaledVector(dir, step);
        this.camera.position.y = Math.max(0.02, this.camera.position.y);
      },
      { passive: false },
    );
    const KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "ShiftLeft", "ShiftRight", "KeyF"];
    const fast = () => this.cb.onFast?.(this.sprint || this.fastLock || this.ctrlFast);
    const ctrl = (on: boolean) => {
      if (this.ctrlFast !== on) {
        this.ctrlFast = on;
        fast();
      }
    };
    on(c, "keydown", (e) => {
      // full screen with the keyboard locked: Ctrl is the fast key, and Ctrl+W/D/S are the page's
      if (this.locked && (e.code === "ControlLeft" || e.code === "ControlRight")) {
        e.preventDefault();
        ctrl(true);
        return;
      }
      if (this.locked && e.ctrlKey) e.preventDefault();
      // otherwise the browser's own shortcuts (Ctrl/Cmd+W closes the tab, +D bookmarks) are never taken
      else if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!KEYS.includes(e.code)) return;
      e.preventDefault();
      if (e.code === "KeyF") {
        if (!e.repeat) {
          this.fastLock = !this.fastLock;
          fast();
        }
        return;
      }
      if (e.code === "KeyW" && !e.repeat) {
        const now = performance.now();
        if (now - this.lastW < 300) {
          this.sprint = true;
          fast();
        }
        this.lastW = now;
      }
      this.keys.add(e.code);
      this.manual();
    });
    on(c, "keyup", (e) => {
      if (e.code === "ControlLeft" || e.code === "ControlRight") ctrl(false);
      this.keys.delete(e.code);
      if (e.code === "KeyW" && this.sprint) {
        this.sprint = false;
        fast();
      }
    });
    on(c, "blur", () => {
      this.keys.clear();
      ctrl(false);
      if (this.sprint) {
        this.sprint = false;
        fast();
      }
    });
  }

  private move(dt: number) {
    const k = this.keys;
    if (!k.size) return;
    const fwd = new THREE.Vector3(Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const right = new THREE.Vector3(-Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const v = new THREE.Vector3();
    if (k.has("KeyW") || k.has("ArrowUp")) v.add(fwd);
    if (k.has("KeyS") || k.has("ArrowDown")) v.sub(fwd);
    if (k.has("KeyD") || k.has("ArrowRight")) v.add(right);
    if (k.has("KeyA") || k.has("ArrowLeft")) v.sub(right);
    if (k.has("Space")) v.y += 1;
    if (k.has("ShiftLeft") || k.has("ShiftRight")) v.y -= 1;
    if (!v.lengthSq()) return;
    // faster high up, slow near the runway; Ctrl ×4
    const base = Math.max(0.6, Math.min(80, this.camera.position.y * 1.2));
    const fast = this.sprint || this.fastLock || this.ctrlFast ? 4 : 1;
    this.camera.position.addScaledVector(v.normalize(), base * fast * dt);
    this.camera.position.y = Math.max(0.02, this.camera.position.y);
  }

  private resize() {
    const r = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
  }

  private loop(now: number) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.playing) {
      this.acc += dt * this.speed;
      const step = Math.floor(this.acc);
      if (step) {
        this.acc -= step;
        this.setIndex(this.idx + step);
      }
      if (this.idx >= this.d.track.length - 1) this.setPlaying(false);
    }
    this.move(dt);
    if (this.chase) {
      const T = this.d.track, p = this.P(T[this.idx]), n = this.P(T[Math.min(T.length - 1, this.idx + 4)]);
      const dir = n.clone().sub(p);
      dir.y = 0;
      if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
      dir.normalize();
      this.aim(p.clone().addScaledVector(dir, -3.2).add(new THREE.Vector3(0, 0.9, 0)), p.clone().addScaledVector(dir, 6));
    }
    for (const s of this.labels) {
      const u = s.userData as { aspect: number; at: () => THREE.Vector3; h: number; maxDist: number };
      s.position.copy(u.at());
      const dd = this.camera.position.distanceTo(s.position);
      s.visible = dd <= u.maxDist;
      const h = dd * u.h;
      s.scale.set(h * u.aspect, h, 1);
    }
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }
}
