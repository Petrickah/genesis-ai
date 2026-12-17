import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { findUp, locate, readHome, writeHome } from "../src/home.ts";

describe("genesis de oriunde: alegerea workspace-ului", () => {
  const dirs = () => {
    const base = mkdtempSync(join(tmpdir(), "genesis-home-"));
    const ws = join(base, "vault");
    mkdirSync(join(ws, "agents", "deep"), { recursive: true });
    writeFileSync(join(ws, "index.kn"), "");
    const elsewhere = join(base, "altundeva");
    mkdirSync(elsewhere);
    const env = { XDG_CONFIG_HOME: join(base, "config") };
    return { ws, elsewhere, env };
  };

  it("dosarul curent sau un părinte cu index.kn", () => {
    const { ws, env } = dirs();
    assert.equal(findUp(join(ws, "agents", "deep")), ws);
    assert.deepEqual(locate(join(ws, "agents"), undefined, env), {
      root: ws,
      from: "dosarul curent",
    });
  });

  it("-w bate tot; apoi GENESIS_HOME; apoi „acasă”", () => {
    const { ws, elsewhere, env } = dirs();
    assert.equal(locate(elsewhere, undefined, env), undefined);
    assert.equal(readHome(env), undefined);
    assert.equal(writeHome(ws, env), ws);
    assert.equal(readHome(env), ws);
    assert.deepEqual(locate(elsewhere, undefined, env), {
      root: ws,
      from: "acasă",
    });
    assert.deepEqual(
      locate(elsewhere, undefined, { ...env, GENESIS_HOME: elsewhere }),
      { root: elsewhere, from: "GENESIS_HOME" },
    );
    assert.deepEqual(locate(elsewhere, "../vault", env), {
      root: ws,
      from: "argument",
    });
  });
});
