import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { expr, parse } from "@genesis/kn-dsl";
import {
  keywordMatches,
  loadWorkspace,
  matchRequest,
  MockProvider,
  parseMatches,
  Runtime,
  type CompletionRequest,
  type LlmProvider,
} from "../src/index.ts";

/** Un workspace mic: Xavier (≈ în 🔀), plus doi membri care ascultă COUNCIL. */
function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-approx-"));
  mkdirSync(join(dir, "agents"));
  writeFileSync(
    join(dir, "index.kn"),
    `📄(paper: "W", id: @W) {
    📄(paper: "Agents", file: "agents/")
    📄(paper: "Chronos", file: "chronos.kn")
}
`,
  );
  writeFileSync(
    join(dir, "chronos.kn"),
    `🧠(concept: "Chronos", id: @T_CON_CHRONOS) {
    🔑[ "sesiune de joc", "tilt" ]
    📝[ "Când să te oprești din jucat." ]
}
`,
  );
  writeFileSync(
    join(dir, "agents/xavier.kn"),
    `➡️ 👤(agent: "Xavier", id: @T_AGT_XAVIER) {
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ~ "salut") {
            ➡️ 💬(type: "Reply", to: @USER) { 📂[ "regex" ] }
        }
        ⚓️(condition: @INPUT ≈ "oboseală, epuizare, nevoia de pauză") {
            ➡️ 💬(type: "Reply", to: @USER) { 📂[ "pauză" ] }
        }
        ⚓️(condition: @INPUT ≈ @T_CON_CHRONOS) {
            ➡️ 💬(type: "Reply", to: @USER) { 📂[ "chronos" ] }
        }
        ⚓️(condition: @INPUT ~ "consiliu") {
            ➡️ 📡(event: "COUNCIL")
        }
        ⚓️ {
            ➡️ 💬(type: "Reply", to: @USER) { 📂[ "altfel" ] }
        }
    }
}
`,
  );
  for (const [name, about] of [
    ["Storm", "stres, haos"],
    ["Kate", "termene, livrare"],
  ] as const)
    writeFileSync(
      join(dir, `agents/${name.toLowerCase()}.kn`),
      `👤(agent: "${name}", id: @T_AGT_${name.toUpperCase()}) {
    ⚓️(event: "COUNCIL", condition: @INPUT ≈ "${about}") {
        ➡️ 💬(type: "Reply", to: @USER) { 📂[ "${name} intervine" ] }
    }
}
`,
    );
  return dir;
}

/** Un clasificator scris de mână: dă scorul după descriere și numără apelurile. */
function spy(score: (description: string) => number) {
  const calls: CompletionRequest[] = [];
  const matcher: LlmProvider = {
    name: "spion",
    async complete(req) {
      calls.push(req);
      const user = req.messages.at(-1)!.content;
      const descriptions = [...user.matchAll(/^(\d+)\. (.+)$/gm)];
      return JSON.stringify({
        matches: descriptions.map((m) => ({
          i: Number(m[1]),
          score: score(m[2]!),
          why: "test",
        })),
      });
    },
  };
  return { calls, matcher };
}

async function setup(score: (d: string) => number) {
  const ws = await loadWorkspace(workspace());
  assert.deepEqual(ws.problems, []);
  const { calls, matcher } = spy(score);
  const rt = new Runtime(ws, {
    llm: new MockProvider(),
    defaultModel: "agenti",
    matcher,
    matchModel: "triere",
  });
  return { ws, rt, calls, xavier: ws.findAgent("xavier")! };
}

const said = (r: { messages: { text: string }[] }) =>
  r.messages.map((m) => m.text);

describe("≈ (potrivire după sens)", () => {
  it("se parsează și se scrie înapoi la fel", () => {
    const program = parse(
      `⚓️(condition: @INPUT ≈ "oboseală" and not @INPUT ~ "x") { }`,
    );
    const anchor = program.body[0]!;
    assert.equal(anchor.kind, "command");
    const condition =
      anchor.kind === "command" ? anchor.attrs![0]!.value : undefined;
    assert.equal(
      expr(condition as never),
      `@INPUT ≈ "oboseală" and not @INPUT ~ "x"`,
    );
  });

  it("o ramură cu ~ potrivită nu cheamă clasificatorul", async () => {
    const { rt, calls, xavier } = await setup(() => 1);
    const r = await rt.input(xavier, "salut, Xavier");
    assert.deepEqual(said(r), ["regex"]);
    assert.equal(calls.length, 0);
  });

  it("toate ≈ rămase se judecă într-un singur apel, cu modelul de triere", async () => {
    const { rt, calls, xavier } = await setup((d) =>
      d.startsWith("Chronos") ? 0.9 : 0.1,
    );
    const r = await rt.input(xavier, "am pierdut trei meciuri, mai joc unul?");
    assert.deepEqual(said(r), ["chronos"]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.model, "triere");
    assert.equal(calls[0]!.temperature, 0);
    // descrierea unei intrări: titlul, cheile și textul ei
    const user = calls[0]!.messages.at(-1)!.content;
    assert.match(user, /1\. oboseală, epuizare, nevoia de pauză/);
    assert.match(
      user,
      /2\. Chronos \(sesiune de joc, tilt\): .*Când să te oprești/,
    );
    // trace-ul arată scorurile
    assert.ok(
      r.trace.some((t) =>
        t.includes("≈ triere (spion): 2 condiții, 1 potrivită"),
      ),
    );
    assert.ok(r.trace.some((t) => t.includes("ramura 2/5 ✗ [≈ 0.10 — test]")));
    assert.ok(r.trace.some((t) => /ramura 3\/5 .*\[≈ 0\.90 — test\]/.test(t)));
  });

  it("același mesaj nu se judecă de două ori", async () => {
    const { rt, calls, xavier } = await setup((d) =>
      d.startsWith("oboseală") ? 0.8 : 0,
    );
    await rt.input(xavier, "sunt terminat");
    const r = await rt.input(xavier, "sunt terminat");
    assert.deepEqual(said(r), ["pauză"]);
    assert.equal(calls.length, 1);
  });

  it("un clasificator care cade: ≈ e fals, ramura implicită rulează", async () => {
    const ws = await loadWorkspace(workspace());
    const rt = new Runtime(ws, {
      llm: new MockProvider(),
      defaultModel: "t",
      matcher: {
        name: "căzut",
        complete: async () => {
          throw new Error("offline");
        },
      },
    });
    const r = await rt.input(ws.findAgent("xavier")!, "sunt terminat");
    assert.deepEqual(said(r), ["altfel"]);
    assert.ok(
      r.trace.some((t) =>
        t.includes("⚠ ≈: clasificatorul n-a putut judeca (offline)"),
      ),
    );
  });

  it("la un eveniment, ≈ ale tuturor celor care ascultă se judecă într-un apel", async () => {
    const { rt, calls, xavier } = await setup((d) =>
      d.startsWith("termene") ? 0.9 : d.startsWith("stres") ? 0.2 : 0,
    );
    const r = await rt.input(
      xavier,
      "consiliu: lansarea e vineri și nu e gata",
    );
    // 1 apel pentru ramurile lui Xavier, 1 pentru cei care ascultă COUNCIL
    assert.equal(calls.length, 2);
    const asked = calls[1]!.messages.at(-1)!.content;
    assert.match(asked, /\d\. stres, haos/);
    assert.match(asked, /\d\. termene, livrare/);
    assert.deepEqual(said(r), ["Kate intervine"]);
  });

  it("fără LLM (mock): potrivire pe cuvinte, tolerantă la flexiuni", async () => {
    const ws = await loadWorkspace(workspace());
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const r = await rt.input(ws.findAgent("xavier")!, "simt o epuizare totală");
    assert.deepEqual(said(r), ["pauză"]);
  });
});

describe("clasificatorul", () => {
  it("cererea numerotează descrierile; răspunsul se citește și din ```json", () => {
    const [system, user] = matchRequest("text", ["a", "b"]);
    assert.match(system!.content, /JSON/);
    assert.match(user!.content, /^1\. a$/m);
    const out = parseMatches(
      '```json\n{"matches":[{"i":2,"score":1.7,"why":"da"},{"i":9,"score":1}]}\n```',
      2,
    );
    assert.deepEqual(out, [{ score: 0 }, { score: 1, why: "da" }]);
    assert.throws(() => parseMatches("nu știu", 2), /JSON/);
  });

  it("potrivirea pe cuvinte: aceleași prime 5 litere, fără diacritice", () => {
    const [a, b] = keywordMatches("Sunt epuizat și obosit", [
      "oboseală, epuizare",
      "bani, profit",
    ]);
    assert.equal(a!.score, 1);
    assert.equal(b!.score, 0);
  });

  it("🔀(cel_mai_potrivit: true) rulează ramura cu cel mai bun scor; un ~ bate orice ≈", async () => {
    const dir = workspace();
    writeFileSync(
      join(dir, "agents/gazda.kn"),
      `👤(agent: "Gazda", id: @T_AGT_GAZDA) {
    🔀(on: "INPUT", cel_mai_potrivit: true) {
        ⚓️(condition: @INPUT ≈ "strategie pe termen lung") {
            💬 { 📂[ "toamna" ] }
        }
        ⚓️(condition: @INPUT ≈ "bani și resurse") {
            💬 { 📂[ "primavara" ] }
        }
        ⚓️(condition: @INPUT ~ "masa de iarn") {
            💬 { 📂[ "iarna" ] }
        }
        ⚓️ {
            💬 { 📂[ "agenti" ] }
        }
    }
}
`,
    );
    const ws = await loadWorkspace(dir);
    const scores: Record<string, number> = {};
    const { matcher } = spy((d) => scores[d] ?? 0);
    const rt = new Runtime(ws, {
      llm: new MockProvider(),
      defaultModel: "agenti",
      matcher,
    });
    const gazda = ws.findAgent("gazda")!;
    // amândouă trec pragul: câștigă scorul mai mare, nu prima ramură
    scores["strategie pe termen lung"] = 0.7;
    scores["bani și resurse"] = 0.9;
    assert.deepEqual(said(await rt.input(gazda, "un buget pe cinci ani")), [
      "primavara",
    ]);
    // o potrivire sigură (~) bate orice ≈
    assert.deepEqual(said(await rt.input(gazda, "masa de iarnă, buget")), [
      "iarna",
    ]);
    // nicio ramură adevărată: „altfel”
    scores["strategie pe termen lung"] = 0;
    scores["bani și resurse"] = 0;
    assert.deepEqual(said(await rt.input(gazda, "altceva")), ["agenti"]);
  });
});
