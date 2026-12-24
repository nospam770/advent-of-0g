// Offline: a fake fetch catches the request, so nothing leaves your machine.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BASE_URL, DEFAULT_SOURCE_ID, MODEL, SOURCE_HEADER, createClient, loadConfig } from "../src/lib/client.js";

describe("client", () => {
  it("agent.config.json keeps the campaign source id", () => {
    assert.equal(loadConfig().sourceId, DEFAULT_SOURCE_ID);
  });

  it("sends X-0G-Source-Id from agent.config.json on every request", async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input instanceof Request ? input.url : input), headers: new Headers(init?.headers) });
      const body = {
        id: "test",
        object: "chat.completion",
        created: 0,
        model: MODEL,
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
      };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const client = createClient(
      { name: "Comet", systemPrompt: "", sourceId: "advent-of-0g" },
      { apiKey: "test-key-not-real", fetch: fakeFetch, maxRetries: 0 },
    );
    await client.chat.completions.create({ model: MODEL, messages: [{ role: "user", content: "hi" }] });
    await client.chat.completions.create({ model: MODEL, messages: [{ role: "user", content: "again" }] });

    assert.equal(seen.length, 2);
    for (const req of seen) {
      assert.equal(req.url, `${BASE_URL}/chat/completions`);
      assert.equal(req.headers.get(SOURCE_HEADER), "advent-of-0g");
    }
  });

  it("falls back to the 0G card session key when ZG_API_KEY is missing", async () => {
    // Hide any real key first: the variables of this shell and a .env in this folder.
    const saved = Object.entries(process.env).filter(([name]) => /^(ZG_API_KEY$|IFY_ZEROG_KEY_)/.test(name));
    for (const [name] of saved) delete process.env[name];
    const cwd = process.cwd();
    const emptyDir = mkdtempSync(join(tmpdir(), "advent-of-0g-"));
    process.chdir(emptyDir);
    process.env.IFY_ZEROG_KEY_A1B2C3D4E5F6 = "card-key-not-real";
    try {
      const seen: { url: string; headers: Headers }[] = [];
      const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        seen.push({ url: String(input instanceof Request ? input.url : input), headers: new Headers(init?.headers) });
        return new Response(JSON.stringify({ object: "list", data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch;

      const client = createClient(
        { name: "Comet", systemPrompt: "", sourceId: DEFAULT_SOURCE_ID },
        { fetch: fakeFetch, maxRetries: 0 },
      );
      await client.models.list();

      assert.equal(seen.length, 1);
      assert.equal(seen[0]!.url, `${BASE_URL}/models`);
      assert.equal(seen[0]!.headers.get("authorization"), "Bearer card-key-not-real");
      assert.equal(seen[0]!.headers.get(SOURCE_HEADER), DEFAULT_SOURCE_ID);
    } finally {
      delete process.env.IFY_ZEROG_KEY_A1B2C3D4E5F6;
      for (const [name, value] of saved) process.env[name] = value;
      process.chdir(cwd);
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
