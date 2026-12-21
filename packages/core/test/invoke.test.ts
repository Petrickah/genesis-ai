// ➡️ @X face ce e X: un agent vorbește, un protocol sau un fragment rulează, iar o
// cunoaștere (un 🧠 fără pași, un actor, o fișă) intră în context, ca un RECALL.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { explain, loadWorkspace, MockProvider, Runtime } from "../src/index.ts";

const SOURCE = `📄(paper: "Krakoa", id: @KRK_PAP_KRAKOA) {
    👤(actor: "Kurt", id: @KRK_ACT_KURT) {
        📝[ "Se teleportează între porțile Krakoa." ]
    }
    🧠(concept: "Cerebro", id: @KRK_CON_CEREBRO) {
        📝[ "Cerebro amplifică telepatia." ]
    }
    👤(agent: "Xavier", id: @KRK_AGT_XAVIER) {
        ➡️ 💬(to: @USER) { 📝[ "Vorbește despre echilibru." ] }
    }
    🗂️(table: "Atribuții", id: @KRK_TBL_ATRIBUTII) {
        🔹(key: @KRK_ACT_KURT, signal: "poart", reply: "Spune cum ajungi la poartă.")
        🔹(key: @KRK_CON_CEREBRO, signal: "telepat", reply: "Explică telepatia.")
    }
    📑(fragment: "Tactică", id: @KRK_FRG_TACTICA) {
        📥(param: "signal")
        📥(param: "reply")
        ⚓️(condition: @INPUT ~ @ARGS::@SIGNAL) {
            ➡️ @ARGS::@KEY
            💬(to: @USER) { 📝[ @ARGS::@REPLY ] }
        }
    }
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "echilibr") { ➡️ @KRK_AGT_XAVIER }
            @KRK_FRG_TACTICA(each: @KRK_TBL_ATRIBUTII)
        }
    }
}
`;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "genesis-invoke-"));
  writeFileSync(join(dir, "index.kn"), SOURCE);
  const ws = await loadWorkspace(dir);
  const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
  await rt.start();
  return { ws, rt };
}

describe("➡️ @X după felul lui X", () => {
  it("cunoștințele chemate nu sunt o problemă la încărcare", async () => {
    const { ws } = await setup();
    assert.deepEqual(ws.problems, []);
  });

  it("un actor chemat intră în context, ca un RECALL", async () => {
    const { ws, rt } = await setup();
    const r = await rt.input(
      ws.agents.get("KRK_AGT_STORM")!,
      "Cum trec de poartă?",
    );
    assert.ok(
      r.trace.some((t) => /➡️ @KRK_ACT_KURT → în context/.test(t)),
      r.trace.join("\n"),
    );
    const prompt = r.prompts
      .at(-1)!
      .messages.map((m) => m.content)
      .join("\n");
    assert.match(prompt, /Se teleportează între porțile Krakoa/);
  });

  it("un concept chemat intră în context", async () => {
    const { ws, rt } = await setup();
    const r = await rt.input(
      ws.agents.get("KRK_AGT_STORM")!,
      "Ce face telepatia?",
    );
    const prompt = r.prompts
      .at(-1)!
      .messages.map((m) => m.content)
      .join("\n");
    assert.match(prompt, /Cerebro amplifică telepatia/);
  });

  it("un agent chemat vorbește el", async () => {
    const { ws, rt } = await setup();
    const r = await rt.input(
      ws.agents.get("KRK_AGT_STORM")!,
      "Vreau echilibru",
    );
    assert.ok(
      r.messages.some((m) => m.from === "Xavier"),
      r.messages.map((m) => m.from).join(", "),
    );
  });

  it("într-un program, cunoștințele chemate fără un 💬 după se pierd", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-invoke-"));
    writeFileSync(
      join(dir, "index.kn"),
      `➡️ 📄(paper: "Scena", id: @KRK_PAP_SCENA) {
    🧠(concept: "Cerebro", id: @KRK_CON_CEREBRO) { 📝[ "x" ] }
    ➡️ @KRK_CON_CEREBRO
}
`,
    );
    const ws = await loadWorkspace(dir);
    assert.ok(
      ws.problems.some((p) =>
        /➡️ @KRK_CON_CEREBRO aduce cunoștințe.*fără niciun 💬/.test(p),
      ),
      ws.problems.join("\n"),
    );
  });
});

describe("➡️ @ROL: un rol cu id propriu, 👤(actor: @AGENT, id: @ROL)", () => {
  const ROLES = `📄(paper: "Krakoa", id: @KRK_PAP_KRAKOA) {
    👤(agent: "Xavier", id: @KRK_AGT_XAVIER) {
        📝[ "Telepat, fondatorul școlii." ]
    }
    👤(agent: "Kurt", id: @KRK_AGT_KURT)
    🧠(concept: "Protocol", id: @KRK_CON_PROTOCOL) {
        👤(actor: @KRK_AGT_XAVIER, id: @KRK_ACT_XAVIER)
        👤(actor: @KRK_AGT_KURT, id: @KRK_ACT_KURT) {
            ➡️ 💬(to: @USER) { 📝[ "Spune drumul spre poartă." ] }
        }
        ➡️ 🔀 {
            ⚓️(condition: @INPUT ~ "echilibr") { ➡️ @KRK_ACT_XAVIER }
            ⚓️(condition: @INPUT ~ "poart") { ➡️ @KRK_ACT_KURT }
        }
    }
}
`;

  async function roles() {
    const dir = mkdtempSync(join(tmpdir(), "genesis-roles-"));
    writeFileSync(join(dir, "index.kn"), ROLES);
    const ws = await loadWorkspace(dir);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    return { ws, rt };
  }

  it("un rol cu id nu se ciocnește cu agentul", async () => {
    const { ws } = await roles();
    assert.ok(
      !ws.problems.some((p) => /declarat de două ori/.test(p)),
      ws.problems.join("\n"),
    );
  });

  it("un rol fără pași aduce în context rolul și fișa agentului", async () => {
    const { ws, rt } = await roles();
    const r = await rt.run(
      ws.entities.get("KRK_CON_PROTOCOL")!,
      "Vreau echilibru",
    );
    assert.ok(
      r.trace.some((t) =>
        /➡️ @KRK_ACT_XAVIER → în context \(rolul lui Xavier/.test(t),
      ),
      r.trace.join("\n"),
    );
  });

  it("un rol cu pași rulează logica lui, cu vocea agentului", async () => {
    const { ws, rt } = await roles();
    const r = await rt.run(
      ws.entities.get("KRK_CON_PROTOCOL")!,
      "Unde e poarta?",
    );
    assert.ok(
      r.messages.some((m) => m.from === "Kurt"),
      r.trace.join("\n"),
    );
    assert.match(r.messages[0]!.text, /drumul spre poartă/);
  });
});

describe("➡️ @ROL(reply: …): un rol cu parametri 📥", () => {
  const KEYS = `📄(paper: "Krakoa", id: @KRK_PAP_KRAKOA) {
    👤(agent: "Xavier", id: @KRK_AGT_XAVIER)
    👤(agent: "Kurt", id: @KRK_AGT_KURT)
    📑(fragment: "Tactică", id: @KRK_FRG_TACTICA) {
        📥(param: "signal")
        📥(param: "reply")
        ⚓️(condition: @INPUT ~ @ARGS::@SIGNAL) {
            ➡️ @ARGS::@KEY(reply: @ARGS::@REPLY)
        }
    }
    🧠(concept: "Protocol", id: @KRK_CON_PROTOCOL) {
        👤(actor: @KRK_AGT_XAVIER, id: @KRK_ACT_XAVIER) {
            📥(param: "reply")
            ➡️ 💬(type: "Reply", to: @USER) { 📝[ @ARGS::@REPLY ] }
        }
        ROWS
        ➡️ 🔀(best: true) {
            @KRK_FRG_TACTICA(each: @KRK_TAB)
        }
    }
}
`;

  async function load(rows: string) {
    const dir = mkdtempSync(join(tmpdir(), "genesis-role-args-"));
    writeFileSync(
      join(dir, "index.kn"),
      KEYS.replace(
        "ROWS",
        `🗂️(table: "Atribuții", id: @KRK_TAB) {\n${rows}\n}`,
      ),
    );
    return loadWorkspace(dir);
  }

  it("replica din tabel ajunge ca instrucțiune, cu vocea agentului", async () => {
    const ws = await load(
      `🔹(key: @KRK_ACT_XAVIER, signal: "echilibr", reply: "Vorbește despre echilibru.")`,
    );
    assert.deepEqual(ws.problems, []);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const r = await rt.run(
      ws.entities.get("KRK_CON_PROTOCOL")!,
      "Vreau echilibru",
    );
    assert.equal(r.messages[0]!.from, "Xavier");
    assert.match(
      r.messages[0]!.text,
      /Instrucțiune: Vorbește despre echilibru\./,
    );
  });

  it("alte chei: fiecare e semnalată la încărcare", async () => {
    const ws = await load(`
        👤(actor: @KRK_AGT_KURT, id: @KRK_ACT_KURT)
        🧠(concept: "Cerebro", id: @KRK_CON_CEREBRO) { 📝[ "x" ] }
        🔹(key: @KRK_ACT_KURT, signal: "poart", reply: "Drumul.")
        🔹(key: @KRK_CON_CEREBRO, signal: "telepat", reply: "Telepatia.")
        🔹(key: "text", signal: "altceva", reply: "Text.")`);
    const text = ws.problems.join("\n");
    assert.match(text, /@KRK_ACT_KURT nu are parametri 📥/);
    assert.match(text, /@KRK_CON_CEREBRO nu primește argumente/);
    assert.match(text, /primește "text", nu un id/);
  });
});

describe("un rol în prompt și în /explică", () => {
  const SRC = `📄(paper: "Krakoa", id: @KRK_PAP_KRAKOA) {
    👤(agent: "Xavier", id: @KRK_AGT_XAVIER)
    👤(agent: "Kurt", id: @KRK_AGT_KURT)
    🧠(concept: "Protocol", id: @KRK_CON_PROTOCOL) {
        👤(actor: @KRK_AGT_XAVIER, id: @KRK_ACT_XAVIER) {
            🔑[ @Ethics ]
            ⚖️(intent: "Menținerea echilibrului.")
            📥(param: "reply")
            ➡️ 💬(type: "Reply", to: @USER) { 📝[ @ARGS::@REPLY ] }
            ➡️ @KRK_AGT_KURT
        }
        ➡️ @KRK_ACT_XAVIER(reply: "Vorbește despre echilibru.")
    }
}
`;

  async function load() {
    const dir = mkdtempSync(join(tmpdir(), "genesis-role-prompt-"));
    writeFileSync(join(dir, "index.kn"), SRC);
    return loadWorkspace(dir);
  }

  it("fațetele rolului intră în promptul agentului, nu și al altuia chemat din rol", async () => {
    const ws = await load();
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const r = await rt.run(ws.entities.get("KRK_CON_PROTOCOL")!, "salut");
    const system = r.prompts[0]!.messages[0]!.content;
    assert.match(
      system,
      /În rolul tău de acum \(Protocol\):\nDomeniile tale: Ethics\.\nPrincipiu: Menținerea echilibrului\./,
    );
    assert.doesNotMatch(system, /reply/i);
  });

  it("/explică un rol: agentul, ce intră în prompt, parametrii, pașii", async () => {
    const ws = await load();
    const text = explain(ws, "@KRK_ACT_XAVIER")!.join("\n");
    assert.match(text, /^👤 Xavier \(rol\) · @KRK_ACT_XAVIER/);
    assert.match(text, /E rolul lui Xavier \(@KRK_AGT_XAVIER\) în Protocol/);
    assert.match(
      text,
      /Intră în promptul lui Xavier când vorbește din rol:\n {2}🔑/,
    );
    assert.match(text, /Parametri .*\n {2}📥 param: "reply"/);
    assert.doesNotMatch(text, /template/);
  });
});
