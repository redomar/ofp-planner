/**
 * "Pair a tablet" on the gate screen: asks OFP Tower for a code and shows it with the address to open
 * on the tablet (tower/tablet_server.py, port 47801). Only this page gets the code; it is never on a
 * stream page. Shown only when OFP Tower's hello says the tablet port is on.
 */
import { useEffect, useState } from "react";
import { askTower, useTabletPort } from "@/lib/feed/relay";

interface Code {
  code: string;
  until: number;
  urls: string[];
}

/** Which way in an address is, by its range (OFP Tower lists only these). */
const wayIn = (url: string) => (/^http:\/\/100\./.test(url) ? "With Tailscale" : "On your home Wi-Fi");

/** Stays on the page while OFP Tower reconnects, so a code being typed isn't lost. */
export function PairTablet({ relayOpen }: { relayOpen: boolean }) {
  const port = useTabletPort();
  const [code, setCode] = useState<Code | null>(null);
  const [now, setNow] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!code) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [code]);
  const left = code ? Math.max(0, Math.ceil((code.until - now) / 1000)) : 0;

  const pair = async () => {
    setBusy(true);
    const m = await askTower("tabletPair", "tabletCode");
    setBusy(false);
    const ok = m && typeof m.code === "string" && /^\d{6}$/.test(m.code);
    setNote(ok ? "" : "OFP Tower didn't answer. Try again.");
    const t = Date.now();
    setNow(t);
    setCode(ok ? { code: m.code as string, until: t + (Number(m.seconds) || 300) * 1000, urls: Array.isArray(m.urls) ? [...m.urls].filter((u): u is string => typeof u === "string" && /^http:\/\/[\d.]+:\d+\/$/.test(u)).sort((a, b) => wayIn(a).localeCompare(wayIn(b))) : [] } : null);
  };
  const forget = async () => {
    if (!window.confirm("Unpair every tablet? Each one needs a new code to connect again.")) return;
    setBusy(true);
    const m = await askTower("tabletForget", "tabletForgotten");
    setBusy(false);
    setCode(null);
    setNote(m ? "Every tablet is unpaired." : "OFP Tower didn't answer, so nothing was unpaired.");
  };

  if (!port) return null;
  return (
    <section className="ho pt" aria-labelledby="pt-h">
      <div className="ho-bar">
        <h3 id="pt-h" className="ctl-label">Tablet</h3>
        <button type="button" className="btn" onClick={() => void pair()} disabled={busy || !relayOpen}>
          {code ? "New code" : "Pair a tablet"}
        </button>
        <button type="button" className="linkish" onClick={() => void forget()} disabled={busy || !relayOpen}>
          Unpair all tablets
        </button>
      </div>
      {!relayOpen && <p className="muted small">Waiting for OFP Tower to come back.</p>}
      <div role="status">
        {note && <p className="small">{note}</p>}
        {code && left > 0 && (
          <div className="dk-card pt-code">
            <p>
              On the tablet, open {code.urls.length > 1 ? "one of these" : code.urls.length ? "" : "this PC’s address, port 47801"}
            </p>
            {code.urls.length > 0 && (
              <dl className="pt-urls">
                {code.urls.map((u) => (
                  <div key={u}>
                    <dt className="small">{wayIn(u)}</dt>
                    <dd className="mono pt-url">{u}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p>and type</p>
            <p className="mono pt-num" aria-label={code.code.split("").join(" ")}>{code.code}</p>
          </div>
        )}
      </div>
      {code && <p className="muted small">{left > 0 ? `Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} more.` : "That code has run out. Press New code."}</p>}
    </section>
  );
}
