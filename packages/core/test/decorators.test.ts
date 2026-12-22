// Decoratorii din Behavior Tree, ca argumente: ⚓️(once:, cooldown:, chance:) și 🔁(until:|while:, max:).
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  loadWorkspace,
  MockProvider,
  restoreSession,
  Runtime,
  sessionProgram,
} from "../src/index.ts";

const say = (text: string) =>
  `💬(type: "Reply", to: @USER) { 📂[ "${text}" ] }`;

async function storm(body: string, seed?: number) {
  const dir = mkdtempSync(join(tmpdir(), "genesis-decorators-"));
  writeFileSync(
    join(dir, "index.kn"),
    `📄(paper: "Krakoa", id: @KRK) {
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        📌(set: "N", value: 0)
${body}
    }
}
`,
  );
  const ws = await loadWorkspace(dir);
  const rt = new Runtime(ws, {
    llm: new MockProvider(),
    defaultModel: "t",
    ...(seed !== undefined && { seed }),
  });
  const agent = ws.findAgent("Storm")!;
  const send = async (text: string) =>
    (await rt.input(agent, text)).messages.map((m) => m.text);
  return { ws, rt, send };
}

describe("decoratorii ⚓️", () => {
  const rule = (attrs: string) => `        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "fulger"${attrs}) { ${say("Fulger!")} }
            ⚓️ { ${say("Liniște.")} }
        }`;

  it("once: ramura rulează o singură dată, apoi lasă loc celorlalte", async () => {
    const { ws, send } = await storm(rule(", once: true"));
    assert.deepEqual(ws.problems, []);
    assert.deepEqual(await send("fulger"), ["Fulger!"]);
    assert.deepEqual(await send("fulger"), ["Liniște."]);
  });

  it("cooldown: după ce a rulat, așteaptă atâtea ture", async () => {
    const { send } = await storm(rule(", cooldown: 2"));
    assert.deepEqual(await send("fulger"), ["Fulger!"]);
    assert.deepEqual(await send("fulger"), ["Liniște."]);
    assert.deepEqual(await send("fulger"), ["Fulger!"]);
  });

  it("chance: 0 niciodată, 1 mereu, 0.5 reproductibil după seed", async () => {
    assert.deepEqual(await (await storm(rule(", chance: 0"))).send("fulger"), [
      "Liniște.",
    ]);
    assert.deepEqual(await (await storm(rule(", chance: 1"))).send("fulger"), [
      "Fulger!",
    ]);
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const [first] = await (
        await storm(rule(", chance: 0.5"), seed)
      ).send("fulger");
      const [again] = await (
        await storm(rule(", chance: 0.5"), seed)
      ).send("fulger");
      assert.equal(again, first);
      seen.add(first!);
    }
    assert.deepEqual([...seen].sort(), ["Fulger!", "Liniște."]);
  });

  it("pe o regulă ⚓️(event:): once o lasă să răspundă o singură dată", async () => {
    const { send } =
      await storm(`        ⚓️(event: "PING", once: true) { ${say("Pong")} }
        🔀(on: "INPUT") {
            ⚓️ {
                📡(event: "PING")
                📡(event: "PING")
            }
        }`);
    assert.deepEqual(await send("ping"), ["Pong"]);
  });

  it("ce a rulat se ține minte cu tura și zarurile (clock), ca la o sesiune reluată", async () => {
    const { ws, rt, send } = await storm(rule(", once: true"));
    assert.deepEqual(await send("fulger"), ["Fulger!"]);
    const again = new Runtime(ws, {
      llm: new MockProvider(),
      defaultModel: "t",
    });
    again.setClock(rt.clock());
    const r = await again.input(ws.findAgent("Storm")!, "fulger");
    assert.deepEqual(
      r.messages.map((m) => m.text),
      ["Liniște."],
    );
  });
});

describe("decoratorii într-o sesiune salvată", () => {
  it("once: o sesiune reluată știe că ramura a rulat", async () => {
    const { ws, rt, send } = await storm(`        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "fulger", once: true) { ${say("Fulger!")} }
            ⚓️ { ${say("Liniște.")} }
        }`);
    assert.deepEqual(await send("fulger"), ["Fulger!"]);
    const paper = sessionProgram(ws, rt, {}, "test", new Date(0)).body[0];
    if (paper?.kind !== "command") throw new Error("sesiunea nu are 📄");
    const next = new Runtime(ws, {
      llm: new MockProvider(),
      defaultModel: "t",
    });
    restoreSession(ws, next, paper);
    const r = await next.input(ws.findAgent("Storm")!, "fulger");
    assert.deepEqual(
      r.messages.map((m) => m.text),
      ["Liniște."],
    );
  });
});

describe("🔁 repetă pașii", () => {
  const counter = (attrs: string) => `        🔀(on: "INPUT") {
            ⚓️ {
                🔁(${attrs}) {
                    📌(set: "N", value: @SELF::@N + 1)
                }
                ${say("Gata.")}
            }
        }`;

  it("until: până devine adevărată, apoi merge mai departe", async () => {
    const { ws, rt, send } = await storm(
      counter("until: @SELF::@N >= 3, max: 10"),
    );
    assert.deepEqual(ws.problems, []);
    assert.deepEqual(await send("x"), ["Gata."]);
    assert.equal(rt.stateOf("KRK_AGT_STORM").N, 3);
  });

  it("while: cât timp e adevărată", async () => {
    const { rt, send } = await storm(counter("while: @SELF::@N < 2, max: 10"));
    assert.deepEqual(await send("x"), ["Gata."]);
    assert.equal(rt.stateOf("KRK_AGT_STORM").N, 2);
  });

  it("fără condiție: de max ori; max atins fără să se încheie e un eșec", async () => {
    const plain = await storm(counter("max: 4"));
    assert.deepEqual(await plain.send("x"), ["Gata."]);
    assert.equal(plain.rt.stateOf("KRK_AGT_STORM").N, 4);
    const stuck = await storm(counter("until: @SELF::@N > 99, max: 3"));
    assert.deepEqual(await stuck.send("x"), []);
    assert.equal(stuck.rt.stateOf("KRK_AGT_STORM").N, 3);
  });

  it("la încărcare: max e obligatoriu, iar un 💬 fără 📂 în 🔁 e semnalat", async () => {
    const { ws } = await storm(`        🔀(on: "INPUT") {
            ⚓️ {
                🔁(until: @SELF::@N > 2) {
                    💬(type: "Reply", to: @USER)
                }
            }
        }`);
    const problems = ws.problems.map((p) => p.replace(/^.*?:\d+: /, ""));
    assert.ok(
      problems.includes("🔁 cere atributul «max»"),
      problems.join("\n"),
    );
    assert.ok(
      problems.some((p) => p.startsWith("💬 fără text fix 📂 într-un 🔁")),
      problems.join("\n"),
    );
  });
});
