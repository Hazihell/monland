import { useEffect, useState, type ComponentType, type ReactNode } from "react";

type Piece = {
  monland: {
    mon: { id: string; name: string };
    call: (name: string, input?: object) => Promise<string>;
    go: (path: string, how?: { replace?: boolean }) => void;
    add: (link: { path: string; label: string; answer?: string }) => void;
    Markdown: ComponentType<{ text: string; line?: boolean }>;
  };
  state: unknown;
  path: string;
};

type Sighting = { id: number; bird: string; kept: boolean };

const is_all = (state: unknown): state is Sighting[] => Array.isArray(state);
const all = (state: unknown) => (is_all(state) ? state : []);
const listed = (path: string) => path === "" || path.startsWith("?");
const at = (path: string, state: unknown) => all(state).find((s) => "/" + s.id === path);

export function Menu({ state }: Piece): ReactNode {
  return <div className="flex justify-between">Sightings <span className="text-muted-foreground tabular-nums">{all(state).filter((s) => !s.kept).length} new</span></div>;
}

export function Head({ path, state }: Piece): ReactNode {
  return <h1>{listed(path) ? "All sightings" : at(path, state)?.bird ?? "Gone"}</h1>;
}

export function Page(piece: Piece): ReactNode {
  const { monland, path, state } = piece;
  if (!listed(path)) {
    return <One {...piece} />;
  }
  return (
    <>
      <p className="pb-2 text-muted-foreground">Seen by {monland.mon.name}{path === "?new=1" ? ", the new ones" : ""}</p>
      <ul className="grid gap-2">{all(state).map((s) => <li key={s.id}><button className="w-full rounded-2xl border p-4 text-left" onClick={() => monland.go("/" + s.id)}>{s.bird}</button></li>)}</ul>
      <button className="mt-3 rounded-2xl border px-4 py-2" onClick={() => monland.go("?new=1", { replace: true })}>Only new ones</button>
    </>
  );
}

function One({ monland, path, state }: Piece): ReactNode {
  const [why, setWhy] = useState("");
  const s = at(path, state);
  const keep = () => monland.call("keep", { key: path.slice(1) }).catch((err: unknown) => setWhy(String(err)));
  if (s === undefined) {
    return <p>No such bird.</p>;
  }
  return (
    <div className="grid justify-items-start gap-3">
      <monland.Markdown text={"A **" + s.bird + "**, " + (s.kept ? "kept" : "new") + ". See [the first](/m/" + monland.mon.id + "/sightings/1)."} />
      <button className="rounded-2xl bg-primary px-4 py-2 text-primary-foreground" onClick={() => void keep()}>Keep it</button>
      <button className="rounded-2xl border px-4 py-2" onClick={() => setTimeout(() => void keep(), 50)}>Keep it later</button>
      <button className="rounded-2xl border px-4 py-2" onClick={() => monland.add({ path, label: "The " + s.bird, answer: "What did it eat?" })}>Ask about it</button>
      <p role="status">{why}</p>
    </div>
  );
}

export function Panel({ state }: Piece): ReactNode {
  return <ul className="px-5.5">{all(state).map((s) => <li key={s.id}>{s.bird}{s.kept ? ", kept" : ""}</li>)}</ul>;
}

export function Submon({ state }: Piece): ReactNode {
  return all(state).length === 0 ? null : <p className="rounded-2xl border p-3 text-sm">It saw {all(state).map((s) => s.bird).join(" and ")}</p>;
}

export function Card({ path, state }: Piece): ReactNode {
  const s = at(path, state);
  if (s?.bird === "phoenix") {
    throw new Error("no such bird");
  }
  return s === undefined ? null : <div className="rounded-3xl border bg-card p-4" role="group" aria-label={"Sighting " + s.id}><b>{s.bird}</b><p className="text-muted-foreground">{s.kept ? "Kept" : "New"}</p></div>;
}

export function Settings({ monland, path }: Piece): ReactNode {
  const [word, setWord] = useState("");
  useEffect(() => setWord(path === "" ? "What to log" : "Only " + path.slice(1)), [path]);
  return <><p>{word}</p>{path === "" ? <button className="mt-3 rounded-2xl border px-4 py-2" onClick={() => monland.go("/owls")}>Owls</button> : null}</>;
}
