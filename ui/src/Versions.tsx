import { CaretRightIcon, ClockCounterClockwiseIcon } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { Diff } from "../../lib/diff.ts";
import { text_of } from "../../lib/json.ts";
import type { PromptHistory, PromptVersion as Version } from "../../protocol/app.ts";
import { post } from "../../lib/post.ts";
import { clock } from "../../lib/time.ts";
import { api } from "./api.ts";
import { Group } from "./Form.tsx";
import {
  Alert, AlertAction, AlertDescription, Button, CodeBlock, CodeBlockContent, CodeBlockLine, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  FieldDescription, Item, ItemContent, ItemDescription, ItemTitle,
} from "./kit/kit.ts";
import { note } from "./monhive.ts";

const FIRST = 3;

const OPS = { "-": "removed", "+": "added", " ": "default" } as const;
const SIGNS = { "-": "taken out", "+": "brought back" };

async function versions_read(mon: string | null): Promise<PromptHistory | null> {
  const got = await (mon === null ? api("/api/instructions") : api("/api/mons/:id/prompts", { id: mon }));
  return got.ok ? got.data : null;
}

// its first line the text now lacks, else its first
function preview(v: Version, now: Set<string>): string {
  const lines = v.prompt.split("\n").filter((l) => l.trim() !== "");
  return lines.find((l) => !now.has(l)) ?? lines[0] ?? "";
}

function by(v: Version): string {
  return "Replaced by " + (v.who ?? "you") + ", " + clock(v.at);
}

// a version beside the text now: what a revert takes out, what it brings back
function Opened({ url, v, now, shut, reverted }: { url: string; v: Version; now: string; shut: () => void; reverted: () => void }): ReactNode {
  const [busy, setBusy] = useState(false);
  const hunks = Diff.hunks(now, v.prompt);
  const revert = () => {
    setBusy(true);
    void post(url, { id: v.id }).then((out) => {
      setBusy(false);
      if (out.error !== undefined) {
        return note(text_of(out.error));
      }
      note("It is back as it was before " + clock(v.at) + ".");
      reverted();
      shut();
    });
  };
  return (
    <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-3rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
      <DialogHeader>
        <DialogTitle>Earlier version</DialogTitle>
        <DialogDescription>{by(v)}. {hunks.length === 0 ? "It is the same as the text now." : "Reverting takes out the red lines and brings back the green ones."}</DialogDescription>
      </DialogHeader>
      {hunks.length === 0 ? null : (
        <CodeBlock size="sm">
          <CodeBlockContent wrap className="data-wrap:wrap-anywhere">
            {hunks.map((h) => (
              <div key={h.old_line + "." + h.new_line} className="not-first:mt-1.5 not-first:border-t not-first:border-dashed not-first:border-border not-first:pt-1.5">
                <p className="ps-[2ch] font-sans text-muted-foreground">Line {h.old_line}</p>
                {h.lines.map((l, k) => (
                  <CodeBlockLine key={k} variant={OPS[l.op]} className="after:content-none">
                    <span className="block ps-[2ch] -indent-[2ch]">{l.op === " " ? "  " : <><span role="img" aria-label={SIGNS[l.op]}>{l.op}</span> </>}{l.text}</span>
                  </CodeBlockLine>
                ))}
              </div>
            ))}
          </CodeBlockContent>
        </CodeBlock>
      )}
      <DialogFooter>
        <DialogClose render={<Button variant="secondary" />}>Close</DialogClose>
        {hunks.length === 0 ? null : <Button disabled={busy} onClick={revert}>{busy ? "Reverting…" : "Revert"}</Button>}
      </DialogFooter>
    </DialogContent>
  );
}

export function Versions({ mon, title, saved, reverted }: { mon: string | null; title: string; saved: number; reverted: (prompt: string) => void }): ReactNode {
  const url = mon === null ? "/api/instructions" : "/api/mons/" + mon + "/prompts";
  const [got, setGot] = useState<PromptHistory | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState<Version | null>(null);
  const [all, setAll] = useState(false);
  const [read, setRead] = useState(0);
  useEffect(() => {
    void versions_read(mon).then(setGot);
  }, [mon, saved, read]);
  const shown = got == null ? [] : all ? got.versions : got.versions.slice(0, FIRST);
  const now = new Set(got?.prompt.split("\n"));
  return (
    <Group title={title}>
      {got === undefined ? null
        : got === null ? <Alert variant="destructive"><AlertDescription>Could not read it.</AlertDescription><AlertAction><Button variant="secondary" size="xs" onClick={() => setRead(read + 1)}>Try again</Button></AlertAction></Alert>
        : got.versions.length === 0 ? <FieldDescription>None yet. Each change keeps the text before here.</FieldDescription>
        : (
          <nav className="flex flex-col items-start gap-1" aria-label={title}>
            {shown.map((v) => (
              <Item key={v.id} size="xs" className="-mx-3 w-[calc(100%+--spacing(6))] flex-nowrap text-left hover:bg-muted" render={<button type="button" />} onClick={() => { setVersion(v); setOpen(true); setRead(read + 1); }}>
                <ClockCounterClockwiseIcon size={20} className="shrink-0 text-muted-foreground" />
                <ItemContent className="min-w-0">
                  <ItemTitle className="font-normal">{preview(v, now)}</ItemTitle>
                  <ItemDescription>{by(v)}</ItemDescription>
                </ItemContent>
                <CaretRightIcon size={16} className="shrink-0 text-muted-foreground" />
              </Item>
            ))}
            {got.versions.length > FIRST ? <Button variant="link" size="sm" className="px-0 text-act-ink" onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all " + got.versions.length}</Button> : null}
          </nav>
        )}
      <Dialog open={open} onOpenChange={setOpen}>
        {version === null || got == null ? null : <Opened key={version.id} url={url} v={version} now={got.prompt} shut={() => setOpen(false)} reverted={() => { reverted(version.prompt); setRead(read + 1); }} />}
      </Dialog>
    </Group>
  );
}
