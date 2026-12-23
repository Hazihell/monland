import type { FromExtension, ToExtension } from "../../protocol/extension.ts";
import { masked } from "./secrets.ts";

type Request = Extract<FromExtension, { $: "card" | "uncard" | "tell" | "save" | "read" }>;
type NoId<T> = T extends unknown ? Omit<T, "id"> : never;

type Answer = Extract<ToExtension, { $: "answer" }>;

const WAITS = new Map<string, (answer: Answer) => void>();

export function send(msg: FromExtension): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

export function request(msg: NoId<Request>): Promise<Answer> {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<Answer>();
  WAITS.set(id, resolve);
  send({ id, ...msg });
  return promise;
}

export function answered(answer: Answer): void {
  WAITS.get(answer.id)?.(answer);
  WAITS.delete(answer.id);
}

export function log(text: string): void {
  console.error(masked(text));
}
