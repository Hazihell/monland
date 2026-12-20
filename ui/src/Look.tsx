import { CheckIcon } from "@phosphor-icons/react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { text_of } from "../../lib/json.ts";
import type { MonRow } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { BODIES, DETAILS, LOOKS, type Part } from "../../lib/looks.ts";
import { Avatar, look_of, look_text, Outline, type Look as Drawn, type Mood } from "./Avatar.tsx";
import { Back, useBack } from "./Back.tsx";
import { MOODS, useMontroop } from "./Montroop.ts";

type Swatch = CSSProperties & { "--s": string };

const PARTS: Array<[Part, string]> = [["shape", "Shape"], ["eyes", "Eyes"], ["glasses", "Glasses"], ["extra", "Extras"]];
const TRY: Mood[] = ["idle", "thinking", "working", "writing", "asking", "done", "sleeping"];

type Saved = { id: string; name: string; about: string; prompt: string };

// the agent's other fields go back as they are: the server takes an agent whole
async function save(mon: string, look: Drawn): Promise<string> {
  const res = await fetch("/api/agents").catch(() => null);
  const all = res?.ok === true ? ((await res.json().catch(() => null)) as { agents: Saved[] } | null) : null;
  const a = all?.agents.find((x) => x.id === mon);
  if (a === undefined) {
    return "Could not read the mon. Try again in a moment.";
  }
  const out = await post("/api/agents/" + mon, { name: a.name, about: a.about, prompt: a.prompt, picture: look_text(look) });
  return out.error === undefined ? "" : text_of(out.error, "Could not save the look.");
}

function Colors({ list, on, pick, label }: { list: string[]; on: string; pick: (hex: string) => void; label: string }): ReactNode {
  return (
    <div className="swatches cells" role="group" aria-label={label}>
      {list.map((hex) => <button key={hex} type="button" aria-label={label + " #" + hex} aria-pressed={hex === on} onClick={() => pick(hex)}><i style={{ "--s": "#" + hex } as Swatch} /></button>)}
    </div>
  );
}

// the avatar's editor, opened once the agent is known: every pick shows on
// the big one at once, in the mood chosen to try it
function Editor({ mon, mon_row }: { mon: string; mon_row: MonRow }): ReactNode {
  const back = useBack("/a/" + mon + "/edit");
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
        useMontroop.setState({ note: error });
      }
    });
  };
  return (
    <section className="page">
      <header className="head">
        <Back to={"/a/" + mon + "/edit"} label="Back to its settings" />
        <h1>{mon_row.name}</h1>
        <button type="button" className="round go" aria-label="Save the look" disabled={saving} onClick={done}><CheckIcon size={22} weight="bold" /></button>
      </header>
      <div className="scroll">
        <div className="grid place-items-center pt-6 pb-4"><Avatar look={look} mood={mood} size={200} lit /></div>
        <div className="chips justify-center-safe" role="group" aria-label="Try a mood">
          {TRY.map((m) => <button key={m} type="button" aria-pressed={m === mood} onClick={() => setMood(m)}>{MOODS[m] === "" ? "Idle" : MOODS[m]}</button>)}
        </div>
        <div className="kit">
          <div className="seg gl mx-5.5 mt-5">
            {PARTS.map(([key, text]) => <button key={key} type="button" aria-pressed={key === part} onClick={() => setPart(key)}>{text}</button>)}
          </div>
          <div className="picks mx-5.5 mt-3">
            {LOOKS[part].map((pick) => (
              <button key={pick} type="button" aria-label={pick} aria-pressed={look[part] === pick} onClick={() => setLook({ ...look, [part]: pick })}>
                {part === "shape" ? <Outline shape={pick} size={48} /> : <Avatar look={{ ...look, [part]: pick }} size={50} />}
              </button>
            ))}
          </div>
          <h2 className="label">Body</h2>
          <Colors list={BODIES} on={look.c} pick={(c) => setLook({ ...look, c })} label="Body color" />
          <h2 className="label">Detail</h2>
          <Colors list={DETAILS} on={look.c2} pick={(c2) => setLook({ ...look, c2 })} label="Detail color" />
        </div>
      </div>
    </section>
  );
}

export function Look({ mon }: { mon: string }): ReactNode {
  const mon_row = useMontroop((s) => s.team.find((m) => m.id === mon));
  return mon_row === undefined ? <section className="page" /> : <Editor key={mon} mon={mon} mon_row={mon_row} />;
}
