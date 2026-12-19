import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  exportNames,
  loadWorkspace,
  MockProvider,
  Runtime,
  scanExports,
} from "../src/index.ts";

/** Codul jocului: o funcție, un zar, o fațetă cu run/check/text, o operație. */
const REGULI = `
export function modificator(ctx, scor) {
  return Math.floor((scor - 10) / 2);
}

export function zar(ctx) {
  const a = ctx.die(6);
  const b = ctx.die(6);
  return { total: a + b, faces: [a, b], tags: a === b ? ["dublă"] : [] };
}

export const abilitate = {
  async run(ctx, facet) {
    if (ctx.turn < (facet.get("READY_AT") ?? 0)) return "failure";
    await facet.set("READY_AT", ctx.turn + Number(facet.args.cooldown ?? 1));
    ctx.mechanic(\`\${facet.name} folosită\`);
    return "success";
  },
  check(facet) {
    if (Number(facet.args.cooldown) > 10) return "cooldown: cel mult 10";
  },
  text(facet) {
    return \`Abilitatea \${facet.args.type}, o dată la \${facet.args.cooldown} ture.\`;
  },
};

export async function signTreaty(ctx, args) {
  await ctx.set("TREATY", args.with);
  return "success";
}
`;

const INDEX = `📄(paper: "Krakoa", id: @KRK) {
    🧱(function: "modificator", file: "reguli.ts") { 📥(param: "scor", type: "number") }
    🧱(dice: "zar", file: "reguli.ts")
    🧱(facet: "Abilitate", emoji: "🩺", name: "type", file: "reguli.ts") {
        📥(param: "type", required: true)
        📥(param: "cooldown", type: "number")
        📥(data: "text", label: "Instrucțiune")
        📌(set: "READY_AT", value: 0)
    }
    🧱(op: "SIGN_TREATY", file: "reguli.ts") { 📥(param: "with", type: "ref", required: true) }
    🔓(asset: "Wade Gear", id: @KRK_GEAR) {
        🩺(type: "Utility", cooldown: 2) [ "Glume bune." ]
    }
    👤(agent: "Wade", id: @KRK_WADE) {
        🩺(type: "Passive", cooldown: 1)
        📌(set: "FOR", value: 16)
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "mod") {
                📌(set: "MOD", value: modificator(@SELF::@FOR))
                💬(to: @USER) { 📂[ "ok" ] }
            }
            ⚓️(condition: @INPUT ~ "zar") {
                📌(set: "Z", value: zar("noroc"))
                💬(to: @USER) { 📂[ "ok" ] }
            }
            ⚓️(condition: @INPUT ~ "glum") {
                ➡️ @KRK_GEAR::@UTILITY
                💬(to: @USER) { 📂[ "Folosesc abilitatea." ] }
            }
            ⚓️(condition: @INPUT ~ "tratat") {
                🧬(op: "SIGN_TREATY", with: @KRK_GEAR)
                💬(to: @USER) { 📂[ "ok" ] }
            }
            ⚓️ { 💬(to: @USER) }
        }
    }
}
`;

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-code-"));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(dir, file), text);
  return dir;
}

async function runtime(files = { "index.kn": INDEX, "reguli.ts": REGULI }) {
  const ws = await loadWorkspace(workspace(files), { code: true });
  const rt = new Runtime(ws, {
    llm: new MockProvider(),
    defaultModel: "t",
    seed: 5,
  });
  return { ws, rt, wade: ws.findAgent("wade")! };
}

describe("cod din workspace: file: un .ts la o schemă", () => {
  it("numele exportului și exporturile citite din text", () => {
    assert.deepEqual(exportNames("SIGN_TREATY"), [
      "SIGN_TREATY",
      "signTreaty",
      "default",
    ]);
    assert.deepEqual(exportNames("Abilitate de luptă"), [
      "abilitateDeLupta",
      "default",
    ]);
    assert.deepEqual([...scanExports(REGULI)].sort(), [
      "abilitate",
      "modificator",
      "signTreaty",
      "zar",
    ]);
  });

  it("o încărcare curată", async () => {
    const { ws } = await runtime();
    assert.deepEqual(ws.problems, []);
  });

  it("o funcție în expresii și un zar din cod", async () => {
    const { rt, wade } = await runtime();
    await rt.input(wade, "mod");
    assert.equal(rt.stateOf("KRK_WADE").MOD, 3);
    const r = await rt.input(wade, "zar");
    const [a, b] = rt.lastRoll!.faces;
    assert.equal(rt.stateOf("KRK_WADE").Z, a! + b!);
    assert.equal(rt.lastRoll!.label, "noroc");
    assert.ok(
      r.trace.some((t) => t.startsWith("🎲 noroc:") || t.includes("🎲 noroc:")),
    );
  });

  it("➡️ @X::@FAȚETA rulează codul fațetei, cu starea ei", async () => {
    const { rt, wade } = await runtime();
    const first = await rt.input(wade, "o glumă");
    assert.equal(first.messages[0]?.text, "Folosesc abilitatea.");
    assert.equal(rt.stateOf("KRK_GEAR::UTILITY").READY_AT, 3);
    // în cooldown: nodul dă failure, ramura se oprește
    const second = await rt.input(wade, "încă o glumă");
    assert.deepEqual(second.messages, []);
    assert.ok(second.trace.some((t) => t.includes("Abilitate „UTILITY” ✗")));
  });

  it("o operație cu schemă își găsește codul în fișierul schemei", async () => {
    const { rt, wade } = await runtime();
    await rt.input(wade, "tratat");
    assert.equal(rt.stateOf("KRK_WADE").TREATY, "KRK_GEAR");
  });

  it("text(fațeta) schimbă forma din prompt", async () => {
    const { rt, wade } = await runtime();
    const r = await rt.input(wade, "salut");
    assert.match(
      r.prompts[0]!.messages[0]!.content,
      /Abilitatea Passive, o dată la 1 ture\./,
    );
  });

  it("check(fațeta), export lipsă, .ts pe altceva, funcție fără cod", async () => {
    const { ws } = await runtime({
      "index.kn": `📄(paper: "X", id: @X, file: "reguli.ts") {
    🧱(facet: "Abilitate", emoji: "🩺", file: "reguli.ts") {
        📥(param: "type") 📥(param: "cooldown", type: "number")
    }
    🧱(facet: "Fără cod", emoji: "🦾", file: "reguli.ts")
    🧱(function: "gol")
    🔓(asset: "G", id: @X_G) { 🩺(type: "Combat", cooldown: 20) }
}
`,
      "reguli.ts": REGULI,
    });
    const text = ws.problems.join("\n");
    assert.match(text, /index\.kn:1: un \.ts se leagă doar de o schemă 🧱/);
    assert.match(
      text,
      /reguli\.ts nu exportă Fără cod \(caut: faraCod, default\)/,
    );
    assert.match(text, /🧱\(function: "gol"\) cere file:/);
    assert.match(text, /index\.kn:7: 🩺 cooldown: cel mult 10/);
  });

  it("un .ts care nu se încarcă: problemă la încărcare, failure la rulare", async () => {
    const { ws, rt, wade } = await runtime({
      "index.kn": INDEX,
      "reguli.ts": `${REGULI}\nexport const stricat = ;\n`,
    });
    assert.match(ws.problems.join("\n"), /reguli\.ts:1: nu se încarcă/);
    const r = await rt.input(wade, "mod");
    assert.ok(
      r.trace.some((t) =>
        t.includes("modificator(): reguli.ts nu are exportul"),
      ),
    );
  });
});
