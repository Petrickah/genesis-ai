// Adaptorul DAP, în proces: un client minimal trimite mesajele pe care le-ar trimite VS Code.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { describe, it } from "node:test";
import { GenesisDebugSession } from "../src/debug.ts";

const INDEX = `📄(paper: "Krakoa", id: @KRK) {
    👤(agent: "Storm", id: @KRK_AGT_STORM, main: true) {
        📌(set: "HP", value: 12)
        # poarta pe care o păzește
        📌(set: "GATE", value: @KRK_GATE)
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
    📦(asset: "Poarta Krakoa", id: @KRK_GATE) {
        📌(set: "OPEN", value: true)
    }
    👤(agent: "Kurt", id: @KRK_AGT_KURT) {
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "teleport") {
                💬(to: @USER)
            }
        }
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
    wait(
      (m) =>
        m.event === "output" &&
        // fără culorile consolei (chalk)
        re.test(stripVTControlCharacters(String(m.body?.output))),
    );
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
    const shown = vars.body?.variables as {
      name: string;
      value: string;
      variablesReference: number;
      declarationLocationReference?: number;
    }[];
    assert.deepEqual(
      shown.map((v) => [v.name, v.value]),
      [
        ["HP", "12"],
        ["GATE", "@KRK_GATE (Poarta Krakoa)"],
      ],
    );
    // unde e declarată HP: rândul 📌 din fișier
    const loc = await c.send("locations", {
      locationReference: shown[0]!.declarationLocationReference,
    });
    assert.equal(loc.body?.line, lineOf('set: "HP"'));
    assert.equal((loc.body?.source as { path: string }).path, file);
    // o referință se desface în entitate: unde e, starea ei, fișa
    const gate = await c.send("variables", {
      variablesReference: shown[1]!.variablesReference,
    });
    const inside = gate.body?.variables as { name: string; value: string }[];
    assert.match(inside[0]!.value, /📦\(asset: "Poarta Krakoa".*index\.kn:\d+/);
    assert.ok(inside.some((v) => /OPEN/.test(v.name)));
    // fișa: rândul cu declarația (fără comentariul de deasupra) și detaliile la deschidere
    const sheet = list.find((s) => s.name.startsWith("Fișa"))!;
    const rows = (
      await c.send("variables", {
        variablesReference: sheet.variablesReference,
      })
    ).body?.variables as {
      name: string;
      value: string;
      variablesReference: number;
    }[];
    const gateRow = rows.find((r) => r.name.includes('set: "GATE"'))!;
    assert.match(
      gateRow.name,
      new RegExp(`^rând ${lineOf('set: "GATE"')} · 📌`),
    );
    const details = (
      await c.send("variables", {
        variablesReference: gateRow.variablesReference,
      })
    ).body?.variables as { name: string; value: string }[];
    assert.deepEqual(
      details.map((d) => d.name),
      ["declarat", "text", "@KRK_GATE"],
    );
    // un watch pe o referință: entitatea, nu doar id-ul
    const watch = await c.send("evaluate", {
      expression: "@GATE",
      frameId: frames[0]!.id,
      context: "watch",
    });
    assert.equal(watch.body?.result, "@KRK_GATE (Poarta Krakoa)");
    assert.ok(Number(watch.body?.variablesReference) > 0);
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
    await c.output(/Debug Console e consola genesis/);
    // comenzile consolei merg la fel ca în terminal
    await c.send("evaluate", {
      expression: "/explică @KRK_GATE",
      context: "repl",
    });
    await c.output(/Poarta Krakoa/);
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

describe("adaptorul: ținte și breakpoints", () => {
  it("envFile suprascrie .env-ul workspace-ului; unul lipsă e o eroare", async () => {
    const dir = workspace();
    writeFileSync(join(dir, ".env"), "GENESIS_TEST_DEBUG_ENV=workspace\n");
    writeFileSync(join(dir, "live.env"), "GENESIS_TEST_DEBUG_ENV=live\n");
    try {
      const c = client();
      await c.send("initialize", { adapterID: "genesis" });
      const launch = c.send("launch", {
        workspace: dir,
        envFile: "live.env",
        matcher: "mock",
      });
      await c.send("configurationDone");
      assert.equal((await launch).success, true);
      assert.equal(process.env.GENESIS_TEST_DEBUG_ENV, "live");
      await c.send("disconnect");
      const d = client();
      await d.send("initialize", { adapterID: "genesis" });
      const missing = await d.send("launch", {
        workspace: dir,
        envFile: "nu-exista.env",
      });
      assert.equal(missing.success, false);
      await d.send("disconnect");
    } finally {
      delete process.env.GENESIS_TEST_DEBUG_ENV;
    }
  });

  it("un clasificator de decizie apare cu numele lui la pornire", async () => {
    const dir = workspace();
    writeFileSync(
      join(dir, "triage.env"),
      "GENESIS_TRIAGE_DECISIONS=acme/judge\nOPENROUTER_API_KEY=sk-test\n",
    );
    const saved = {
      decisions: process.env.GENESIS_TRIAGE_DECISIONS,
      key: process.env.OPENROUTER_API_KEY,
    };
    try {
      const c = client();
      await c.send("initialize", { adapterID: "genesis" });
      const launch = c.send("launch", {
        workspace: dir,
        envFile: "triage.env",
      });
      await c.send("configurationDone");
      await launch;
      await c.output(/clasificator ≈: decisions · acme\/judge/);
      await c.send("disconnect");
    } finally {
      for (const [k, v] of [
        ["GENESIS_TRIAGE_DECISIONS", saved.decisions],
        ["OPENROUTER_API_KEY", saved.key],
      ] as const)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  });

  it("un breakpoint pe o declarație e neverificat; unul pe un pas, verificat", async () => {
    const dir = workspace();
    const c = client();
    await c.send("initialize", { adapterID: "genesis" });
    const launch = c.send("launch", { workspace: dir, matcher: "mock" });
    await c.send("configurationDone");
    await launch;
    await c.output(/Debug Console e consola genesis/);
    const set = await c.send("setBreakpoints", {
      source: { path: join(dir, "index.kn") },
      breakpoints: [
        { line: lineOf('set: "HP"') },
        { line: lineOf('set: "TURE"') },
      ],
    });
    const bps = set.body?.breakpoints as {
      verified: boolean;
      message?: string;
    }[];
    assert.equal(bps[0]!.verified, false);
    assert.match(bps[0]!.message!, /Declarație/);
    assert.equal(bps[1]!.verified, true);
    await c.send("disconnect");
  });

  it("un agent ca țintă primește inputul ca mesaj (🔀 on INPUT)", async () => {
    const dir = workspace();
    const c = client();
    await c.send("initialize", { adapterID: "genesis" });
    const launch = c.send("launch", {
      workspace: dir,
      run: "@KRK_AGT_KURT",
      input: "teleportează-te",
      matcher: "mock",
    });
    await c.send("setBreakpoints", {
      source: { path: join(dir, "index.kn") },
      // 💬-ul lui Kurt: ultimul din fișier
      breakpoints: [
        {
          line:
            INDEX.split("\n").findLastIndex((l) =>
              l.includes("💬(to: @USER)"),
            ) + 1,
        },
      ],
    });
    const mark = c.seen.length;
    await c.send("configurationDone");
    await launch;
    const stop = await c.stopped(mark);
    assert.equal(stop.body?.reason, "breakpoint");
    await c.send("continue", { threadId: 1 });
    await c.output(/Kurt/);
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
