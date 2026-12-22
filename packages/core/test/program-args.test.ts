import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace, MockProvider, Runtime } from "../src/index.ts";

/** O scenă cu un parametru, un agent în ea și cine o cheamă. */
const SCENE = `📄(paper: "Krakoa", id: @KRK_PAP_INDEX) {
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "^gala") { ➡️ @KRK_PAP_GALA(dans: @INPUT ~ "dans") }
            ⚓️ { 💬(to: @USER) { 📂[ "Altceva." ] } }
        }
    }
}

➡️ 📄(paper: "Gala", id: @KRK_PAP_GALA) {
    📥(param: "dans", value: false)
    📥(param: "oaspete", value: "Kurt")
    ➡️ 👤(agent: "Ororo", id: @KRK_AGT_ORORO) {
        ➡️ 🔀 {
            ⚓️(condition: @ARGS::@DANS == true) {
                💬(to: @USER) { 📂[ "Dansăm." ] }
            }
            ⚓️ { 💬(to: @USER) { 📂[ "Doar privim." ] } }
        }
    }
    ➡️ 📌(set: "OASPETE", value: @ARGS::@OASPETE)
}
`;

async function workspace(extra = ""): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "genesis-args-"));
  writeFileSync(join(dir, "index.kn"), SCENE + extra);
  return dir;
}

describe("argumentele unui program 📄", () => {
  it("➡️ @SCENA(arg: …) dintr-un agent: valorile intră în context, agenții scenei rulează", async () => {
    const ws = await loadWorkspace(await workspace());
    assert.deepEqual(ws.problems, []);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const storm = ws.findAgent("Storm")!;
    const yes = await rt.input(storm, "gala cu dans");
    assert.equal(yes.messages.at(-1)!.text, "Dansăm.");
    assert.equal(yes.messages.at(-1)!.from, "Ororo");
    assert.match(
      yes.trace.join("\n"),
      /argumente: dans = true, oaspete = "Kurt"/,
    );
    const no = await rt.input(storm, "gala liniștită");
    assert.equal(no.messages.at(-1)!.text, "Doar privim.");
  });

  it("/run cu argumente și fără: cei nedați își iau valoarea implicită", async () => {
    const ws = await loadWorkspace(await workspace());
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const gala = ws.findEntity("@KRK_PAP_GALA")!;
    const a = await rt.run(gala, "", [
      { key: "dans", value: true },
      { key: "oaspete", value: "Xavier" },
    ]);
    assert.equal(a.messages.at(-1)!.text, "Dansăm.");
    assert.equal(rt.state.get("KRK_PAP_GALA")?.get("OASPETE"), "Xavier");
    const b = await rt.run(gala);
    assert.equal(b.messages.at(-1)!.text, "Doar privim.");
    // un argument necunoscut oprește rularea, cu motivul în trace
    const c = await rt.run(gala, "", [{ key: "muzica", value: true }]);
    assert.equal(c.status, "failure");
    assert.match(c.trace.join("\n"), /nu are parametrul «muzica»/);
  });

  it("la încărcare: parametru necunoscut sau lipsă, argumente la ce nu le primește, apel fără ➡️", async () => {
    const ws = await loadWorkspace(
      await workspace(`
🧠(concept: "Porți", id: @KRK_CON_PORTI) {
    ➡️ 💬(to: @USER) { 📂[ "Porțile." ] }
}
📄(paper: "Sala", id: @KRK_PAP_SALA) {
    📥(param: "cine")
    ➡️ 💬(to: @USER) { 📂[ "Sala." ] }
}
👤(agent: "Kurt", id: @KRK_AGT_KURT) {
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ~ "s") { ➡️ @KRK_PAP_SALA }
        ⚓️(condition: @INPUT ~ "a") { ➡️ @KRK_PAP_GALA(muzica: true) }
        ⚓️(condition: @INPUT ~ "b") { ➡️ @KRK_CON_PORTI(rapid: true) }
        ⚓️ { @KRK_PAP_GALA(dans: true) }
    }
}
`),
    );
    const texts = ws.issues.map((p) => p.message);
    assert.ok(
      texts.some((t) => /@KRK_PAP_SALA cere parametrul «cine»/.test(t)),
    );
    assert.ok(
      texts.some((t) => /@KRK_PAP_GALA nu are parametrul «muzica»/.test(t)),
    );
    assert.ok(
      texts.some((t) =>
        // un 🧠 cu pași e un protocol: primește argumente, dar doar cu parametri 📥
        /@KRK_CON_PORTI nu are parametri 📥: declară-i în el/.test(t),
      ),
    );
    assert.ok(
      texts.some((t) =>
        /@KRK_PAP_GALA e un program 📄: se cheamă ca pas/.test(t),
      ),
    );
  });

  it("un habitat cu pași ➡️ e semnalat: e namespace, nu program", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-habitat-"));
    writeFileSync(
      join(dir, "index.kn"),
      `📄(paper: "Workspace", id: @WORKSPACE) {
    📄(paper: "Krakoa", file: "krakoa.kn")
}
`,
    );
    writeFileSync(
      join(dir, "krakoa.kn"),
      `📄(paper: "Krakoa", id: @KRK_PAP_HAB) {
    ➡️ 💬(to: @USER) { 📂[ "Bun venit." ] }
}
`,
    );
    const ws = await loadWorkspace(dir);
    const warning = ws.issues.find((p) =>
      /e un habitat \(namespace\)/.test(p.message),
    );
    assert.ok(warning, JSON.stringify(ws.issues));
    assert.equal(warning.severity, "warning");
    assert.equal(warning.line, 2);
  });
});
