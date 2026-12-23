// Adaptorul DAP, în proces: un client minimal trimite mesajele pe care le-ar trimite VS Code.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { GenesisDebugSession } from "../src/debug.ts";

const INDEX = `📄(paper: "Krakoa", id: @KRK) {
    👤(agent: "Storm", id: @KRK_AGT_STORM, main: true) {
        📌(set: "HP", value: 12)
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "furtună") {
                📌(set: "HP", value: @SELF::@HP - 2)
                💬(to: @USER)
            }
        }
    }
    🧠(concept: "Patrula", id: @KRK_CON_PATRULA) {
        ➡️ 📌(set: "TURE", value: 1)
    }
}
`;

const lineOf = (text: string) =>
  INDEX.split("\n").findIndex((l) => l.includes(text)) + 1;

interface Message {
  type: "response" | "event";
  command?: string;
  event?: string;
  request_seq?: number;
  success?: boolean;
  body?: Record<string, unknown>;
}

/** Un client DAP: trimite cereri, așteaptă răspunsuri și evenimente. */
function client() {
  const toAdapter = new PassThrough();
  const fromAdapter = new PassThrough();
  const session = new GenesisDebugSession({ exitOnDisconnect: false });
  session.start(toAdapter, fromAdapter);
  const seen: Message[] = [];
  const waiters: {
    test: (m: Message) => boolean;
    resolve: (m: Message) => void;
  }[] = [];
  let buffer = Buffer.alloc(0);
  fromAdapter.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const head = buffer.indexOf("\r\n\r\n");
      if (head < 0) return;
      const length = Number(
        /Content-Length: (\d+)/.exec(buffer.subarray(0, head).toString())![1],
      );
      if (buffer.length < head + 4 + length) return;
      const msg = JSON.parse(
        buffer.subarray(head + 4, head + 4 + length).toString(),
      ) as Message;
      buffer = buffer.subarray(head + 4 + length);
      seen.push(msg);
      for (const w of [...waiters])
        if (w.test(msg)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(msg);
        }
    }
  });
  let seq = 0;
  const wait = (test: (m: Message) => boolean, from = 0) => {
    const old = seen.slice(from).find(test);
    return old
      ? Promise.resolve(old)
      : new Promise<Message>((resolve) => waiters.push({ test, resolve }));
  };
  const send = (command: string, args: object = {}) => {
    const id = ++seq;
    const json = JSON.stringify({
      seq: id,
      type: "request",
      command,
      arguments: args,
    });
    toAdapter.write(
      `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`,
    );
    return wait((m) => m.type === "response" && m.request_seq === id);
  };
  const stopped = (after: number) => wait((m) => m.event === "stopped", after);
  const output = (re: RegExp) =>
    wait((m) => m.event === "output" && re.test(String(m.body?.output)));
  return { send, stopped, output, seen };
}

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-dap-"));
  writeFileSync(join(dir, "index.kn"), INDEX);
  return dir;
}

describe("adaptorul de depanare (DAP)", () => {
  it("se oprește pe breakpoint: stiva, variabilele, evaluarea, apoi continuă", async () => {
    const dir = workspace();
    const file = join(dir, "index.kn");
    const c = client();
    await c.send("initialize", { adapterID: "genesis", linesStartAt1: true });
    const launch = c.send("launch", {
      workspace: dir,
      input: "vine furtună",
      matcher: "mock",
    });
    await c.send("setBreakpoints", {
      source: { path: file },
      breakpoints: [{ line: lineOf("value: @SELF::@HP - 2") }],
    });
    const mark = c.seen.length;
    await c.send("configurationDone");
    await launch;
    const stop = await c.stopped(mark);
    assert.equal(stop.body?.reason, "breakpoint");
    const trace = await c.send("stackTrace", { threadId: 1 });
    const frames = trace.body?.stackFrames as {
      id: number;
      name: string;
      line: number;
      source: { path: string };
    }[];
    assert.equal(frames[0]!.line, lineOf("value: @SELF::@HP - 2"));
    assert.equal(frames[0]!.source.path, file);
    assert.match(frames[1]!.name, /🔀 ramura 1\/1/);
    const scopes = await c.send("scopes", { frameId: frames[0]!.id });
    const list = scopes.body?.scopes as {
      name: string;
      variablesReference: number;
    }[];
    const state = list.find((s) => s.name.startsWith("Stare"))!;
    const vars = await c.send("variables", {
      variablesReference: state.variablesReference,
    });
    assert.deepEqual(vars.body?.variables, [
      { name: "HP", value: "12", variablesReference: 0 },
    ]);
    assert.ok(list.some((s) => s.name.startsWith("Fișa")));
    const hp = await c.send("evaluate", {
      expression: "@SELF::@HP + 1",
      frameId: frames[0]!.id,
      context: "watch",
    });
    assert.equal(hp.body?.result, "13");
    await c.send("continue", { threadId: 1 });
    await c.output(/👤 Storm → utilizator/);
    await c.send("disconnect");
  });

  it("/run @ID din Debug Console, cu step over", async () => {
    const dir = workspace();
    const c = client();
    await c.send("initialize", { adapterID: "genesis" });
    const launch = c.send("launch", { workspace: dir, matcher: "mock" });
    await c.send("setBreakpoints", {
      source: { path: join(dir, "index.kn") },
      breakpoints: [{ line: lineOf('set: "TURE"') }],
    });
    await c.send("configurationDone");
    await launch;
    await c.output(/Gata\./);
    const mark = c.seen.length;
    await c.send("evaluate", {
      expression: "/run @KRK_CON_PATRULA",
      context: "repl",
    });
    const stop = await c.stopped(mark);
    assert.equal(stop.body?.reason, "breakpoint");
    const busy = await c.send("evaluate", {
      expression: "salut",
      context: "repl",
    });
    assert.match(String(busy.body?.result), /o rulare e în curs/);
    await c.send("next", { threadId: 1 });
    await c.send("disconnect");
  });
});

describe("adaptorul pe port (debug-main)", () => {
  it("proba portului nu ia locul sesiunii", async () => {
    const { spawn } = await import("node:child_process");
    const { createConnection, createServer } = await import("node:net");
    const port = await new Promise<number>((resolve) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const p = (s.address() as { port: number }).port;
        s.close(() => resolve(p));
      });
    });
    const main = new URL("../src/debug-main.ts", import.meta.url).pathname;
    const child = spawn(process.execPath, [main, "--port", String(port)], {
      stdio: "ignore",
    });
    try {
      const connect = () =>
        new Promise<import("node:net").Socket | undefined>((resolve) => {
          const socket = createConnection(port, "127.0.0.1");
          socket.once("connect", () => resolve(socket));
          socket.once("error", () => resolve(undefined));
        });
      let probe;
      for (let i = 0; i < 100 && !probe; i++) {
        probe = await connect();
        if (!probe) await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(probe, "portul nu s-a deschis");
      probe.destroy(); // ca waitForPort din extensie
      const socket = await connect();
      assert.ok(socket, "după probă, portul trebuie să accepte sesiunea");
      const json = JSON.stringify({
        seq: 1,
        type: "request",
        command: "initialize",
        arguments: { adapterID: "genesis", pathFormat: "path" },
      });
      const reply = new Promise<string>((resolve) => {
        let buf = "";
        socket.on("data", (c) => {
          buf += c.toString();
          if (buf.includes('"command":"initialize"')) resolve(buf);
        });
      });
      socket.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`);
      assert.match(await reply, /"success":true/);
      socket.destroy();
    } finally {
      child.kill();
    }
  });
});
