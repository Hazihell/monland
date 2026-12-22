import { CheckIcon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import type { MonRow } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { BODIES, DETAILS, LOOKS, type Part } from "../../lib/looks.ts";
import { api } from "./api.ts";
import { Avatar, look_of, look_text, Outline, type Look as Drawn, type Mood } from "./Avatar.tsx";
import { Back, useBack } from "./Back.tsx";
import { Choices, Swatches } from "./Form.tsx";
import { Button, ToggleGroup, ToggleGroupItem } from "./kit/kit.ts";
import { MOODS, note, useMonhive } from "./monhive.ts";

const PARTS: Array<[Part, string]> = [["shape", "Shape"], ["eyes", "Eyes"], ["glasses", "Glasses"], ["extra", "Extras"]];
const TRY: Mood[] = ["idle", "thinking", "working", "writing", "asking", "done", "sleeping"];

// the mon's other fields go back as they are: the server takes a mon whole
async function save(mon: string, look: Drawn): Promise<string> {
  const got = await api("/api/mons");
  const a = got.ok ? got.data.mons.find((x) => x.id === mon) : undefined;
  if (a === undefined) {
    return "Could not read the mon. Try again in a moment.";
  }
  const out = await post("/api/mons/" + mon, { name: a.name, about: a.about, prompt: a.prompt, picture: look_text(look) });
  return out.error === undefined ? "" : text_of(out.error, "Could not save the look.");
}

// the avatar's editor, opened once the mon is known: every pick shows on
// the big one at once, in the mood chosen to try it
function Editor({ mon, mon_row }: { mon: string; mon_row: MonRow }): ReactNode {
  const back = useBack("/m/" + mon + "/edit");
  const [look, setLook] = useState(() => look_of(mon_row.picture, mon));
  const [mood, setMood] = useState<Mood>("idle");
  const [part, setPart] = useState<Part>("shape");
  const [saving, setSaving] = useState(false);
  const done = () => {
    setSaving(true);
    void save(mon, look).then((error) => {
      setSaving(false);
      if (error === "") {
        back();
      } else {
        note(error);
      }
    });
  };
  return (
    <section className="page">
      <header className="head">
        <Back to={"/m/" + mon + "/edit"} label="Back to its settings" />
        <h1>{mon_row.name}</h1>
        <Button size="icon-lg" aria-label="Save the look" disabled={saving} onClick={done}><CheckIcon weight="bold" className="size-5" /></Button>
      </header>
      <div className="scroll">
        <div className="grid place-items-center pt-6 pb-4"><Avatar look={look} mood={mood} size={200} lit /></div>
        <Choices label="Try a mood" list={TRY.map((m) => [m, MOODS[m] === "" ? "Idle" : MOODS[m]])} on={mood} pick={setMood} loose className="no-scrollbar justify-center-safe overflow-x-auto px-5.5 py-1.5" />
        <div className="mx-auto grid max-w-99 grid-cols-1 gap-3 px-5.5 pt-3.5">
          <Choices label="Part" list={PARTS} on={part} pick={setPart} />
          <ToggleGroup aria-label={PARTS.find(([key]) => key === part)?.[1]} className="grid w-full grid-cols-5" value={[look[part]]} onValueChange={([pick]) => pick !== undefined && setLook({ ...look, [part]: pick })}>
            {LOOKS[part].map((pick) => (
              <ToggleGroupItem key={pick} value={pick} aria-label={pick} className="aspect-square h-auto min-w-0 rounded-2xl border-2 border-transparent p-0 text-muted-foreground aria-pressed:border-foreground aria-pressed:bg-transparent aria-pressed:text-foreground [&_svg:not([class*='size-'])]:size-12">
                {part === "shape" ? <Outline shape={pick} size={48} /> : <Avatar look={{ ...look, [part]: pick }} size={50} />}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <h2 className="pt-3 font-heading font-medium">Body</h2>
          <Swatches list={BODIES} on={look.c} pick={(c) => setLook({ ...look, c })} label="Body color" />
          <h2 className="pt-3 font-heading font-medium">Detail</h2>
          <Swatches list={DETAILS} on={look.c2} pick={(c2) => setLook({ ...look, c2 })} label="Detail color" />
        </div>
      </div>
    </section>
  );
}

export function Look({ mon }: { mon: string }): ReactNode {
  const mon_row = useMonhive((s) => s.team.find((m) => m.id === mon));
  return mon_row === undefined ? <section className="page" /> : <Editor key={mon} mon={mon} mon_row={mon_row} />;
}
