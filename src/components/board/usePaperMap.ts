"use client";

/** Transavia's map as a picture: sheets of paper laid on each other, each with its shadow (lib/stream/paper.ts). */
import { useEffect, useState } from "react";
import { coastOf, paperBox, SEA, SHEETS, type PaperBox } from "@/lib/stream/paper";
import type { LatLon, Projection } from "@/lib/stream/parts";

/** Pixels of the picture to one of the map: sharp when the stream is wider than 1920. */
const S = 1.5;

function draw(land: string, m: Projection, box: PaperBox): HTMLCanvasElement {
  const z = S / box.k,
    W = Math.round(box.w * z),
    H = Math.round(box.h * z);
  const canvas = () => Object.assign(document.createElement("canvas"), { width: W, height: H });
  const out = canvas(),
    g = out.getContext("2d")!;
  const shape = new Path2D(land),
    coast = new Path2D(coastOf(land, m));
  g.fillStyle = SEA;
  g.fillRect(0, 0, W, H);
  const one = canvas(),
    s = one.getContext("2d")!;
  for (const [d, ink] of SHEETS) {
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalCompositeOperation = "source-over";
    s.clearRect(0, 0, W, H);
    s.setTransform(z, 0, 0, z, -box.x * z, -box.y * z);
    s.lineJoin = s.lineCap = "round";
    s.fillStyle = s.strokeStyle = ink;
    s.fill(shape, "evenodd");
    s.lineWidth = 2 * Math.abs(d) * box.k;
    if (d < 0) s.globalCompositeOperation = "destination-out";
    if (d) s.stroke(coast);
    // the wide soft shadow, then the thin one close under the edge
    for (const [alpha, blur, x, y] of [[d > 0 ? 0.24 : 0.5, 18, 5, 9], [0.28, 3, 1, 2]]) {
      g.shadowColor = `rgba(0,42,25,${alpha})`;
      g.shadowBlur = blur * S;
      g.shadowOffsetX = x * S;
      g.shadowOffsetY = y * S;
      g.drawImage(one, 0, 0);
    }
  }
  return out;
}

export function usePaperMap(on: boolean, way: LatLon[], m: Projection, land: string): (PaperBox & { url: string }) | null {
  const [v, setV] = useState<{ key: string; pic: PaperBox & { url: string } } | null>(null);
  const key = on && land ? JSON.stringify([paperBox(way, m), m]) : "";
  useEffect(() => {
    if (!key) return;
    let live = true,
      url = "";
    const [box, m] = JSON.parse(key) as [PaperBox, Projection];
    void (async () => {
      const blob = await new Promise<Blob | null>((r) => draw(land, m, box).toBlob(r));
      if (!blob || !live) return;
      url = URL.createObjectURL(blob);
      // drawn before it is shown, so the map doesn't blink
      const im = new Image();
      im.src = url;
      await im.decode().catch(() => {});
      if (live) setV({ key, pic: { url, ...box } });
      else URL.revokeObjectURL(url);
    })();
    return () => {
      live = false;
      if (url) setTimeout(() => URL.revokeObjectURL(url), 20_000);
    };
  }, [key, land]);
  // another route's picture would lie wrong on this one's outline
  return v && v.key === key ? v.pic : null;
}
