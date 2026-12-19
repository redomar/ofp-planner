/**
 * 1.22.11: two HUD options.
 * - Split-flap (the owner's sketch 4, off by default): the top bar's facts as split-flap tiles,
 *   FLIGHT / TO / NEXT / AT / T/D / LAND / RWY, one 18×26 tile per character in JetBrains Mono; a
 *   tile flips only when its own character changes.
 * - The inset map (sketch 9): the route and where the aircraft is, 220×150, top left under the
 *   bar by default (never the bottom left: the webcam is there), or top right, or bottom right.
 * Real data only: a group or a map without its data isn't drawn.
 */
"use client";

/* ---------- split-flap ---------- */
export type FlapGroup = { k: string; v: string };

/** One tile; keyed by its character, so a change mounts a new tile and that one flips in. */
function Tile({ ch }: { ch: string }) {
  return <span className="flap-tile">{ch}</span>;
}

export function FlapStrip({ groups }: { groups: FlapGroup[] }) {
  if (!groups.length) return null;
  return (
    <div className="flap" role="group" aria-label={groups.map((g) => `${g.k} ${g.v}`).join(", ")}>
      {groups.map((g) => (
        <div className="flap-group" key={g.k} aria-hidden="true">
          <span className="flap-label">{g.k}</span>
          <div className="flap-tiles">
            {[...g.v].map((ch, i) => (
              <Tile key={`${i}:${ch}`} ch={ch} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------- the inset map ---------- */
export type MapPos = "tl" | "tr" | "br";
const W = 220, H = 150, PAD = 14;

export function InsetMap({ route, at, pos }: { route: { lat: number; lon: number }[]; at: { lat: number; lon: number } | null; pos: MapPos }) {
  if (route.length < 2) return null;
  const pts = at ? [...route, at] : route;
  const midLat = (Math.min(...pts.map((x) => x.lat)) + Math.max(...pts.map((x) => x.lat))) / 2;
  const k = Math.cos((midLat * Math.PI) / 180);
  const xs = pts.map((x) => x.lon * k), ys = pts.map((x) => -x.lat);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const sc = Math.min((W - 2 * PAD) / Math.max(1e-6, x1 - x0), (H - 2 * PAD) / Math.max(1e-6, y1 - y0));
  const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
  const px = (p: { lat: number; lon: number }) => [ox + (p.lon * k - x0) * sc, oy + (-p.lat - y0) * sc] as const;
  const line = route.map((p) => px(p).map((v) => v.toFixed(1)).join(",")).join(" ");
  const me = at ? px(at) : null;
  return (
    <div className={`hud-map is-${pos}`} role="img" aria-label="Inset map of the route with the aircraft's position">
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <polyline points={line} fill="none" stroke="#f2f3f5" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {me && <circle cx={me[0]} cy={me[1]} r="5" fill="#8b9198" stroke="#f2f3f5" strokeWidth="2" />}
      </svg>
    </div>
  );
}
