import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Browser } from "../browsing.ts";
import { until } from "../rig.ts";

type Store = { search: string; list: string; first: string; price: string };
type Said = { text: string; fail: boolean };
type Step = { addon: [tool: string, input: Record<string, unknown>]; ab: string; has: string };
type Task = { name: string; steps: Step[] };

const PORT = "9471";
const [PROGRAM, COMMAND, STORE, ROUNDS = "3"] = process.argv.slice(2);
if (process.argv.length < 5) {
  throw new Error("bun testing/bench/browser.ts <a Chromium's program> <a command such as agent-browser, on the browser at $CDP_PORT> <a store's JSON: search (its address), and the scripts list (ten products with prices), first (a product's address), price> [rounds]");
}
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "bench-"));
const FILES = path.join(DIR, "mine");
const DOWN = path.join(DIR, "down");
const REPORT = path.join(FILES, "report.txt");

const html = (body: string) => new Response("<!doctype html><title>Bench</title><meta name=viewport content='width=device-width'><style>body{font:16px sans-serif}</style>" + body, { headers: { "content-type": "text/html" } });

const LATE = "[...document.querySelectorAll('.card')].slice(0, 10).map((c) => c.querySelector('h2').textContent + ' | ' + c.querySelector('b').textContent).join('\\n')";

const site = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  fetch: async (req) => {
    const { pathname } = new URL(req.url);
    switch (pathname) {
      case "/late": return html("<h1>Lamps</h1><div id=all>Loading</div><script>setTimeout(()=>all.innerHTML=Array.from({length:40},(_,k)=>'<div class=card><h2>Lamp '+(k+1)+'</h2><p>Three sizes, two colours</p><b>R$ '+(k+19)+',90</b></div>').join(''),1200)</script>");
      case "/form": return html("<h1>Contact</h1><form method=post action=/sent><label>Name <input name=name></label><label>City <input name=city></label><label>Subject <input name=subject></label><button>Send</button></form>");
      case "/sent": return html("<h1>Thank you, " + (new URLSearchParams(await req.text()).get("name") ?? "") + "</h1>");
      case "/steps": return html("<h1 id=h></h1><p id=p></p><button id=b></button><script>const s=[['Cart','Two lamps','To delivery'],['Delivery','By Friday','To payment'],['Payment','On delivery','To review'],['Review','R$ 58,80','Place order'],['Placed','Order 1001','See order'],['Order 1001','On its way','Home']];let k=0;const put=()=>{[h.textContent,p.textContent,b.textContent]=s[k]};b.onclick=()=>{k++;put();k===4&&console.error('no analytics key')};put()</script>");
      case "/files": return html("<h1>Papers</h1><label>Paper <input type=file onchange=\"n.textContent=this.files[0].name+' received'\"></label><p id=n></p><a href=/paper.csv download>Report</a>");
      case "/paper.csv": return new Response("a,b\n1,2\n", { headers: { "content-disposition": "attachment; filename=paper.csv" } });
      default: return new Response(null, { status: 404 });
    }
  },
});
const AT = "http://127.0.0.1:" + site.port;

const quoted = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";
const reads = (url: string, script: string, has: string, first = "") => ({ addon: ["open", { url, script }], ab: "ab open " + quoted(url) + " && " + first + "ab eval " + quoted(script), has }) satisfies Step;
const clicks = (words: string, has: string) => ({ addon: ["click", { on: words }], ab: "ab find role button click --name " + quoted(words) + " && ab get text body", has }) satisfies Step;

const TASKS = (store: Store, product: string): Task[] => [
  { name: "10 products with prices from a store's search", steps: [reads(store.search, store.list, "R$")] },
  { name: "one price from a product's page", steps: [reads(product, store.price, "R$")] },
  { name: "10 products from a page that fills in after 1.2 s", steps: [reads(AT + "/late", LATE, "Lamp 10 | R$ 28,90", "ab wait .card && ")] },
  { name: "a form of three fields, found, filled in and sent", steps: [
    { addon: ["open", { url: AT + "/form", script: "document.forms[0].innerText" }], ab: "ab open " + AT + "/form && ab snapshot -i", has: "Subject" },
    { addon: ["type", { fields: { Name: "Ann Example", City: "Recife", Subject: "Do you ship lamps?" }, key: "Enter" }], ab: "ab find label Name fill 'Ann Example' && ab find label City fill Recife && ab find label Subject fill 'Do you ship lamps?' && ab press Enter && ab get text body", has: "Thank you, Ann Example" },
  ] },
  { name: "five steps through a local app at 390 px, then its console errors", steps: [
    { addon: ["open", { url: AT + "/steps", width: 390 }], ab: "ab console --clear && ab set viewport 390 844 && ab open " + AT + "/steps", has: "" },
    clicks("To delivery", "By Friday"), clicks("To payment", "On delivery"), clicks("To review", "R$ 58,80"), clicks("Place order", "Order 1001"), clicks("See order", "On its way"),
    { addon: ["read", { errors: true }], ab: "ab console; ab errors", has: "no analytics key" },
  ] },
  { name: "an upload and a download", steps: [
    { addon: ["open", { url: AT + "/files" }], ab: "ab open " + AT + "/files", has: "" },
    { addon: ["click", { on: "Paper", files: [REPORT] }], ab: "ab upload 'input[type=file]' " + REPORT + " && ab get text '#n'", has: "report.txt received" },
    { addon: ["click", { on: "Report" }], ab: "ab click 'a[download]' && until ls " + DOWN + "/*.csv; do sleep 0.1; done 2>/dev/null; rm " + DOWN + "/*.csv", has: "paper" },
  ] },
];

function unshared_memory(mark: string, root: number): number {
  const all = fs.readdirSync("/proc").filter((pid) => /^\d+$/.test(pid)).flatMap((pid) => {
    try {
      const status = fs.readFileSync("/proc/" + pid + "/status", "utf8");
      const of = (key: string) => Number(new RegExp("^" + key + ":\\s+(\\d+)", "m").exec(status)?.[1] ?? 0);
      let env = "";
      try {
        env = fs.readFileSync("/proc/" + pid + "/environ", "utf8");
      } catch {}
      return [{ pid: Number(pid), parent: of("PPid"), own: of("RssAnon"), ours: Number(pid) === root || env.includes("BENCH_ARM=" + mark) }];
    } catch {
      return [];
    }
  });
  const under = new Set(all.filter((p) => p.ours).map((p) => p.pid));
  for (let size = -1; size !== under.size;) {
    size = under.size;
    all.forEach((p) => under.has(p.parent) && under.add(p.pid));
  }
  return Math.round(all.filter((p) => under.has(p.pid)).reduce((sum, p) => sum + p.own, 0) / 1024);
}

async function command(line: string): Promise<Said> {
  const p = Bun.spawn(["bash", "-c", "ab() { " + quoted(COMMAND) + " \"$@\"; }; " + line], { env: { ...process.env, ...AB_ENV }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 30e3 });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { text: out + err, fail: await p.exited !== 0 };
}

const AB_ENV = { HOME: path.join(DIR, "ab"), AGENT_BROWSER_SOCKET_DIR: path.join(DIR, "s"), CDP_PORT: PORT, MONLAND_MON: "bench", BENCH_ARM: "ab" };
[AB_ENV.HOME, AB_ENV.AGENT_BROWSER_SOCKET_DIR, FILES, DOWN, path.join(DIR, "addon")].forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
fs.writeFileSync(REPORT, "a paper");

const screen = Bun.spawn(["Xvfb", "-displayfd", "1", "-screen", "0", "1280x900x24", "-nolisten", "tcp", "-nolisten", "unix"], { stdout: "pipe", stderr: "ignore" });
const display = ":" + new TextDecoder().decode((await screen.stdout.getReader().read()).value).trim();
fs.mkdirSync(path.join(DIR, "profile", "Default"), { recursive: true });
fs.writeFileSync(path.join(DIR, "profile", "Default", "Preferences"), JSON.stringify({ download: { default_directory: DOWN, prompt_for_download: false } }));
const other = Bun.spawn([PROGRAM, "--user-data-dir=" + path.join(DIR, "profile"), "--remote-debugging-port=" + PORT, "--password-store=basic", "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--disable-breakpad", "--ozone-platform=x11", "about:blank"], { env: { ...process.env, HOME: AB_ENV.HOME, DISPLAY: display }, stdout: "ignore", stderr: "ignore" });
await until("the other browser", async () => (await fetch("http://127.0.0.1:" + PORT + "/json/version")).ok);

const addon = await Browser.up({ dir: path.join(DIR, "addon"), settings: { program: PROGRAM }, env: { BENCH_ARM: "addon" } });
const call = (tool: string, input: Record<string, unknown>): Promise<Said> => addon.call(tool, input, "bench", undefined, [FILES]);
const memories = () => ({ addon: unshared_memory("addon", addon.p.pid), ab: unshared_memory("ab", other.pid) });
const idle = memories();

const parsed: unknown = JSON.parse(fs.readFileSync(STORE, "utf8"));
const store = parsed as Store;
const began = performance.now();
const { text: found } = await call("open", { url: store.search, script: store.first });
const product = /https:\/\/\S+/.exec(found.split("\n").slice(2).join("\n"))?.[0] ?? "";
console.log("the addon's first page, its browser started for it: " + Math.round(performance.now() - began) + " ms\nproduct: " + product);
await command("ab open " + AT + "/form");

type Row = { name: string; calls: number; chars: { addon: number; ab: number }; ms: { addon: number[]; ab: number[] } };
const rows: Row[] = TASKS(store, product).map(({ name, steps }) => ({ name, calls: steps.length, chars: { addon: 0, ab: 0 }, ms: { addon: [], ab: [] } }));
for (let round = 0; round < Number(ROUNDS); round++) {
  for (const [k, { name, steps }] of TASKS(store, product).entries()) {
    for (const arm of round % 2 === 0 ? ["addon", "ab"] as const : ["ab", "addon"] as const) {
      let [chars, ms] = [0, 0];
      for (const step of steps) {
        const from = performance.now();
        const { text, fail } = arm === "addon" ? await call(...step.addon) : await command(step.ab);
        ms += performance.now() - from;
        chars += text.length;
        if (fail || !text.includes(step.has)) {
          console.log("NOT DONE by " + arm + ", " + name + ", " + JSON.stringify(arm === "addon" ? step.addon : step.ab) + ":\n" + text.slice(0, 1500));
        }
        process.env.SHOW === undefined || console.log("--- " + arm + "\n" + text);
      }
      rows[k].chars[arm] = Math.max(rows[k].chars[arm], chars);
      rows[k].ms[arm].push(Math.round(ms));
    }
  }
}
const used = memories();
const middle = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)];
console.log("\n| Task | Calls, each | Characters: addon | command | Time: addon | command | |\n|---|---|---|---|---|---|---|");
for (const { name, calls, chars, ms } of rows) {
  console.log("| " + [name, calls, chars.addon, chars.ab, middle(ms.addon) + " ms (" + ms.addon.join(", ") + ")", middle(ms.ab) + " ms (" + ms.ab.join(", ") + ")", Math.round(100 * middle(ms.addon) / middle(ms.ab)) + "%"].join(" | ") + " |");
}
const total = (arm: "addon" | "ab") => rows.reduce((sum, { ms }) => sum + middle(ms[arm]), 0);
console.log("| All, medians added up | | | | " + total("addon") + " ms | " + total("ab") + " ms | " + Math.round(100 * total("addon") / total("ab")) + "% |");
console.log("\nMemory in use, one tab: addon " + used.addon + " MB, command's browser " + used.ab + " MB. Before a page is asked for: " + idle.addon + " MB, " + idle.ab + " MB.");

await addon.down();
await command("ab close");
other.kill();
await other.exited;
screen.kill();
await site.stop(true);
fs.rmSync(DIR, { recursive: true, force: true });
process.exit(0);
