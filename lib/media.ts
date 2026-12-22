import { MON_ID } from "./ids.ts";

export const MEDIA: ReadonlyMap<string, string> = new Map([
  ["png", "image/png"], ["jpeg", "image/jpeg"], ["gif", "image/gif"], ["webp", "image/webp"], ["svg", "image/svg+xml"],
  ["mp4", "video/mp4"], ["webm", "video/webm"], ["mov", "video/quicktime"],
  ["mp3", "audio/mpeg"], ["m4a", "audio/mp4"], ["aac", "audio/aac"], ["ogg", "audio/ogg"], ["opus", "audio/ogg"], ["wav", "audio/wav"], ["weba", "audio/webm"],
  ["html", "text/html"],
]);

const MEDIA_AS: ReadonlyMap<string, string> = new Map([["jpg", "jpeg"], ["m4v", "mp4"], ["oga", "ogg"], ["htm", "html"]]);

// a submon's media files the app shows inline, by name
export const PICTURE = /\.(png|jpe?g|gif|webp|avif)$/i;

export const VIDEO = /\.(mp4|webm|mov)$/i;

export const STORED = /^[0-9a-f]{16}\.([a-z0-9]{1,10})$/;

const KINDED = new RegExp("^/(?:media|image)/(?:" + MON_ID + "/)?[0-9a-f]{16}\\.([a-z0-9]{1,10})$");

const OF_STORE = new RegExp("^/media/(?:" + MON_ID + "/)?[^/]+$");

export function media_kind(url: string): string | null {
  const m = KINDED.exec(url);
  return m === null ? null : ext_kind(m[1]);
}

export function ext_kind(ext: string): string | null {
  const type = MEDIA.get(ext);
  return type === undefined ? null : type === "text/html" ? "html" : type.split("/")[0];
}

export function store_file(url: string): boolean {
  return OF_STORE.test(url) && STORED.test(url.slice(url.lastIndexOf("/") + 1)) && media_kind(url) === null;
}

export function media_ext(file: string): string {
  const dot = file.lastIndexOf(".");
  const ext = dot < 0 ? "" : file.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
  return MEDIA_AS.get(ext) ?? ext;
}

export function size_show(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  const k = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024))));
  const n = bytes / 1024 ** k;
  return (k === 0 ? String(bytes) : n >= 100 ? n.toFixed(0) : n.toFixed(1)) + " " + units[k];
}

export const FIT    = 1568;

export const IMAGE  = 2 ** 20;

export const PIXELS = 2 ** 28;

export const HEAD   = 12;

export const IMAGES = "Images are png, jpeg, gif or webp.";

const MARKS: Array<[string, number, string]> = [
  ["image/png", 0, "\x89PNG"],
  ["image/jpeg", 0, "\xFF\xD8\xFF"],
  ["image/gif", 0, "GIF8"],
  ["image/webp", 8, "WEBP"],
];

export function image_kind(head: Uint8Array): string | null {
  const text = String.fromCharCode(...head.subarray(0, HEAD));
  return MARKS.find(([, at, mark]) => text.slice(at, at + mark.length) === mark)?.[0] ?? null;
}
