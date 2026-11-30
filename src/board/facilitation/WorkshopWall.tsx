import { useEffect, useRef, useState } from "react";
import { inTauri } from "../../lib/api";
import { clock } from "./timer";
import type { PublicWall } from "./workshop";
import "./workshop.css";

const event = "workshop-wall";
const native = () => inTauri && !location.pathname.endsWith("preview.html") && !location.search.includes("preview=1");
export async function openWall() {
  const url = "presenter.html?wall=1&theme=" + (document.documentElement.dataset.theme || "dark");
  if (!native()) {
    if (!window.open(url + "&preview=1", "us-workshop-wall", "width=1200,height=800"))
      throw Error("Publikumsfenster konnte nicht geöffnet werden.");
    return;
  }
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const existing = await WebviewWindow.getByLabel("workshop-wall");
  if (existing) {
    await existing.show();
    await existing.setFocus();
    return;
  }
  const win = new WebviewWindow("workshop-wall", { url, title: "Workshop · Arbeitswand", width: 1200, height: 800 });
  await new Promise<void>((resolve, reject) => {
    void win.once("tauri://created", () => resolve());
    void win.once("tauri://error", (e) => reject(Error(String(e.payload))));
  });
}

// This channel only ever carries the allowlisted public projection.
export function usePublishWall(wall: PublicWall | null) {
  const current = useRef(wall);
  current.current = wall;
  const sender = useRef<(wall: PublicWall | null) => void>(() => {});
  useEffect(() => {
    let live = true;
    const channel = native() ? null : new BroadcastChannel(event);
    const send = (value: PublicWall | null) => {
      if (channel) channel.postMessage({ wall: value });
      else void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("workshop-wall", event, value)).catch(() => {});
    };
    sender.current = send;
    if (channel)
      channel.onmessage = (e) => {
        if (e.data?.hello) send(current.current);
      };
    const off = native()
      ? import("@tauri-apps/api/event").then(({ listen }) =>
          listen(event + "-ready", () => {
            if (live) send(current.current);
          }),
        )
      : undefined;
    return () => {
      live = false;
      send(null);
      channel?.close();
      void off?.then((f) => f()).catch(() => {});
    };
  }, []);
  useEffect(() => {
    sender.current(wall);
  }, [wall]);
}

export function Countdown({ endsAt }: { endsAt: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  return <time>{endsAt ? clock(Math.max(0, endsAt - now)) : "—"}</time>;
}

export function Wall({ wall, vote }: { wall: PublicWall; vote?: (id: string) => void }) {
  return (
    <div className="ws-groups">
      {wall.groups.map((g) => (
        <section className="ws-group" key={g.id}>
          <h3>
            {g.label}
            <small>{g.cards.length} Beiträge</small>
          </h3>
          {g.id && (vote || g.votes > 0) && (
            <div className="ws-ballot">
              {vote && (
                <button onClick={() => vote(g.id)} aria-label={"Punkt für " + g.label}>
                  + Punkt
                </button>
              )}
              <span>{g.votes} ●</span>
            </div>
          )}
          <div className="ws-cards">
            {g.cards.map((c) => (
              <div className="ws-card" key={c.id}>
                <span>{c.text}</span>
                {c.votes > 0 ? <small>{c.votes} ●</small> : null}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function Audience() {
  const [wall, setWall] = useState<PublicWall | null>(null);
  useEffect(() => {
    let active = true;
    const c = native() ? null : new BroadcastChannel(event);
    if (c)
      c.onmessage = (e) => {
        if ("wall" in e.data) setWall(e.data.wall);
      };
    c?.postMessage({ hello: true });
    const unlisten = native()
      ? import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
          const off = await listen<PublicWall | null>(event, (e) => {
            if (active) setWall(e.payload);
          });
          if (active) await emitTo("main", event + "-ready");
          return off;
        })
      : undefined;
    return () => {
      active = false;
      c?.close();
      void unlisten?.then((f) => f());
    };
  }, []);
  return (
    <main className="ws ws-audience">
      {wall ? (
        <>
          <header>
            <span>{wall.title}</span>
            <Countdown endsAt={wall.endsAt} />
          </header>
          <div className="ws-surface">
            <p className="ws-kicker">{wall.step}</p>
            <h1>{wall.action || wall.title}</h1>
            <Wall wall={wall} />
            {wall.results.length > 0 && (
              <section className="ws-outcomes">
                <h3>Vereinbart</h3>
                {wall.results.map((s) => (
                  <p key={s}>{s}</p>
                ))}
              </section>
            )}
          </div>
        </>
      ) : (
        <h1>Die Arbeitswand öffnet sich zum Workshopstart.</h1>
      )}
    </main>
  );
}
