import * as path from "node:path";

const KEEPER = `
const [sock, name, over] = process.argv.slice(1);
const ended = { since: 1000, at: 3000, how: { $: "exit", code: 0 } };
require("node:net").createServer((s) => {
  const say = (msg) => s.write(JSON.stringify(msg) + "\\n");
  s.on("error", () => {});
  s.on("data", (chunk) => {
    const said = String(chunk);
    if (said.includes('"hello"')) {
      say({ $: "welcome", pid: 77 });
      over && say({ $: "end", left: true, end: ended });
    } else if (said.includes('"stop"')) {
      const by = /"by":"(\\w+)"/.exec(said)[1];
      say({ $: "end", left: true, end: { ...ended, ...(over ? {} : { how: { $: "stopped", by } }), unstopped: [name] } });
    }
  });
}).listen(sock);
`;

// the keeper of the command in dir, whose Stop ends all but the process of
// this name; over: its shell ended before
export function stuck(dir: string, name: string, over: boolean): Bun.Subprocess {
  return Bun.spawn(["bun", "-e", KEEPER, path.join(dir, "sock"), name, ...(over ? ["over"] : [])], { stdio: ["ignore", "ignore", "ignore"] });
}
