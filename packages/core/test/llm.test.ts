import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createProvider } from "../src/index.ts";

describe("providerul LLM, după mediu", () => {
  it("fără nimic: mock; cu cheie: OpenRouter", () => {
    assert.equal(createProvider({}).name, "mock");
    assert.equal(
      createProvider({ OPENROUTER_API_KEY: "k" }).name,
      "openrouter",
    );
  });

  it("GENESIS_LLM_URL: un server local compatibil OpenAI, cu modelul forțat", async () => {
    const seen: { url?: string; auth?: string; body?: { model: string } } = {};
    const server = createServer((req, res) => {
      let data = "";
      req.on("data", (c: Buffer) => (data += c.toString()));
      req.on("end", () => {
        seen.url = req.url;
        seen.auth = req.headers.authorization;
        seen.body = JSON.parse(data) as { model: string };
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({ choices: [{ message: { content: "salut" } }] }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      const llm = createProvider({
        GENESIS_LLM_URL: `http://127.0.0.1:${port}/v1/`,
        GENESIS_LLM_MODEL: "qwen3:14b",
        OPENROUTER_API_KEY: "nu se folosește",
      });
      assert.equal(llm.name, `127.0.0.1:${port} · qwen3:14b`);
      const text = await llm.complete({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "hei" }],
      });
      assert.equal(text, "salut");
      assert.equal(seen.url, "/v1/chat/completions");
      assert.equal(seen.auth, undefined); // cheia OpenRouter nu pleacă la alt server
      assert.equal(seen.body?.model, "qwen3:14b");
    } finally {
      server.close();
    }
  });

  it("un server oprit: eroare clară", async () => {
    const llm = createProvider({ GENESIS_LLM_URL: "http://127.0.0.1:9/v1" });
    await assert.rejects(
      llm.complete({ model: "x", messages: [] }),
      /nu răspunde .*Serverul e pornit\?/,
    );
  });
});
