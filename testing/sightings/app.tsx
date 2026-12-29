import { useEffect, useState, type ComponentType, type ReactNode } from "react";

type Piece = {
  monland: {
    mon: { id: string; name: string };
    call: (name: string, input?: object) => Promise<string>;
    go: (path: string, how?: { replace?: boolean; back?: boolean }) => void;
    add: (link: { path: string; label: string; name?: string; answer?: string }) => void;
    view: (picture: HTMLImageElement) => void;
    note: (text: string) => void;
    Markdown: ComponentType<{ text: string; line?: boolean }>;
    Waits: ComponentType;
    Answers: ComponentType<{ wait: string }>;
    Switch: ComponentType;
  };
  state: unknown;
  path: string;
  waits: number;
  visit?: { no: number; back: boolean; fresh: boolean };
};

type Sighting = { id: number; bird: string; kept: boolean };

const is_all = (state: unknown): state is Sighting[] => Array.isArray(state);
const all = (state: unknown) => (is_all(state) ? state : []);
const listed = (path: string) => path === "" || path.startsWith("?");
const at = (path: string, state: unknown) => all(state).find((s) => "/" + s.id === path);

export function Menu({ state }: Piece): ReactNode {
  return <div className="flex items-center gap-(--row-gap)"><svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 18c8 0 12-4 12-10a3 3 0 0 1 6 0l-3 1c0 7-5 11-15 9z" /></svg><span className="flex-1">Sightings</span> <span className="text-muted-foreground tabular-nums">{all(state).filter((s) => !s.kept).length} new</span></div>;
}

export function Head({ path, state }: Piece): ReactNode {
  return <h1>{listed(path) ? "All sightings" : at(path, state)?.bird ?? "Gone"}</h1>;
}

export function Lead({ path, waits }: Piece): ReactNode {
  return listed(path) ? <p className="px-4 pb-2 text-sm">{waits} waiting on you in all</p> : null;
}

export function Foot({ monland, path }: Piece): ReactNode {
  return listed(path) ? null : <div className="px-4 py-3"><button className="rounded-2xl border border-border px-4 py-2" onClick={() => monland.go("", { back: true })}>Where I was</button></div>;
}

export function Page(piece: Piece): ReactNode {
  const { monland, path, state } = piece;
  if (path === "?needs=1") {
    return <><p>{all(state).filter((s) => !s.kept).length} sightings to keep</p><monland.Waits /></>;
  }
  if (!listed(path)) {
    return <One {...piece} />;
  }
  return (
    <>
      <p className="pb-2 text-muted-foreground">Seen by {monland.mon.name}{path === "" ? "" : ", " + path}</p>
      <ul className="grid gap-2">{all(state).map((s) => <li key={s.id}><button className="w-full rounded-2xl border border-border p-4 text-left" onClick={() => monland.go("/" + s.id)}>{s.bird}</button></li>)}</ul>
      <button className="mt-3 rounded-2xl border border-border px-4 py-2" onClick={() => monland.go("?new=1", { replace: true })}>Only new ones</button>
    </>
  );
}

const BIRD = "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='80' height='80'><circle cx='40' cy='40' r='30'/></svg>");

function One({ monland, path, state, visit }: Piece): ReactNode {
  const [why, setWhy] = useState("");
  const s = at(path, state);
  const keep = () => monland.call("keep", { key: path.slice(1) }).catch((err: unknown) => setWhy(String(err)));
  if (s === undefined) {
    return <p>No such bird.</p>;
  }
  return (
    <div className="grid justify-items-start gap-3">
      <monland.Markdown text={"A **" + s.bird + "**, " + (s.kept ? "kept" : "new") + ". See [the first](/m/" + monland.mon.id + "/sightings/1)."} />
      <monland.Answers wait={String(s.id)} />
      <button data-press={"keep " + path + "/" + s.bird} className="rounded-2xl bg-primary px-4 py-2 text-primary-foreground" onClick={() => void keep()}>Keep it</button>
      <button className="rounded-2xl border border-border px-4 py-2" onClick={() => { void keep(); void keep(); }}>Keep it twice</button>
      <button className="rounded-2xl border border-border px-4 py-2" onClick={() => setTimeout(() => void keep(), 50)}>Keep it later</button>
      <button className="rounded-2xl border border-border px-4 py-2" onClick={() => monland.add({ path, label: "The " + s.bird, name: "Sighting " + s.id, answer: "What did it eat?" })}>Ask about it</button>
      <button aria-label="See it whole" onClick={(e) => { const img = e.currentTarget.querySelector("img"); img !== null && monland.view(img); }}><img data-picture src={BIRD} alt={"The " + s.bird} /></button>
      <button className="rounded-2xl border border-border px-4 py-2" onClick={() => monland.note("Heard the " + s.bird + ".")}>Listen</button>
      <p>Arrived {visit?.no} in a row{visit?.back === true ? ", back" : ""}</p>
      <p role="status">{why}</p>
    </div>
  );
}

export function Panel({ monland, state, path }: Piece): ReactNode {
  const needs = path === "?needs=1";
  return (
    <div className="px-5.5">
      <ul>{all(state).filter((s) => !needs || !s.kept).map((s) => <li key={s.id}>{s.bird}{s.kept ? ", kept" : ""}</li>)}</ul>
      <button onClick={() => monland.go(needs ? "" : "?needs=1", { replace: true })}>{needs ? "All of them" : "To keep"}</button>
      {needs ? <monland.Waits /> : null}
    </div>
  );
}

export function Submon({ state }: Piece): ReactNode {
  return all(state).length === 0 ? null : <p className="rounded-2xl border border-border p-3 text-sm">It saw {all(state).map((s) => s.bird).join(" and ")}</p>;
}

export function Card({ monland, path, state }: Piece): ReactNode {
  const s = at(path, state);
  if (s?.bird === "phoenix") {
    throw new Error("no such bird");
  }
  return s === undefined ? null : <div className="rounded-3xl border border-border bg-card p-4" role="group" aria-label={"Sighting " + s.id}><b>{s.bird}</b><p className="text-muted-foreground">{s.kept ? "Kept" : "New"}</p>{s.kept ? null : <button className="mt-2 rounded-2xl border border-border px-4 py-2" onClick={() => void monland.call("keep", { key: String(s.id) }).catch(() => {})}>Keep</button>}</div>;
}

export function Settings({ monland, path }: Piece): ReactNode {
  const [word, setWord] = useState("");
  useEffect(() => setWord(path === "" ? "What to log" : "Only " + path.slice(1)), [path]);
  return <>{path === "" ? <monland.Switch /> : null}<p>{word}</p>{path === "" ? <button className="mt-3 rounded-2xl border border-border px-4 py-2" onClick={() => monland.go("/owls")}>Owls</button> : null}</>;
}

export function SettingsHead({ path }: Piece): ReactNode {
  return <h1>{path === "" ? "Sightings" : "The " + path.slice(1)}</h1>;
}

export function SettingsFoot({ monland, path }: Piece): ReactNode {
  return path === "" ? null : <div className="px-4 py-3"><button className="rounded-2xl border border-border px-4 py-2" onClick={() => monland.go("", { back: true })}>All birds</button></div>;
}
