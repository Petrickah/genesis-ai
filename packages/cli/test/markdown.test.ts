import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Chalk } from "chalk";
import { renderMarkdown } from "../src/markdown.ts";

// cu culori forțate, ca testele să vadă stilurile și unde nu e TTY
const color = new Chalk({ level: 1 });

describe("markdown în consolă", () => {
  it("bold, italic și cod devin stiluri; marcajele dispar", () => {
    const out = renderMarkdown(
      "Decizia mea: **nu accepta oferta**, *încă*. Vezi `limits.md`.",
      color,
    );
    assert.equal(
      out,
      `Decizia mea: ${color.bold("nu accepta oferta")}, ${color.italic("încă")}. Vezi ${color.cyan("limits.md")}.`,
    );
  });

  it("listele, titlurile și citatele; id-urile cu _ rămân neatinse", () => {
    // fără culori: rămâne doar textul
    const plain = renderMarkdown(
      "## Plan\n- primul pas\n* al doilea\n> citat\nVorbește cu @GEN_AGT_CYPHER și __acum__.\n```\nx = **1**\n```",
      new Chalk({ level: 0 }),
    );
    assert.equal(
      plain,
      "Plan\n• primul pas\n• al doilea\n│ citat\nVorbește cu @GEN_AGT_CYPHER și acum.\n  x = **1**",
    );
  });
});
