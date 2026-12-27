import { ListChecksIcon, PaperclipIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { createContext, Fragment, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { MON_ID } from "../../lib/ids.ts";
import * as Md from "../../lib/md.ts";
import { media_kind, size_show, store_file } from "../../lib/media.ts";
import { AddonLink, LinkCard } from "./AddonLink.tsx";
import { Hint } from "./Hint.tsx";
import { Badge, Checkbox, CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockLine, CodeBlockTitle, Separator, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./kit/kit.ts";
import { Picture, Video } from "./Viewer.tsx";

const SHORT = 10;

const TODO = new RegExp("^/m/(" + MON_ID + ")/todo#(\\d+)$");

const LONG = /(\S{16,})/;
const BREAK = /(?<=[^/]\/|\w[-_])(?=\w)|(?=[?&#]\w)/;

function breaks(text: string): ReactNode[] {
  return text.split(LONG).flatMap<ReactNode>((part, k) => k % 2 === 0 ? [part] : part.split(BREAK).map((piece, i) => <Fragment key={k + "." + i}>{i === 0 ? null : <wbr />}{piece}</Fragment>));
}

const TAIL = /(?<!\S)\S{1,15}[ \t]+\S{1,2}$/;

function code_line(line: string): ReactNode[] {
  const tail = TAIL.exec(line)?.[0];
  return tail === undefined ? breaks(line) : [...breaks(line.slice(0, -tail.length)), <span key="tail" className="text-nowrap">{tail}</span>];
}

const SIZES = new Map<string, Promise<string>>();

async function size_ask(url: string): Promise<string> {
  const res = await fetch(url, { headers: { range: "bytes=0-0" } }).catch(() => null);
  res?.body?.cancel().catch(() => {});
  const total = /\/(\d+)$/.exec(res?.headers.get("content-range") ?? "")?.[1] ?? (res?.ok === true ? res.headers.get("content-length") : null);
  return total == null ? "" : size_show(Number(total));
}

// how big a stored file is, asked once
export function useSize(url: string): string {
  const [text, setText] = useState("");
  useEffect(() => {
    const got = SIZES.get(url) ?? size_ask(url);
    SIZES.set(url, got);
    void got.then(setText);
  }, [url]);
  return text;
}

const LINK = "text-act-ink underline decoration-1 underline-offset-[0.18em]";

function Chip({ url, name }: { url: string; name: string }): ReactNode {
  const shown = (name === url ? "" : name.trim()) || (url.split("/").pop() ?? "");
  const size = useSize(url);
  return (
    <a className={cn(LINK, "inline-flex max-w-full items-center gap-1.5 rounded-full bg-raise px-3 py-1.5 text-sm/5")} href={url} download={shown}>
      <PaperclipIcon size={16} className="shrink-0 text-dim" />
      <span className="truncate">{shown}</span>
      {size === "" ? null : <small className="shrink-0 text-dim">{size}</small>}
    </a>
  );
}

export function short_links(x: Md.Span[]): Md.Span[] {
  return x.map((s) => {
    const url = s.$ === "Link" && Md.spans_text(s.x) === s.k ? URL.parse(s.k) : null;
    if (s.$ !== "Link" || url === null || !url.protocol.startsWith("http")) {
      return s;
    }
    const steps = url.pathname.split("/").filter((p) => p !== "");
    return { ...s, x: [{ $: "Text", x: [url.host, ...(steps.length > 2 ? ["…", ...steps.slice(-2)] : steps)].join("/") }], t: s.k };
  });
}

function Pict({ s }: { s: Extract<Md.Span, { $: "Pict" }> }): ReactNode {
  switch (media_kind(s.k)) {
    case "image": {
      return <Picture src={s.k} name={s.x} title={s.t} />;
    }
    case "video": {
      return <Video src={s.k} hint={s.t} />;
    }
    case "audio": {
      return <Hint text={s.t}><audio className="w-full" src={s.k} controls preload="metadata" /></Hint>;
    }
    case "html": {
      return <iframe className="h-96 w-full rounded-2xl" src={s.k} title={s.t || s.x} sandbox="allow-same-origin allow-popups" loading="lazy" />;
    }
    default: {
      return store_file(s.k) ? <Chip url={s.k} name={s.x} /> : <Away to={s.k} hint={s.t}>{s.x || s.k}</Away>;
    }
  }
}

function Away({ to, hint, children }: { to: string; hint: string; children: ReactNode }): ReactNode {
  return <Hint text={hint}><a className={LINK} href={to} target="_blank" rel="noopener">{children}</a></Hint>;
}

export function Spans({ x }: { x: Md.Span[] }): ReactNode {
  return x.map((s, k) => {
    switch (s.$) {
      case "Text": {
        return breaks(s.x);
      }
      case "Code": {
        return <code key={k} className="rounded-sm bg-muted px-[0.35em] py-[0.1em] font-mono text-[0.84em]">{breaks(s.x)}</code>;
      }
      case "Bold": {
        return <strong key={k}><Spans x={s.x} /></strong>;
      }
      case "Ital": {
        return <em key={k}><Spans x={s.x} /></em>;
      }
      case "Strk": {
        return <del key={k}><Spans x={s.x} /></del>;
      }
      case "Link": {
        const todo = TODO.exec(s.k);
        const named = media_kind(s.k) !== null && Md.spans_text(s.x) === s.k;
        return todo !== null
          ? <Badge key={k} variant="secondary" className="h-auto max-w-full shrink py-1 align-middle no-underline" render={<Link to="/m/$mon/todo" params={{ mon: todo[1] }} hash={todo[2]} />}><ListChecksIcon className="shrink-0" /><span className="truncate"><Spans x={s.x} /></span></Badge>
          : store_file(s.k)
          ? <Chip key={k} url={s.k} name={Md.spans_text(s.x)} />
          : <AddonLink key={k} to={s.k} away={<Away to={s.k} hint={named ? s.k : s.t}>{named ? s.k.split("/").pop() : <Spans x={s.x} />}</Away>}><Spans x={s.x} /></AddonLink>;
      }
      case "Pict": {
        return <Pict key={k} s={s} />;
      }
      case "Brk": {
        return <br key={k} />;
      }
    }
  });
}

function indent(line: string): number {
  let w = 0;
  for (const c of /^[ \t]*/.exec(line)?.[0] ?? "") {
    w = c === " " ? w + 1 : w + 8 - w % 8;
  }
  return w;
}

const HANG = "*:block *:ps-(--hang) *:-indent-(--hang)";

function Code({ lang, text }: { lang: string; text: string }): ReactNode {
  const bare = lang === "";
  const copy = <CodeBlockActions className="[[data-slot=code-block]>&]:opacity-100"><CodeBlockCopyButton value={text} variant={bare ? "ghost" : "outline"} /></CodeBlockActions>;
  return (
    <CodeBlock size="sm">
      {bare ? copy : <CodeBlockHeader><CodeBlockTitle>{lang}</CodeBlockTitle>{copy}</CodeBlockHeader>}
      <CodeBlockContent wrap className={cn("data-wrap:wrap-anywhere", bare && "group-data-[size=sm]/code-block:pe-12")}>
        {text.split("\n").map((line, k) => <CodeBlockLine key={k} className={HANG} style={{ "--hang": indent(line) + (bare ? 2 : 4) + "ch" } as CSSProperties}>{line === "" ? "" : bare ? breaks(line) : code_line(line)}</CodeBlockLine>)}
      </CodeBlockContent>
    </CodeBlock>
  );
}

function Numbered({ head, children }: { head: ReactNode; children: ReactNode }): ReactNode {
  return (
    <CodeBlock size="sm">
      <CodeBlockHeader><CodeBlockTitle>{head}</CodeBlockTitle></CodeBlockHeader>
      <CodeBlockContent wrap lineNumbers className="data-wrap:wrap-anywhere">{children}</CodeBlockContent>
    </CodeBlock>
  );
}

const numbered = (n: number): CSSProperties => ({ counterSet: "line " + n });

const MARKED = { "+": "added", "-": "removed" } as const;

function Diff({ b }: { b: Extract<Md.Block, { $: "Diff" }> }): ReactNode {
  const all  = b.x.flat();
  const adds = all.filter((l) => l.s === "+").length;
  const dels = all.filter((l) => l.s === "-").length;
  return (
    <Numbered head={<>{b.k} <b className="text-ok">+{adds}</b> <b className="text-bad">−{dels}</b></>}>
      {b.x.map((hunk, h) => hunk.map((l, k) => (
        <CodeBlockLine key={h + "." + k} variant={l.s === " " ? "default" : MARKED[l.s]} style={numbered(l.n)} className={cn("after:content-none", h > 0 && k === 0 && "mt-1.5 border-t border-dashed pt-1.5")}><span className="block ps-[2ch] -indent-[2ch]">{l.s} {breaks(l.x)}</span></CodeBlockLine>
      )))}
    </Numbered>
  );
}

const HEADS = [["h2", "text-xl"], ["h3", "text-lg"], ["h4", ""]] as const;

const BULLET = "before:absolute before:top-[calc(0.5lh-0.15625rem)] before:left-(--mark) before:size-1.25 before:rounded-full before:bg-dim";
const NUMBER = "before:absolute before:left-(--mark) before:text-dim before:tabular-nums before:content-[counter(list-item)_'.']";

export const PROSE = "[&>*+*:not(h2,h3,h4)]:mt-2.5";

// whether a link that stands alone may show its addon's card
export const LinkCards = createContext(false);

function alone(x: Md.Span[]): string | null {
  const [one, ...more] = x.filter((s) => s.$ !== "Text" || s.x.trim() !== "");
  return more.length === 0 && one?.$ === "Link" ? one.k : null;
}

export function Blocks({ x, tight = false }: { x: Md.Block[]; tight?: boolean }): ReactNode {
  const cards = useContext(LinkCards);
  return x.map((b, k) => {
    switch (b.$) {
      case "Para": {
        const Tag = b.x.some((s) => s.$ === "Pict") ? "div" : "p";
        const to = cards ? alone(b.x) : null;
        const drawn = <Tag key={k}><Spans x={b.x} /></Tag>;
        return tight ? <Spans key={k} x={b.x} /> : to === null ? drawn : <LinkCard key={k} to={to}>{drawn}</LinkCard>;
      }
      case "Head": {
        const [Tag, size] = HEADS[Math.min(2, b.k - 1)];
        return <Tag key={k} className={cn("mt-4.5 leading-tight font-bold tracking-[-0.01em]", size)}><Spans x={b.x} /></Tag>;
      }
      case "Code": {
        return <Code key={k} lang={b.k} text={b.x} />;
      }
      case "Rule": {
        return <Separator key={k} />;
      }
      case "Quot": {
        return <blockquote key={k} className="border-l border-border pl-3.5 text-muted-foreground"><Blocks x={b.x} /></blockquote>;
      }
      case "List": {
        const Tag = b.k ? "ol" : "ul";
        const mark = b.k ? NUMBER : BULLET;
        return (
          <Tag key={k} className={b.k && b.x.length > 9 ? "pl-7 [--mark:-1.75rem]" : "pl-5.5 [--mark:-1.375rem]"} start={b.k && b.n !== 1 ? b.n : undefined}>
            {b.x.map((item, i) => (
              <li key={i} className={cn("relative not-first:mt-1", b.c[i] == null ? mark : "-ml-5.5")}>
                {b.c[i] == null ? null : <Checkbox disabled checked={b.c[i]} className="me-2 inline-flex align-[-0.125em]" />}
                <Blocks x={item} tight={b.t} />
              </li>
            ))}
          </Tag>
        );
      }
      case "Tabl": {
        return <Grid key={k} b={b} />;
      }
      case "Diff": {
        return <Diff key={k} b={b} />;
      }
      case "File": {
        return (
          <Numbered key={k} head={b.k}>
            {b.x.map((line, i) => <CodeBlockLine key={i} style={numbered(b.n + i)}>{line === "" ? "" : breaks(line)}</CodeBlockLine>)}
          </Numbered>
        );
      }
    }
  });
}

function Grid({ b }: { b: Extract<Md.Block, { $: "Tabl" }> }): ReactNode {
  const cells = (row: Md.Span[][], Cell: typeof TableHead | typeof TableCell) => row.map((cell, c) => {
    const text = Md.spans_text(cell);
    return <Cell key={c} className={cn("h-auto px-0 py-2 pe-3.5 align-top wrap-normal last:pe-0", text.length > SHORT && /\s/.test(text) && "whitespace-normal")} style={{ textAlign: b.a[c] === "" ? undefined : (b.a[c] as "left" | "center" | "right") }}><Spans x={cell} /></Cell>;
  });
  const [head, ...rows] = b.x;
  return (
    <Table className="tabular-nums">
      <TableHeader><TableRow>{cells(head, TableHead)}</TableRow></TableHeader>
      <TableBody>{rows.map((row, i) => <TableRow key={i}>{cells(row, TableCell)}</TableRow>)}</TableBody>
    </Table>
  );
}
