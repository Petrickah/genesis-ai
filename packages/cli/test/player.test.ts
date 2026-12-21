import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  listSongs,
  playerCommand,
  saveSong,
  slug,
  splitCommand,
} from "../src/player.ts";

describe("playerul de cântece", () => {
  it("implicit: afplay pe macOS, start pe Windows, xdg-open pe Linux", () => {
    assert.deepEqual(playerCommand("/m/a.mp3", {}, "darwin"), [
      "afplay",
      "/m/a.mp3",
    ]);
    assert.deepEqual(playerCommand("C:\\m\\a b.mp3", {}, "win32"), [
      "cmd",
      "/c",
      "start",
      '""',
      '"C:\\m\\a b.mp3"',
    ]);
    assert.deepEqual(playerCommand("/m/a.mp3", {}, "linux"), [
      "xdg-open",
      "/m/a.mp3",
    ]);
  });

  it("GENESIS_PLAYER: o comandă proprie, cu {file} sau la sfârșit; off îl oprește", () => {
    assert.deepEqual(
      playerCommand("/m/a.mp3", { GENESIS_PLAYER: "mpv --no-video" }, "linux"),
      ["mpv", "--no-video", "/m/a.mp3"],
    );
    assert.deepEqual(
      playerCommand(
        "/m/a.mp3",
        { GENESIS_PLAYER: 'vlc --play-and-exit "{file}"' },
        "darwin",
      ),
      ["vlc", "--play-and-exit", "/m/a.mp3"],
    );
    assert.equal(
      playerCommand("/m/a.mp3", { GENESIS_PLAYER: "off" }, "darwin"),
      null,
    );
    assert.deepEqual(splitCommand(`a "b c" 'd' ""`), ["a", "b c", "d", ""]);
  });

  it("saveSong: MP3-ul și versurile în music/, cu data și titlul în nume", async () => {
    const root = mkdtempSync(join(tmpdir(), "genesis-music-"));
    const file = await saveSong(
      root,
      {
        title: "Porțile",
        style: "folk-rock",
        sections: [{ part: "Verse", lines: ["Kurt sare"] }],
        performance: {
          audio: new Uint8Array([1, 2, 3]),
          format: "mp3",
          model: "test/lyria",
          title: "Gates of Krakoa",
          sections: [{ part: "Chorus", lines: ["Krakoa"] }],
        },
      },
      new Date(2026, 11, 21, 9, 5),
    );
    assert.equal(
      file,
      join(root, "music", "2026-12-21-0905-gates-of-krakoa.mp3"),
    );
    assert.deepEqual([...readFileSync(file!)], [1, 2, 3]);
    const md = readFileSync(file!.replace(/\.mp3$/, ".md"), "utf8");
    assert.match(md, /^# Gates of Krakoa/);
    assert.match(md, /\[Chorus\]\nKrakoa/);
    assert.deepEqual(await listSongs(root), [file]);
    // fără audio nu se salvează nimic
    assert.equal(await saveSong(root, { title: "x", sections: [] }), undefined);
    assert.ok(!existsSync(join(root, "music", "x.mp3")));
    assert.equal(slug("Ștrengarii din Hellfire!"), "strengarii-din-hellfire");
  });
});
