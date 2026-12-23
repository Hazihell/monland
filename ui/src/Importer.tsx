import { LegendList } from "@legendapp/list/react";
import { ArrowFatUpIcon, CaretDownIcon, CommandIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import * as Import from "../../lib/import.ts";
import { DAY, day_said_utc, day_utc } from "../../lib/time.ts";
import * as View from "./view.ts";
import { api } from "./api.ts";
import { Hint } from "./Hint.tsx";
import {
  Button, Checkbox, Collapsible, CollapsibleContent, CollapsibleTrigger, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, FieldLegend, FieldSet, Kbd, KbdGroup, Label,
  Progress, Slider,
} from "./kit/kit.ts";
import { import_flow, import_send, useMonland } from "./monland.ts";

type Read = { sessions: Import.Session[]; moved: number };

const APPS = ["Claude", "ChatGPT"];
const NONE = "No Claude or ChatGPT chats in that folder. Choose ~/.claude or ~/.codex.";
const DESK = matchMedia("(hover: hover)").matches;
const TALL = matchMedia("(pointer: coarse)").matches ? 44 : 32;
const SEEN = 7;
const MAC  = navigator.userAgent.includes("Mac OS X");

// a file as it is now: one that changes while read fails here, not later
async function copy_of(file: File): Promise<Blob> {
  const reader = file.stream().getReader();
  const parts: Blob[] = [];
  for (let got = await reader.read(); !got.done; got = await reader.read()) {
    parts.push(new Blob([got.value]));
  }
  return new Blob(parts);
}

// past Claude and ChatGPT chats, read in this browser, picked, then sent
// into the mon's memory, whose tree the server builds meanwhile
export default function Importer({ mon, shut }: { mon: string; shut: () => void }): ReactNode {
  const run = useMonland((s) => s.importing);
  const [open, setOpen] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const since_id = useId();
  const dir = useRef<HTMLInputElement>(null);
  const zip = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState(new Map<string, Read>());
  const [done, setDone] = useState<Import.Done>({});
  const [off, setOff] = useState(new Set<string>());
  const [tools, setTools] = useState(false);
  const [back, setBack] = useState(0);
  const [status, setStatus] = useState("");
  const [step, setStep] = useState<"" | "send" | "run" | "done">("");
  const [now] = useState(() => Date.now());

  useEffect(() => {
    void api("/api/imported", { query: { mon } }).then((got) => got.ok && setDone(got.data));
  }, [mon]);

  const reads = [...found.values()];
  const sessions = reads.flatMap((read) => read.sessions);
  const today = Math.floor(now / DAY);
  const first = Import.import_plan(sessions, { off: [...off], since: "", tools }, done).first;
  const min = Math.floor(Date.parse(first || new Date(now).toISOString()) / DAY);
  const since = back > min ? day_utc(back * DAY) : "";
  const plan = Import.import_plan(sessions, { off: [...off], since, tools }, done);
  const left = reads.reduce((n, read) => n + read.moved, 0);
  const moved = left === 0 ? "" : " (" + left + (left === 1 ? " file" : " files") + " changed while read: choose the folder again to add them)";
  const reading = status.startsWith("Reading");
  const going = run !== null || step !== "";
  const finished = run === null && step === "done";
  const paused = Boolean(run?.why);

  const took = (name: string, read: Read, said: string) => {
    setFound((was) => new Map(was).set(name, read));
    setBack(0);
    setStatus(said);
  };
  const folder = async (all: File[]) => {
    const files = all.filter((f) => Import.import_file(f.webkitRelativePath));
    const got: Import.Session[] = [];
    let changed = 0;
    for (const [k, f] of files.entries()) {
      setStatus("Reading " + (k + 1) + " of " + files.length + " files…");
      const s = await copy_of(f).then((b) => Import.import_session(b, "log"), () => undefined);
      changed += s === undefined ? 1 : 0;
      got.push(...(s ? [s] : []));
    }
    took(all[0]?.webkitRelativePath.split("/")[0] ?? "", { sessions: got, moved: changed }, got.length > 0 ? "" : NONE);
  };
  const exports = async (files: File[]) => {
    for (const f of files) {
      setStatus("Reading " + f.name + "…");
      try {
        const got = await Import.import_export(await copy_of(f));
        took(f.name, { sessions: got, moved: 0 }, got.length > 0 ? "" : "No chats in " + f.name + ".");
      } catch (e) {
        took(f.name, { sessions: [], moved: 0 }, f.name + ": " + (e as Error).message);
      }
    }
  };
  const send = () => {
    const picked = plan.picked;
    setStep("send");
    setStatus("");
    void import_send(mon, async () => new Blob(await Array.fromAsync(Import.import_body(picked), (part) => new Blob([part])))).then((out) => {
      if (out.error === undefined) {
        setFound(new Map());
      }
      setStep(out.error !== undefined ? "" : out.going === true ? "run" : "done");
      setStatus(out.error === undefined ? "" : "Not imported: " + out.error);
    });
  };
  const toggle = (id: string, on: boolean) => {
    const next = new Set(off);
    on ? next.delete(id) : next.add(id);
    setOff(next);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={(on) => on || shut()} disablePointerDismissal>
      <DialogContent ref={box} initialFocus={box} showCloseButton={false} className="max-h-[calc(100dvh-3rem)] overflow-y-auto sm:max-w-xl">
        {going ? (
          <>
            <DialogHeader>
              <DialogTitle>{finished ? "Memory tree built" : "Building your memory tree"}</DialogTitle>
              {paused || finished ? null : <DialogDescription>{Import.MIDWAY}</DialogDescription>}
            </DialogHeader>
            <Progress aria-label="Memory tree" max={1} value={run === null ? Number(finished) : run.done / Math.max(1, run.total)} />
            <p>{run !== null ? View.progress_show(run) : finished ? Import.DONE : step === "send" ? "Sending…" : "Starting…"}</p>
            <DialogFooter>
              <DialogClose render={<Button variant="secondary" />}>Go to the chat</DialogClose>
              {run === null ? null : <Button onClick={import_flow}>{paused ? "Resume" : "Pause"}</Button>}
            </DialogFooter>
          </>
        ) : (
          <form className="grid grid-cols-1 gap-4" onSubmit={(ev) => { ev.preventDefault(); send(); }}>
            <DialogHeader>
              <DialogTitle>Import your past AI chats</DialogTitle>
              <DialogDescription>
                {!DESK ? "Import on your computer: open this site there." : (
                  <>
                    Choose your <code>~/.claude</code> or <code>~/.codex</code> folder, or add an export from the website. The folders are hidden:{" "}
                    {MAC ? <>in the dialog, <KbdGroup><Kbd><CommandIcon weight="bold" role="img" aria-label="Command" /></Kbd><Kbd><ArrowFatUpIcon weight="bold" role="img" aria-label="Shift" /></Kbd><Kbd>G</Kbd></KbdGroup> goes to one.</> : "type the folder's path in the dialog."}
                  </>
                )}
              </DialogDescription>
            </DialogHeader>
            <input ref={dir} type="file" hidden {...{ webkitdirectory: "" }} onChange={(ev) => { void folder([...(ev.target.files ?? [])]); ev.target.value = ""; }} />
            <input ref={zip} type="file" accept=".zip,.json" multiple hidden onChange={(ev) => { void exports([...(ev.target.files ?? [])]); ev.target.value = ""; }} />
            {APPS.map((app) => {
              const shown = plan.sessions.filter((s) => s.app === app);
              const on = shown.filter((s) => !off.has(Import.import_id(s))).length;
              return shown.length === 0 ? null : (
                <FieldSet key={app} className="gap-1">
                  <FieldLegend variant="label" className="mb-0">{app}</FieldLegend>
                  <Collapsible>
                    <CollapsibleTrigger className="group flex min-h-9 items-center gap-1.5 text-left text-sm text-muted-foreground pointer-coarse:min-h-11">
                      {(on < shown.length ? on + " of " : shown.length > 1 ? "All " : "") + shown.length + (shown.length === 1 ? " session" : " sessions") + " picked · choose"}
                      <CaretDownIcon className="transition-transform group-aria-expanded:rotate-180" />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="rounded-2xl border border-border py-1.5">
                      <LegendList
                        style={{ height: Math.min(shown.length, SEEN) * TALL }}
                        data={shown}
                        extraData={off}
                        keyExtractor={Import.import_id}
                        estimatedItemSize={TALL}
                        recycleItems={false}
                        renderItem={({ item: s }) => (
                          <Hint text={s.where + ", " + Import.import_count(s.heads.length, "")}>
                            <Label className="grid grid-cols-[auto_6.5rem_2.5rem_minmax(0,1fr)] gap-3 px-3 font-normal" style={{ height: TALL }}>
                              <Checkbox checked={!off.has(Import.import_id(s))} onCheckedChange={(to) => toggle(Import.import_id(s), to)} />
                              {Import.import_cells(s).map((c, k) => <span key={k} className="truncate tabular-nums">{c}</span>)}
                            </Label>
                          </Hint>
                        )}
                      />
                    </CollapsibleContent>
                  </Collapsible>
                </FieldSet>
              );
            })}
            {plan.first === "" ? null : (
              <>
                {sessions.some((s) => s.heads.some((m) => m.kind === "tool" || m.kind === "echo")) ? <Label className="font-normal pointer-coarse:min-h-11"><Checkbox checked={tools} onCheckedChange={setTools} />Tool calls</Label> : null}
                {min === today ? null : (
                  <div className="grid gap-3">
                    <span id={since_id} className="text-sm font-medium">Since {day_said_utc(since || plan.first)}</span>
                    <Slider aria-labelledby={since_id} min={min} max={today} value={[Math.max(back, min)]} onValueChange={(to) => setBack(typeof to === "number" ? to : to[0])} />
                  </div>
                )}
              </>
            )}
            <p className="empty:hidden">{(sessions.length === 0 ? "" : plan.first === "" ? Import.OLD : Import.import_count(plan.msgs, "new ")) + moved}</p>
            <p className="text-sm wrap-anywhere text-muted-foreground empty:hidden">{status}</p>
            <DialogFooter className="sm:items-center">
              {DESK ? <div className="flex gap-4 sm:me-auto">{APPS.map((app) => <Hint key={app} text={"From the website: " + Import.EXPORTS[app] + ", which emails you a zip."}><Button variant="link" size="sm" className="px-0 text-act-ink" disabled={reading} onClick={() => zip.current?.click()}>{app} export</Button></Hint>)}</div> : null}
              <DialogClose render={<Button variant="secondary" />}>Close</DialogClose>
              {DESK ? <Button variant={plan.msgs > 0 ? "secondary" : "default"} disabled={reading} onClick={() => dir.current?.click()}>{plan.msgs > 0 ? "Add a folder" : "Choose folder"}</Button> : null}
              {plan.msgs === 0 ? null : <Button type="submit" disabled={reading}>Import</Button>}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
