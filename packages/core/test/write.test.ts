import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DryRunProvider,
  loadWorkspace,
  MockProvider,
  Runtime,
  type LlmProvider,
} from "../src/index.ts";

/** O memorie cu două grupuri și Storm, care notează la „notează” (ciornă) și „direct” (direct). */
function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-write-"));
  const files: Record<string, string> = {
    "index.kn": `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
    📄(paper: "Memorie", file: "memorie/index.kn")
}
`,
    "memorie/index.kn": `📄(paper: "Memorie", id: @T_HAB_MEMORIE, memorie: true, prefix: "TM") {
    📄(paper: "Context", id: @TM_PAP_CTX) {
        🧠(concept: "Krakoa gate network", id: @TM_CTX_PORTI) {
            📝[ "Porțile leagă insula de lume." ]
        }
    }
    📄(paper: "Proiecte", id: @TM_PAP_PROIECTE)
    📄(paper: "Rezumate", id: @TM_PAP_DIGEST, rezumate: true)
}
`,
    "agents/storm.kn": `👤(agent: "Storm", id: @T_AGT_STORM) {
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ~ "direct") {
            🧬(op: "WRITE", direct: true, grup: @TM_PAP_PROIECTE)
        }
        ⚓️(condition: @INPUT ~ "notează") {
            🧬(op: "WRITE")
        }
    }
}
`,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

async function setup(llm: LlmProvider = new MockProvider()) {
  const dir = workspace();
  const ws = await loadWorkspace(dir);
  assert.deepEqual(ws.problems, []);
  const rt = new Runtime(ws, { llm, defaultModel: "t" });
  return { dir, ws, rt, storm: ws.findAgent("storm")! };
}

describe("WRITE: o notiță în memorie", () => {
  it("implicit: o ciornă în drafts/memorie/, iar mesajul spune cum o accepți", async () => {
    const { dir, rt, storm } = await setup();
    const r = await rt.input(storm, "notează porțile de pe Arakko");
    const file = join(dir, "drafts/memorie/noteaza-portile-de.kn");
    assert.ok(existsSync(file));
    const draft = readFileSync(file, "utf8");
    assert.match(draft, /notată de Storm: nouă/);
    assert.match(
      draft,
      /🧠\(concept: "notează porțile de pe Arakko", id: @TM_NOTEAZA_PORTILE_DE, grup: @TM_PAP_CTX/,
    );
    assert.match(
      r.messages.at(-1)!.text,
      /✍️ Ciornă: „notează porțile de pe Arakko”\. \/amintiri accept noteaza-portile-de/,
    );
    // memoria nu s-a schimbat
    assert.doesNotMatch(
      readFileSync(join(dir, "memorie/index.kn"), "utf8"),
      /Arakko/,
    );
    // aceeași notiță încă o dată: alt slug, nu suprascrie ciorna
    await rt.input(storm, "notează porțile de pe Arakko");
    assert.ok(existsSync(join(dir, "drafts/memorie/noteaza-portile-de-2.kn")));
  });

  it("direct: true scrie în memorie, în grupul ales de program (nu de LLM)", async () => {
    const { dir, rt, storm } = await setup();
    const r = await rt.input(storm, "direct: Cerebro are un nucleu nou");
    const memory = readFileSync(join(dir, "memorie/index.kn"), "utf8");
    assert.match(
      memory,
      /📄\(paper: "Proiecte", id: @TM_PAP_PROIECTE\) \{\n(?:.*\n)*? {8}🧠\(concept: "direct: Cerebro are un nucleu nou"/,
    );
    assert.ok(!existsSync(join(dir, "drafts/memorie/direct-cerebro-are.kn")));
    assert.match(
      r.messages.at(-1)!.text,
      /✍️ Notat în memorie: „direct: Cerebro are un nucleu nou”/,
    );
    assert.equal(
      rt.stateOf("T_AGT_STORM").NOTITA,
      "direct: Cerebro are un nucleu nou",
    );
    // memoria se încarcă din nou fără probleme, cu amintirea nouă
    const again = await loadWorkspace(dir);
    assert.deepEqual(again.problems, []);
    assert.ok(again.entities.has("TM_DIRECT_CEREBRO_ARE"));
  });

  it("în simulare (/dry) nu scrie nimic", async () => {
    const { dir, rt, storm } = await setup(new DryRunProvider());
    const r = await rt.input(storm, "direct: ceva");
    assert.ok(
      r.trace.some((t) =>
        /WRITE: ar scrie direct în memorie \(simulare/.test(t),
      ),
    );
    assert.doesNotMatch(
      readFileSync(join(dir, "memorie/index.kn"), "utf8"),
      /ceva/,
    );
    assert.ok(!existsSync(join(dir, "drafts")));
  });
});
