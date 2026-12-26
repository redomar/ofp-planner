"use client";

/** The lit tiles on Wizz Air's map (lib/stream/lights.ts) as a picture: each tile's own shape, as opaque as it is bright. */
import { useEffect, useState } from "react";
import { lightGrid, shownBox, stencil, tileLights, type Box, type LightGrid } from "@/lib/stream/lights";
import type { LatLon, Projection } from "@/lib/stream/parts";

/** Pixels to a unit of the outline. */
const S = 2;
export interface CityLights extends Box {
  url: string;
}

let grid: Promise<LightGrid | null> | null = null;
const load = () =>
  (grid ??= (async () => {
    const im = new Image();
    im.src = "/stream/lights.webp";
    await im.decode();
    const c = document.createElement("canvas");
    c.width = im.naturalWidth;
    c.height = im.naturalHeight;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(im, 0, 0);
    return lightGrid(c.width, c.height, g.getImageData(0, 0, c.width, c.height).data);
  })().catch(() => (grid = null)));

/** One tile's seen part, white, with soft edges: laid side by side they leave no seam. */
function tileShape() {
  const c = document.createElement("canvas"),
    s = stencil(S);
  c.width = s.w;
  c.height = s.h;
  const g = c.getContext("2d")!,
    px = g.createImageData(s.w, s.h);
  s.d.forEach((a, i) => px.data.set([255, 255, 255, Math.round(a * 255)], i * 4));
  g.putImageData(px, 0, 0);
  return { c, x: s.x, y: s.y };
}

export function useCityLights(on: boolean, way: LatLon[], m: Projection, utc: number | null): CityLights | null {
  const [v, setV] = useState<{ key: string; pic: CityLights | null } | null>(null);
  const key = on && utc ? JSON.stringify([way, m, utc]) : "";
  useEffect(() => {
    if (!key) return;
    let live = true,
      url = "";
    const [way, m, utc] = JSON.parse(key) as [LatLon[], Projection, number];
    void (async () => {
      const g = await load();
      if (!g || !live) return;
      const box = shownBox(way, m),
        lit = tileLights(g, m, box, utc);
      if (!lit) return setV({ key, pic: null });
      const c = document.createElement("canvas"),
        t = tileShape(),
        k = Math.min(S, 3000 / Math.max(box.w, box.h));
      c.width = Math.ceil(box.w * k);
      c.height = Math.ceil(box.h * k);
      const to = c.getContext("2d")!;
      to.globalCompositeOperation = "lighter";
      to.scale(k, k);
      to.translate(-box.x, -box.y);
      lit.each((x, y, share) => {
        to.globalAlpha = share;
        to.drawImage(t.c, x + t.x, y + t.y, t.c.width / S, t.c.height / S);
      });
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r));
      if (!blob || !live) return;
      url = URL.createObjectURL(blob);
      // drawn before it is shown, so the lights don't blink when the next picture comes
      const im = new Image();
      im.src = url;
      await im.decode().catch(() => {});
      if (live) setV({ key, pic: { url, ...box } });
      else URL.revokeObjectURL(url);
    })();
    return () => {
      live = false;
      // the picture stays on the screen until the next one is ready
      if (url) setTimeout(() => URL.revokeObjectURL(url), 20_000);
    };
  }, [key]);
  return on ? (v?.pic ?? null) : null;
}
