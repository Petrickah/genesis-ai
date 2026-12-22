// 🔀 ca nod de Behavior Tree: selector cu gărzi (implicit), utility (best), aleator (random)
// și Selector clasic (fallthrough: o ramură care eșuează lasă loc următoarei).
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace, MockProvider, Runtime } from "../src/index.ts";

const say = (text: string) =>
  `💬(type: "Reply", to: @USER) { 📂[ "${text}" ] }`;

async function ask(selector: string, input: string, seed?: number) {
  const dir = mkdtempSync(join(tmpdir(), "genesis-select-"));
  writeFileSync(
    join(dir, "index.kn"),
    `📄(paper: "Krakoa", id: @KRK) {
    🧠(concept: "Porți", id: @KRK_CON_PORTI) {
        ➡️ 🔀 {
            ⚓️(condition: @INPUT ~ "arakko") { ${say("Poarta spre Arakko.")} }
        }
    }
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        🔀(on: "INPUT") {
            ⚓️ {
                ${selector}
            }
        }
    }
}
`,
  );
  const ws = await loadWorkspace(dir);
  assert.deepEqual(ws.problems, []);
  const rt = new Runtime(ws, {
    llm: new MockProvider(),
    defaultModel: "t",
    ...(seed !== undefined && { seed }),
  });
  const r = await rt.input(ws.findAgent("Storm")!, input);
  return r.messages.map((m) => m.text);
}

describe("🔀: modurile selectorului", () => {
  const tactics = (mode: string) => `➡️ 🔀${mode} {
                    ⚓️(condition: @INPUT ~ "magneto" or @INPUT ≈ "furtuna serioasa") { ${say("Cheeky Wink")} }
                    ⚓️(condition: @INPUT ~ "bug" or @INPUT ≈ "plictiseala") { ${say("Boring Bug")} }
                    ⚓️ { ${say("Improvizez")} }
                }`;

  it("implicit: prima ramură adevărată, chiar dacă doar prin ≈", async () => {
    assert.deepEqual(await ask(tactics(""), "un bug in furtuna serioasa"), [
      "Cheeky Wink",
    ]);
  });

  it("best: o potrivire exactă (~) bate un ≈ de mai sus", async () => {
    assert.deepEqual(
      await ask(tactics("(best: true)"), "un bug in furtuna serioasa"),
      ["Boring Bug"],
    );
    // fără nicio ramură adevărată: altfel
    assert.deepEqual(await ask(tactics("(best: true)"), "salut"), [
      "Improvizez",
    ]);
  });

  it("fallthrough: ramura care eșuează lasă loc următoarei", async () => {
    const chain = (mode: string) => `➡️ 🔀${mode} {
                    ⚓️(condition: @INPUT ~ "poart") { ➡️ @KRK_CON_PORTI }
                    ⚓️ { ${say("Nu știu de porți.")} }
                }`;
    // protocolul nu găsește nicio ramură: implicit, tăcere
    assert.deepEqual(await ask(chain(""), "o poarta spre Genosha"), []);
    assert.deepEqual(
      await ask(chain("(fallthrough: true)"), "o poarta spre Genosha"),
      ["Nu știu de porți."],
    );
    // ramura care reușește nu lasă loc altora
    assert.deepEqual(
      await ask(chain("(fallthrough: true)"), "o poarta spre Arakko"),
      ["Poarta spre Arakko."],
    );
  });

  it("random: una dintre cele adevărate, aceeași pentru același seed", async () => {
    const pick = `➡️ 🔀(random: true) {
                    ⚓️(condition: @INPUT ~ "vreme") { ${say("Ploaie")} }
                    ⚓️(condition: @INPUT ~ "vreme") { ${say("Fulgere")} }
                    ⚓️(condition: @INPUT ~ "nimic") { ${say("Niciodată")} }
                    ⚓️ { ${say("Altfel")} }
                }`;
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const [first] = await ask(pick, "ce vreme e?", seed);
      assert.deepEqual(await ask(pick, "ce vreme e?", seed), [first]);
      seen.add(first!);
    }
    assert.deepEqual([...seen].sort(), ["Fulgere", "Ploaie"]);
  });
});
