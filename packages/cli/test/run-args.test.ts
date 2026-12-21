import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitRunArgs } from "../src/commands.ts";

describe("/run cu argumente", () => {
  it("fără paranteze: numele și textul, ca înainte", () => {
    assert.deepEqual(splitRunArgs("@KRK_PAP_GALA hai la dans"), {
      name: "@KRK_PAP_GALA",
      args: [],
      text: "hai la dans",
    });
  });

  it("cu paranteze: argumentele citite ca în KN, apoi textul", () => {
    const call = splitRunArgs(
      '@KRK_PAP_GALA(dans: true, oaspete: "Kurt (din Bamf)") salut',
    );
    assert.ok(typeof call !== "string");
    assert.equal(call.name, "@KRK_PAP_GALA");
    assert.equal(call.text, "salut");
    assert.deepEqual(
      call.args.map((a) => [a.key, a.value]),
      [
        ["dans", true],
        ["oaspete", "Kurt (din Bamf)"],
      ],
    );
  });

  it("o paranteză neînchisă sau argumente greșite dau un mesaj, nu o excepție", () => {
    assert.match(
      String(splitRunArgs("@X(dans: true")),
      /paranteza de închidere/,
    );
    assert.match(String(splitRunArgs("@X(dans: )")), /Nu pot citi argumentele/);
  });
});
