import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createComposer,
  loadWorkspace,
  musicPrompt,
  OpenRouterComposer,
  parsePerformedText,
  parseSong,
  Runtime,
  songText,
  type Composer,
  type CompletionRequest,
  type LlmProvider,
} from "../src/index.ts";

const SONG_JSON = {
  title: "Porțile din Krakoa",
  style: "Upbeat folk-rock, acoustic guitar, handclaps, warm male vocals",
  sections: [
    { part: "Verse", lines: ["Kurt sare prin poartă", "Storm cheamă furtuna"] },
    { part: "Chorus", lines: ["Krakoa ne cheamă acasă"] },
  ],
};

/** Ce trimite Lyria lângă audio (inventat, în aceeași formă). */
const PERFORMED = `# Gates of Krakoa
> A bright folk-rock anthem with stomping handclaps.
> is_full_song: true
> duration_secs: 95

## Verse

> Strummed acoustic guitar and a steady bass.

Kurt sare prin poartă
Storm cheamă furtuna

## Chorus

> Full band, group vocals.

Krakoa ne cheamă acasă
`;

describe("cântecul: versurile", () => {
  it("parseSong citește JSON-ul (și dintr-un bloc ```json)", () => {
    const song = parseSong(
      "```json\n" + JSON.stringify(SONG_JSON) + "\n```",
      "rezervă",
    )!;
    assert.equal(song.title, "Porțile din Krakoa");
    assert.equal(song.style, SONG_JSON.style);
    assert.deepEqual(
      song.sections.map((s) => s.part),
      ["Verse", "Chorus"],
    );
  });

  it("parseSong primește și versuri simple, cu părțile marcate", () => {
    const song = parseSong(
      "# Gala\n[Verse]\nEmma râde\nMagneto tace\n\n[Chorus]\nHellfire arde",
      "rezervă",
    )!;
    assert.equal(song.title, "Gala");
    assert.deepEqual(song.sections, [
      { part: "Verse", lines: ["Emma râde", "Magneto tace"] },
      { part: "Chorus", lines: ["Hellfire arde"] },
    ]);
    assert.equal(parseSong("   ", "x"), null);
    assert.equal(parseSong("un singur rând", "Titlu")!.title, "Titlu");
  });

  it("musicPrompt: stilul, titlul și versurile pe părți", () => {
    const prompt = musicPrompt(parseSong(JSON.stringify(SONG_JSON), "x")!);
    assert.match(prompt, /^Upbeat folk-rock/);
    assert.match(prompt, /Title: "Porțile din Krakoa"/);
    assert.match(
      prompt,
      /\[Verse\]\nKurt sare prin poartă\nStorm cheamă furtuna/,
    );
    assert.match(prompt, /\[Chorus\]\nKrakoa ne cheamă acasă/);
  });

  it("parsePerformedText: titlul, descrierea, durata și părțile cu indicații", () => {
    const heard = parsePerformedText(PERFORMED);
    assert.equal(heard.title, "Gates of Krakoa");
    assert.equal(
      heard.style,
      "A bright folk-rock anthem with stomping handclaps.",
    );
    assert.equal(heard.seconds, 95);
    assert.deepEqual(heard.sections[0], {
      part: "Verse",
      note: "Strummed acoustic guitar and a steady bass.",
      lines: ["Kurt sare prin poartă", "Storm cheamă furtuna"],
    });
    assert.equal(heard.sections[1]!.lines[0], "Krakoa ne cheamă acasă");
  });
});

/** Un flux SSE fals: bucățile de audio (base64), textul și costul. */
function sseFetch(sent: unknown[], chunks: object[]): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    const text =
      chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") +
      "data: [DONE]\n\n";
    // trimis în bucăți mici, ca o linie să se rupă între două citiri
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7)
          controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      },
    });
    return new Response(stream, { status: 200 });
  }) as typeof fetch;
}

describe("cântecul: modelul de muzică", () => {
  it("OpenRouterComposer: cerere cu audio și stream, bucățile decodate separat", async () => {
    const sent: Record<string, unknown>[] = [];
    const composer = new OpenRouterComposer({
      key: "k",
      model: "google/lyria-4",
      fetcher: sseFetch(sent, [
        { choices: [{ delta: { content: "# Titlu\n" } }] },
        {
          choices: [
            {
              delta: {
                audio: { data: Buffer.from([1, 2]).toString("base64") },
              },
            },
          ],
        },
        {
          choices: [
            { delta: { audio: { data: Buffer.from([3]).toString("base64") } } },
          ],
        },
        { choices: [{ delta: { content: "## Verse\nla la" } }] },
        {
          choices: [],
          usage: { prompt_tokens: 40, completion_tokens: 0, cost: 0.1 },
        },
      ]),
    });
    const out = await composer.compose({ prompt: "cântă" });
    assert.deepEqual([...out.audio], [1, 2, 3]);
    assert.equal(out.text, "# Titlu\n## Verse\nla la");
    assert.equal(sent[0]!.model, "google/lyria-4");
    assert.deepEqual(sent[0]!.modalities, ["audio", "text"]);
    assert.equal(sent[0]!.stream, true);
    const [row] = composer.usage.entries();
    assert.equal(row!.purpose, "cântec");
    assert.equal(row!.cost, 0.1);
  });

  it("OpenRouterComposer: o eroare în flux sau un flux fără audio aruncă", async () => {
    const failing = new OpenRouterComposer({
      key: "k",
      model: "m",
      fetcher: sseFetch([], [{ error: { message: "refuzat" } }]),
    });
    await assert.rejects(failing.compose({ prompt: "x" }), /refuzat/);
    const silent = new OpenRouterComposer({
      key: "k",
      model: "m",
      fetcher: sseFetch(
        [],
        [{ choices: [{ delta: { content: "doar text" } }] }],
      ),
    });
    await assert.rejects(silent.compose({ prompt: "x" }), /fără audio/);
  });

  it("createComposer: cheia OpenRouter, modelul din mediu, oprit cu GENESIS_MUSIC=off", () => {
    assert.equal(createComposer({}), undefined);
    assert.equal(
      createComposer({ OPENROUTER_API_KEY: "k" })!.model,
      "google/lyria-4",
    );
    assert.equal(
      createComposer({
        OPENROUTER_API_KEY: "k",
        GENESIS_MUSIC_MODEL: "google/lyria-3-clip-preview",
      })!.model,
      "google/lyria-3-clip-preview",
    );
    assert.equal(
      createComposer({ OPENROUTER_API_KEY: "k", GENESIS_MUSIC: "off" }),
      undefined,
    );
  });
});

/** Un LLM care scrie mereu același cântec și ține minte cererile. */
class SongWriter implements LlmProvider {
  readonly name = "scriitor";
  readonly requests: CompletionRequest[] = [];
  async complete(request: CompletionRequest): Promise<string> {
    this.requests.push(request);
    return JSON.stringify(SONG_JSON);
  }
}

async function songWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), "genesis-song-"));
  writeFileSync(
    join(dir, "index.kn"),
    `👤(agent: "Cypher", id: @KRK_AGT_CYPHER) {
    🔀(on: "INPUT") {
        ⚓️ {
            💬(type: "Song", to: @USER, format: "song") { 📝[ "Cântă despre porți." ] }
        }
    }
}
`,
  );
  return loadWorkspace(dir);
}

describe('cântecul în runtime: 💬(format: "song")', () => {
  it("agentul scrie versurile, modelul de muzică le cântă", async () => {
    const ws = await songWorkspace();
    const llm = new SongWriter();
    const prompts: string[] = [];
    const composer: Composer = {
      name: "muzică · test",
      model: "test/lyria",
      async compose({ prompt }) {
        prompts.push(prompt);
        return {
          audio: new Uint8Array([9, 9]),
          format: "mp3",
          model: "test/lyria",
          text: PERFORMED,
        };
      },
    };
    const rt = new Runtime(ws, { llm, defaultModel: "t", composer });
    await rt.start();
    const r = await rt.input(ws.findAgent("Cypher")!, "cântă ceva");
    const m = r.messages.at(-1)!;
    // promptul cere formatul de cântec, ultimul
    const system = llm.requests[0]!.messages[0]!.content;
    assert.match(system, /Format: răspunde doar cu JSON: \{"title"/);
    // modelul de muzică primește versurile agentului
    assert.match(prompts[0]!, /Kurt sare prin poartă/);
    assert.equal(m.song!.title, "Porțile din Krakoa");
    assert.deepEqual([...m.song!.performance!.audio], [9, 9]);
    assert.equal(m.song!.performance!.title, "Gates of Krakoa");
    assert.equal(m.song!.performance!.seconds, 95);
    assert.equal(m.text, songText(m.song!));
    assert.match(
      r.trace.join("\n"),
      /🎵 test\/lyria cântă „Porțile din Krakoa”/,
    );
  });

  it("fără model de muzică sau cu o eroare, versurile rămân", async () => {
    const ws = await songWorkspace();
    const quiet = new Runtime(ws, { llm: new SongWriter(), defaultModel: "t" });
    await quiet.start();
    const a = await quiet.input(ws.findAgent("Cypher")!, "cântă");
    assert.equal(a.messages.at(-1)!.song!.performance, undefined);
    assert.match(a.trace.join("\n"), /fără model de muzică: doar versurile/);

    const broken = new Runtime(ws, {
      llm: new SongWriter(),
      defaultModel: "t",
      composer: {
        name: "muzică · x",
        model: "x",
        compose: () => Promise.reject(new Error("402: fără credit")),
      },
    });
    await broken.start();
    const b = await broken.input(ws.findAgent("Cypher")!, "cântă");
    const m = b.messages.at(-1)!;
    assert.equal(b.status, "success");
    assert.equal(m.song!.error, "402: fără credit");
    assert.match(m.text, /Kurt sare prin poartă/);
  });
});
