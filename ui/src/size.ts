import { useEffect, useState } from "react";
import { size_show } from "../../lib/media.ts";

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
