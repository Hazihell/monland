import { CheckIcon, CopyIcon, ListChecksIcon, PaperclipIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import * as Md from "../../Md.ts";
import * as View from "../../View.ts";
import { viewer_open } from "./Viewer.tsx";

const COPIED = 1500;
const SHORT = 10;

const TODO = /^\/a\/([a-z0-9]{1,16})\/todo#(\d+)$/;

const LONG = /(\S{16,})/;
// where a long token (a link, a path) breaks before the CSS breaks it anywhere: never at a dot or an =, so a file name, a host or a query's key=value stays whole
const BREAK = /(?<=[^/]\/|\w[-_])(?=\w)|(?=[?&#]\w)/;

function breaks(text: string): ReactNode[] {
  return text.split(LONG).flatMap<ReactNode>((part, k) => k % 2 === 0 ? [part] : part.split(BREAK).map((piece, i) => <Fragment key={k + "." + i}>{i === 0 ? null : <wbr />}{piece}</Fragment>));
}

// a code line's last token of a character or two, a "{" or a "=>", wraps with the word before it, not alone
const TAIL = /(?<!\S)\S{1,15}[ \t]+\S{1,2}$/;

function code_line(line: string): ReactNode[] {
  const tail = TAIL.exec(line)?.[0];
  return tail === undefined ? breaks(line) : [...breaks(line.slice(0, -tail.length)), <span key="tail" className="text-nowrap">{tail}</span>];
}

export function Copy({ text }: { text: string }): ReactNode {
  const [done, setDone] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setDone(true);
      setTimeout(() => setDone(false), COPIED);
    });
  };
  return (
    <button type="button" className="copy" aria-label={done ? "Copied" : "Copy"} onClick={copy}>
      {done ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
    </button>
  );
}

const SIZES = new Map<string, Promise<string>>();

async function size_ask(url: string): Promise<string> {
  const res = await fetch(url, { headers: { range: "bytes=0-0" } }).catch(() => null);
  res?.body?.cancel().catch(() => {});
  const total = /\/(\d+)$/.exec(res?.headers.get("content-range") ?? "")?.[1] ?? (res?.ok === true ? res.headers.get("content-length") : null);
  return total == null ? "" : View.size_show(Number(total));
}

// how big a stored file is, asked once
function Size({ url }: { url: string }): ReactNode {
  const [text, setText] = useState("");
  useEffect(() => {
    const got = SIZES.get(url) ?? size_ask(url);
    SIZES.set(url, got);
    void got.then(setText);
  }, [url]);
  return text === "" ? null : <small className="shrink-0 text-dim">{text}</small>;
}

function Chip({ url, name }: { url: string; name: string }): ReactNode {
  const shown = (name === url ? "" : name.trim()) || (url.split("/").pop() ?? "");
  return (
    <a className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-raise px-3 py-1.5 text-sm" href={url} download={shown}>
      <PaperclipIcon size={16} className="shrink-0 text-dim" />
      <span className="truncate">{shown}</span>
      <Size url={url} />
    </a>
  );
}

function url_of(href: string): URL | null {
  try {
    return new URL(href);
  } catch {
    return null;
  }
}

export function short_links(x: Md.Span[]): Md.Span[] {
  return x.map((s) => {
    const url = s.$ === "Link" && Md.spans_text(s.x) === s.k ? url_of(s.k) : null;
    if (s.$ !== "Link" || url === null || !url.protocol.startsWith("http")) {
      return s;
    }
    const steps = url.pathname.split("/").filter((p) => p !== "");
    return { ...s, x: [{ $: "Text", x: [url.host, ...(steps.length > 2 ? ["…", ...steps.slice(-2)] : steps)].join("/") }], t: s.k };
  });
}

function Pict({ s }: { s: Extract<Md.Span, { $: "Pict" }> }): ReactNode {
  const title = s.t === "" ? undefined : s.t;
  switch (View.media_kind(s.k)) {
    case "image": {
      return <img className="media" src={s.k} alt={s.x} title={title} loading="lazy" role="button" tabIndex={0} onClick={(ev) => viewer_open(ev.currentTarget)} onKeyDown={(ev) => ev.key === "Enter" && viewer_open(ev.currentTarget)} />;
    }
    case "video": {
      return <video className="media" src={s.k} title={title} controls preload="metadata" />;
    }
    case "audio": {
      return <audio className="w-full" src={s.k} title={title} controls preload="metadata" />;
    }
    case "html": {
      return <iframe className="media h-96 w-full" src={s.k} title={s.t || s.x} sandbox="allow-same-origin allow-popups" loading="lazy" />;
    }
    default: {
      return View.store_file(s.k) ? <Chip url={s.k} name={s.x} /> : <a href={s.k} title={title} target="_blank" rel="noopener">{s.x || s.k}</a>;
    }
  }
}

export function Spans({ x }: { x: Md.Span[] }): ReactNode {
  return x.map((s, k) => {
    switch (s.$) {
      case "Text": {
        return breaks(s.x);
      }
      case "Code": {
        return <code key={k}>{breaks(s.x)}</code>;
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
        const named = View.media_kind(s.k) !== null && Md.spans_text(s.x) === s.k;
        return todo !== null
          ? <Link key={k} to="/a/$agent/todo" params={{ agent: todo[1] }} hash={todo[2]} className="ref"><ListChecksIcon size={16} /><span><Spans x={s.x} /></span></Link>
          : View.store_file(s.k)
          ? <Chip key={k} url={s.k} name={Md.spans_text(s.x)} />
          : <a key={k} href={s.k} title={named ? s.k : s.t === "" ? undefined : s.t} target="_blank" rel="noopener">{named ? s.k.split("/").pop() : <Spans x={s.x} />}</a>;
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

function Numbered({ head, width, children }: { head: ReactNode; width: number; children: ReactNode }): ReactNode {
  return (
    <pre className="numbered" style={{ "--nw": width + "ch" } as CSSProperties}>
      <span className="lang">{head}</span>
      <code>{children}</code>
    </pre>
  );
}

function Diff({ b }: { b: Extract<Md.Block, { $: "Diff" }> }): ReactNode {
  const all  = b.x.flat();
  const adds = all.filter((l) => l.s === "+").length;
  const dels = all.filter((l) => l.s === "-").length;
  const head = <>{b.k} <b className="text-ok">+{adds}</b> <b className="text-bad">−{dels}</b></>;
  return (
    <Numbered head={head} width={all.reduce((w, l) => Math.max(w, String(l.n).length), 0)}>
      {b.x.map((hunk, h) => (
        <span key={h} className={h === 0 ? "contents" : "hunk"}>
          {hunk.map((l, k) => <span key={k} className={l.s === "+" ? "add" : l.s === "-" ? "del" : ""}><i>{l.n}</i>{l.s} {breaks(l.x)}</span>)}
        </span>
      ))}
    </Numbered>
  );
}

export function Blocks({ x, tight = false }: { x: Md.Block[]; tight?: boolean }): ReactNode {
  return x.map((b, k) => {
    switch (b.$) {
      case "Para": {
        return tight ? <Spans key={k} x={b.x} /> : <p key={k}><Spans x={b.x} /></p>;
      }
      case "Head": {
        const Tag = (["h2", "h3", "h4"] as const)[Math.min(2, b.k - 1)];
        return <Tag key={k}><Spans x={b.x} /></Tag>;
      }
      case "Code": {
        return (
          <pre key={k} className={b.k === "" ? "bare" : undefined}>
            <span className="lang">{b.k}<Copy text={b.x} /></span>
            <code>{b.x.split("\n").map((line, i) => <span key={i} style={{ "--hang": indent(line) + (b.k === "" ? 2 : 4) + "ch" } as CSSProperties}>{b.k === "" ? breaks(line) : code_line(line)}</span>)}</code>
          </pre>
        );
      }
      case "Rule": {
        return <hr key={k} />;
      }
      case "Quot": {
        return <blockquote key={k}><Blocks x={b.x} /></blockquote>;
      }
      case "List": {
        const Tag = b.k ? "ol" : "ul";
        return (
          <Tag key={k} start={b.k && b.n !== 1 ? b.n : undefined}>
            {b.x.map((item, i) => (
              <li key={i} className={b.c[i] == null ? undefined : "task"}>
                {b.c[i] == null ? null : <input type="checkbox" disabled checked={b.c[i]} />}
                <Blocks x={item} tight={b.t} />
              </li>
            ))}
          </Tag>
        );
      }
      case "Tabl": {
        return (
          <div key={k} className="tablebox">
            <table>
              <tbody>
                {b.x.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, c) => {
                      const Tag = i === 0 ? "th" : "td";
                      const text = Md.spans_text(cell);
                      return <Tag key={c} className={text.length > SHORT && /\s/.test(text) ? undefined : "short"} style={{ textAlign: b.a[c] === "" ? undefined : (b.a[c] as "left" | "center" | "right") }}><Spans x={cell} /></Tag>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "Diff": {
        return <Diff key={k} b={b} />;
      }
      case "File": {
        return (
          <Numbered key={k} head={b.k} width={String(b.n + b.x.length - 1).length}>
            {b.x.map((line, i) => <span key={i}><i>{b.n + i}</i>{breaks(line)}</span>)}
          </Numbered>
        );
      }
    }
  });
}
