// Debugger-ul, fără VS Code: breakpoints, pași prin arbore, variabile, fișa și promptul.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DebugController,
  loadWorkspace,
  MockProvider,
  Runtime,
  type DebugFrame,
  type LlmProvider,
  type StopReason,
} from "../src/index.ts";

const INDEX = `📄(paper: "Krakoa", id: @KRK) {
    📑(fragment: "Furtuna", id: @KRK_FRG_FURTUNA) {
        ➡️ 📌(set: "VANT", value: 3)
        ➡️ 📌(set: "PLOAIE", value: true)
    }
    👤(template: "Krakoan", id: @KRK_TPL) {
        🧩(stance: "Calm") [ "Liniștită." ]
        🧩(stance: "Loială") [ "Față de Krakoa." ]
    }
    👤(agent: "Storm", id: @KRK_AGT_STORM, main: true) {
        🔗(type: "Inheritance") [ @KRK_TPL ]
        🧩(stance: "Calm") [ "Ochiul uraganului." ]
        🧩(mood: "x")
        ⚖️(intent: "Secret", prompt: false) [ "Nu se spune." ]
        📌(set: "HP", value: 12)
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "furtună") {
                ➡️ @KRK_FRG_FURTUNA
                📌(set: "HP", value: @SELF::@HP - 2)
                💬(to: @USER)
            }
            ⚓️ { 💬(to: @USER) { 📂[ "Liniște." ] } }
        }
    }
}
`;

/** Rândul (de la 1) pe care apare textul în index.kn. */
const lineOf = (text: string) =>
  INDEX.split("\n").findIndex((l) => l.includes(text)) + 1;

async function setup(
  opts: { stopOnEntry?: boolean; matcher?: LlmProvider } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "genesis-debug-"));
  const file = join(dir, "index.kn");
  writeFileSync(file, INDEX);
  const ws = await loadWorkspace(dir);
  const dbg = new DebugController(opts);
  const llm = new MockProvider();
  const rt = new Runtime(ws, {
    llm,
    defaultModel: "t",
    debug: dbg,
    ...(opts.matcher && { matcher: opts.matcher }),
  });
  dbg.evaluate = (text, frame) => rt.debugEval(text, frame);
  /** Opririle, pe rând: fiecare primește cadrul și spune ce face mai departe. */
  const stops: { frame: DebugFrame; reason: StopReason; stack: string[] }[] =
    [];
  const script: ((frame: DebugFrame) => void | Promise<void>)[] = [];
  dbg.onStop = (frame, reason) => {
    stops.push({ frame, reason, stack: dbg.frames.map((f) => f.label) });
    const next = script.shift();
    void Promise.resolve(next?.(frame)).then(() => {
      if (!next) dbg.continue();
    });
  };
  return { ws, rt, dbg, file, llm, stops, script };
}

/** Rândul cu `💬(to: @USER)` din ramura cu furtună (fără text fix). */
const SAY =
  INDEX.split("\n").findIndex((l) => l.trim() === "💬(to: @USER)") + 1;

describe("debugger-ul KN", () => {
  it("un breakpoint pe un pas se oprește acolo, cu stiva prin arbore", async () => {
    const { rt, dbg, file, stops, script, ws } = await setup();
    dbg.breakpoints.set(file, [{ line: lineOf("value: @SELF::@HP - 2") }]);
    let hp: unknown;
    script.push(async (frame) => {
      hp = await rt.debugEval("@SELF::@HP", frame);
      dbg.continue();
    });
    await rt.input(ws.findAgent("Storm")!, "vine furtună");
    assert.equal(stops.length, 1);
    assert.equal(stops[0]!.reason, "breakpoint");
    assert.equal(stops[0]!.frame.line, lineOf("value: @SELF::@HP - 2"));
    assert.equal(hp, 12);
    const stack = stops[0]!.stack;
    assert.match(stack.at(-2)!, /🔀 ramura 1\/2/);
    assert.match(stack.at(-1)!, /📌\(set: "HP"/);
  });

  it("step into intră în fragment, step out iese, step over trece peste", async () => {
    const { rt, dbg, file, stops, script, ws } = await setup();
    dbg.breakpoints.set(file, [{ line: lineOf("➡️ @KRK_FRG_FURTUNA") }]);
    script.push(
      () => dbg.stepIn(),
      () => dbg.stepOut(),
      () => dbg.next(),
      () => dbg.continue(),
    );
    await rt.input(ws.findAgent("Storm")!, "vine furtună");
    const lines = stops.map((s) => s.frame.line);
    assert.deepEqual(lines, [
      lineOf("➡️ @KRK_FRG_FURTUNA"),
      lineOf('set: "VANT"'),
      lineOf("value: @SELF::@HP - 2"),
      SAY,
    ]);
    assert.ok(stops[1]!.frame.depth > stops[0]!.frame.depth);
    assert.equal(stops[2]!.frame.depth, stops[0]!.frame.depth);
  });

  it("step into pe 💬 arată promptul exact care pleacă la LLM", async () => {
    const { rt, dbg, file, stops, script, ws, llm } = await setup();
    dbg.breakpoints.set(file, [{ line: SAY }]);
    let scopes: ReturnType<Runtime["debugScopes"]> = [];
    let sent = "";
    const complete = llm.complete.bind(llm);
    llm.complete = async (req) => {
      sent = req.messages[0]!.content;
      return complete(req);
    };
    script.push(
      () => dbg.stepIn(),
      (frame) => {
        scopes = rt.debugScopes(frame);
        dbg.continue();
      },
    );
    await rt.input(ws.findAgent("Storm")!, "vine furtună");
    assert.equal(stops[1]!.frame.kind, "prompt");
    const prompt = scopes.find((s) => s.name === "Prompt")!;
    assert.equal(prompt.variables[0]!.value, sent);
    assert.match(sent, /Ochiul uraganului/);
  });

  it("fișa: ce intră, ce e înlocuit, ascuns sau nu intră — textul e cel din prompt", async () => {
    const { rt, dbg, file, script, ws, llm } = await setup();
    dbg.breakpoints.set(file, [{ line: SAY }]);
    let sheet: { name: string; value: string }[] = [];
    let sent = "";
    const complete = llm.complete.bind(llm);
    llm.complete = async (req) => {
      sent = req.messages[0]!.content;
      return complete(req);
    };
    script.push((frame) => {
      sheet = rt
        .debugScopes(frame)
        .find((s) => s.name.startsWith("Fișa"))!.variables;
      dbg.continue();
    });
    await rt.input(ws.findAgent("Storm")!, "vine furtună");
    const value = (needle: string) =>
      sheet.find((v) => v.name.includes(needle))!.value;
    assert.match(value("Față de Krakoa"), /^intră: /);
    assert.match(value("Liniștită"), /înlocuit de rândul/);
    assert.match(value('intent: "Secret"'), /ascuns/);
    assert.match(value('set: "HP"'), /variabilă/);
    assert.match(value("🔀"), /regulă/);
    for (const v of sheet.filter((x) => x.value.startsWith("intră: ")))
      for (const line of v.value.slice("intră: ".length).split("\n"))
        assert.ok(sent.includes(line), `«${line}» nu e în prompt`);
  });

  it("un breakpoint condițional și un logpoint", async () => {
    const { rt, dbg, file, stops, ws } = await setup();
    const logs: string[] = [];
    dbg.onLog = (line) => {
      if (line.startsWith("HP=")) logs.push(line);
    };
    dbg.breakpoints.set(file, [
      { line: lineOf('set: "VANT"'), logMessage: "HP={@KRK_AGT_STORM::@HP}" },
      { line: lineOf("value: @SELF::@HP - 2"), condition: "@SELF::@HP < 12" },
    ]);
    await rt.input(ws.findAgent("Storm")!, "vine furtună");
    assert.equal(stops.length, 0);
    assert.deepEqual(logs, ["HP=12"]);
    await rt.input(ws.findAgent("Storm")!, "iar furtună");
    assert.equal(stops.length, 1);
  });

  it("ramura aleasă de 🔀 are locul ei; @INPUT al unui /run cu text", async () => {
    const { rt, dbg, file, stops, script, ws } = await setup();
    dbg.breakpoints.set(file, [
      { line: lineOf('⚓️(condition: @INPUT ~ "furtună")') },
    ]);
    let input: unknown;
    script.push(async (frame) => {
      input = await rt.debugEval("@INPUT", frame);
      dbg.continue();
    });
    await rt.run(ws.findAgent("Storm")!, "vine furtună");
    await rt.input(ws.findAgent("Storm")!, "vine furtună");
    assert.equal(stops.length, 1);
    assert.equal(stops[0]!.frame.kind, "branch");
    assert.equal(input, "vine furtună");
  });

  it("≈ îl judecă clasificatorul, chatul rămâne pe mock", async () => {
    const calls: string[] = [];
    const matcher: LlmProvider = {
      name: "matcher",
      async complete(req) {
        calls.push(req.purpose ?? "");
        return new MockProvider().complete(req);
      },
    };
    const { rt, ws, llm, dbg, file, script } = await setup({ matcher });
    let chats = 0;
    const complete = llm.complete.bind(llm);
    llm.complete = async (req) => {
      chats++;
      return complete(req);
    };
    dbg.breakpoints.set(file, [{ line: lineOf("value: @SELF::@HP - 2") }]);
    script.push(async (frame) => {
      await rt.debugEval('@INPUT ≈ "vreme rea"', frame);
      dbg.continue();
    });
    await rt.input(ws.findAgent("Storm")!, "vine furtună");
    assert.ok(calls.length >= 1, "clasificatorul n-a fost chemat");
    assert.equal(chats, 1);
  });

  it("fără debugger, trace-ul e același", async () => {
    const { rt, ws } = await setup();
    const a = await rt.input(ws.findAgent("Storm")!, "vine furtună");
    const dir = mkdtempSync(join(tmpdir(), "genesis-debug-"));
    writeFileSync(join(dir, "index.kn"), INDEX);
    const ws2 = await loadWorkspace(dir);
    const rt2 = new Runtime(ws2, {
      llm: new MockProvider(),
      defaultModel: "t",
    });
    const b = await rt2.input(ws2.findAgent("Storm")!, "vine furtună");
    assert.deepEqual(a.trace, b.trace);
  });
});
