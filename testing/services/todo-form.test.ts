import { expect, test } from "bun:test";
import { folder, mon, Program } from "../todo-program.ts";

const json = ({ text }: { text: string }): unknown => JSON.parse(text);
const add = (p: Program, ...items: object[]) => p.call("list", { action: "add", items });

test("the user's edit writes only what they changed, also of a task done, and gives back what the mon changed of it since", async () => {
  const p = await new Program(folder()).start([mon("ann")]);
  await add(p, { text: "Refund mails", note: "In two languages.", topic: "Mails" });
  const was = { text: "Refund mails", note: "In two languages.", topic: "Mails" };
  await p.call("list", { action: "update", items: [{ id: 1, topic: "Post", state: "done" }] });
  expect(json(await p.call("write", { id: 1, was, now: { ...was, note: "In three languages." } }))).toMatchObject({ stands: { text: "Refund mails", note: "In three languages.", topic: "Post" } });
  const whole = async () => json(await p.call("whole", { id: 1 }));
  expect(await whole()).toMatchObject({ state: "done", text: "Refund mails", note: "In three languages.", topic: "Post" });
  expect(json(await p.call("write", { id: 1, was, now: { ...was, topic: "Letters" } }))).toEqual({ meanwhile: { topic: "Post" } });
  expect(await whole()).toMatchObject({ topic: "Post" });
  await p.kill();
});

test("a mon that writes over the user's words is told them first, and they stay till it has read them, also after a restart", async () => {
  const dir = folder();
  const p = await new Program(dir).start([mon("ann")]);
  await add(p, { text: "Refund mails" });
  const was = { text: "Refund mails", note: "", topic: "" };
  await p.call("write", { id: 1, was, now: { ...was, note: "Not to guests of last year." } });
  await p.kill();
  const again = await new Program(dir).start([mon("ann")]);
  const over = { action: "update", items: [{ id: 1, note: "All guests." }] };
  const no = await again.call("list", over);
  expect(no).toMatchObject({ fail: true });
  expect(no.text).toContain("Not to guests of last year.");
  expect(json(await again.call("whole", { id: 1 }))).toMatchObject({ note: "Not to guests of last year." });
  expect(await again.call("list", over)).toMatchObject({ fail: false });
  expect(json(await again.call("whole", { id: 1 }))).toMatchObject({ note: "All guests." });
  await again.kill();
});

test("the topics are those the list's tasks have now, the last used first, and says which only its history has", async () => {
  const p = await new Program(folder()).start([mon("ann"), mon("bob")]);
  await add(p, { text: "One", topic: "Office" }, { text: "Two", topic: "Garden" });
  await add(p, { text: "Three", topic: "Old house", state: "done" });
  await p.call("list", { action: "add", items: [{ text: "Hers", topic: "Boats" }] }, { mon: "bob" });
  await Bun.sleep(5);
  await p.call("change", { action: "add", items: [{ text: "Four", topic: "OFFICE " }] });
  expect(json(await p.call("topics", {}))).toEqual([{ name: "Office" }, { name: "Old house", past: true }, { name: "Garden" }]);
  await p.call("change", { action: "remove", ids: [2] });
  expect(json(await p.call("topics", {}))).toEqual([{ name: "Office" }, { name: "Old house", past: true }]);
  await p.kill();
});

test("a task with a long title from before gives back the details its mon changed since, also when the user wrote only a title", async () => {
  const dir = folder();
  const long = "Refund mails go out in Dutch only, also to guests who booked in English. Send them in the language of the booking.";
  await Bun.write(dir + "/mon-ann.json", JSON.stringify({ mon: "ann", next: 2, items: [{ id: 1, text: long, topic: null, state: "open", note: "Old details." }], took: null }));
  const p = await new Program(dir).start([mon("ann")]);
  const was = { text: "Refund mails go out in Dutch only, also to guests who booked in English.", note: long + "\n\nOld details.", topic: "" };
  await p.call("list", { action: "update", items: [{ id: 1, note: "The mon's new details." }] });
  const now = { ...was, text: "Refund mails" };
  const theirs = long + "\n\nThe mon's new details.";
  expect(json(await p.call("write", { id: 1, was, now }))).toEqual({ meanwhile: { note: theirs } });
  expect(json(await p.call("write", { id: 1, was: { ...was, note: theirs }, now: { ...now, note: theirs } }))).toMatchObject({ stands: { text: "Refund mails", note: theirs, topic: "" } });
  await p.kill();
});

test("details written on a task with a long title from before are no conflict over a title the user left alone, as its mon sets it waiting meanwhile", async () => {
  const dir = folder();
  const first = "Refund mails go out in Dutch only, also to guests who booked in English.";
  const long = first + " Send them in the language of the booking.";
  await Bun.write(dir + "/mon-ann.json", JSON.stringify({ mon: "ann", next: 2, items: [{ id: 1, text: long, topic: null, state: "open" }], took: null }));
  const p = await new Program(dir).start([mon("ann")]);
  const was = { text: first, note: long, topic: "" };
  expect(await p.call("list", { action: "update", items: [{ id: 1, state: "waiting" }] })).toMatchObject({ fail: false });
  const note = long + "\n\nNot to guests of last year.";
  expect(json(await p.call("write", { id: 1, was, now: { ...was, note } }))).not.toHaveProperty("meanwhile");
  expect(json(await p.call("whole", { id: 1 }))).toMatchObject({ text: first, note, state: "waiting" });
  await p.kill();
});

test("a save sent again, its answer lost, is no conflict with itself: of an old question's title and details, and of a topic typed with other capitals", async () => {
  const dir = folder();
  const long = "Refund mails go out in Dutch only, also to guests who booked in English. Send them in the language of the booking?";
  await Bun.write(dir + "/mon-ann.json", JSON.stringify({ mon: "ann", next: 3, items: [{ id: 1, text: long, topic: null, state: "waiting", since: 5 }, { id: 2, text: "Post", topic: "Mails", state: "open" }], took: null }));
  const p = await new Program(dir).start([mon("ann")]);
  const was = { text: "", note: long, topic: "" };
  const now = { text: "Refund mails", note: long + "\n\nNot to guests of last year.", topic: "mails" };
  const stands = { stands: { text: "Refund mails", note: "Not to guests of last year.", topic: "Mails" } };
  expect(json(await p.call("write", { id: 1, was, now }))).toMatchObject(stands);
  expect(json(await p.call("write", { id: 1, was, now }))).toMatchObject(stands);
  const more = { ...now, note: now.note + " Nor of 2024." };
  expect(json(await p.call("write", { id: 1, was, now: more, unanswered: [now] }))).toMatchObject({ stands: { note: "Not to guests of last year. Nor of 2024." } });
  await p.call("list", { action: "show", id: 1 });
  await p.call("list", { action: "update", items: [{ id: 1, note: "Ask the office." }] });
  expect(json(await p.call("write", { id: 1, was, now, unanswered: [more] }))).toEqual({ meanwhile: { note: "Ask the office." } });
  await p.kill();
});

test("a save whose answer is lost hides nothing its mon changed: of an old question titled so, the details typed since are saved, or stand against its mon's", async () => {
  const long = "Refund mails go out in Dutch only, also to guests who booked in English. Send them in the language of the booking?";
  const was = { text: "", note: long, topic: "" };
  const titled = { ...was, text: "Refund mails" };
  const now = { ...titled, note: long + "\n\nNot to guests of last year." };
  for (const theirs of [null, "Ask the office."]) {
    const dir = folder();
    await Bun.write(dir + "/mon-ann.json", JSON.stringify({ mon: "ann", next: 2, items: [{ id: 1, text: long, topic: null, state: "waiting", since: 5 }], took: null }));
    const p = await new Program(dir).start([mon("ann")]);
    await p.call("write", { id: 1, was, now: titled });
    await p.call("list", { action: "show", id: 1 });
    theirs !== null && expect(await p.call("list", { action: "update", items: [{ id: 1, note: theirs }] })).toMatchObject({ fail: false });
    expect(json(await p.call("write", { id: 1, was, now, unanswered: [titled] }))).toMatchObject(theirs === null ? { stands: { note: "Not to guests of last year." } } : { meanwhile: { note: theirs } });
    await p.kill();
  }
});

test("an old question's title from its mon stands against the user's, also after a save of only its topic whose answer was lost", async () => {
  const dir = folder();
  const long = "Refund mails go out in Dutch only, also to guests who booked in English. Send them in the language of the booking?";
  await Bun.write(dir + "/mon-ann.json", JSON.stringify({ mon: "ann", next: 2, items: [{ id: 1, text: long, topic: null, state: "waiting", since: 5 }], took: null }));
  const p = await new Program(dir).start([mon("ann")]);
  const was = { text: "", note: long, topic: "" };
  const now = { ...was, topic: "Mails" };
  await p.call("write", { id: 1, was, now });
  await p.call("list", { action: "update", items: [{ id: 1, text: "Refunds in the guest's language" }] });
  expect(json(await p.call("write", { id: 1, was, now: { ...now, text: "Refund mails" }, unanswered: [now] }))).toMatchObject({ meanwhile: { text: "Refunds in the guest's language" } });
  await p.kill();
});
