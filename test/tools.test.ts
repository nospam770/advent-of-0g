// Offline tests: no network, no API key, no cost, and the real data/ folder is never touched.
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { appendJsonl, type LogEntry } from "../src/lib/log.js";
import { TOOLS, runTool } from "../src/lib/tools.js";

let dir: string;
let giftsPath: string;
let logPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "advent-tools-"));
  giftsPath = join(dir, "nested", "gifts.json");
  logPath = join(dir, "log.jsonl");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const NOW = "2026-12-24T10:00:00.000Z";
const run = (name: string, args: unknown) =>
  JSON.parse(runTool(name, JSON.stringify(args), { giftsPath, logPath, now: () => NOW }));

describe("TOOLS", () => {
  it("offers the gift list and the decision search", () => {
    const names = TOOLS.map((t) => (t.type === "function" ? t.function.name : t.type));
    assert.deepEqual(names, ["add_to_gift_list", "search_decisions"]);
  });
});

describe("add_to_gift_list", () => {
  it("adds a gift and creates the folder when needed", () => {
    assert.deepEqual(run("add_to_gift_list", { person: "sister", gift: "scarf" }), {
      ok: true,
      count: 1,
      list: ["sister: scarf"],
    });
    assert.deepEqual(JSON.parse(readFileSync(giftsPath, "utf8")), [{ person: "sister", gift: "scarf", added: NOW }]);
  });

  it("keeps earlier gifts across calls", () => {
    run("add_to_gift_list", { person: "sister", gift: "scarf" });
    assert.deepEqual(run("add_to_gift_list", { person: "dad", gift: "book" }), {
      ok: true,
      count: 2,
      list: ["sister: scarf", "dad: book"],
    });
  });

  it("needs both person and gift, and writes nothing without them", () => {
    for (const args of [{}, { person: "sister" }, { gift: "scarf" }, { person: "", gift: "scarf" }]) {
      assert.deepEqual(run("add_to_gift_list", args), { ok: false, error: "person and gift are required" });
    }
    assert.equal(existsSync(giftsPath), false);
  });
});

describe("search_decisions", () => {
  const at = (minute: number) => `2026-12-24T10:${String(minute).padStart(2, "0")}:00.000Z`;
  const log = (role: LogEntry["role"], content: string, minute: number) =>
    appendJsonl(logPath, { role, content, timestamp: at(minute) } satisfies LogEntry);
  const search = (args: object = {}) => run("search_decisions", args);
  const contents = (args: object = {}) => search(args).entries.map((e: { content: string }) => e.content);

  const SQLITE = "[DECISION] Use SQLite: one file is enough";
  const REDIS = "[REVERTED] Redis cache, stale reads";
  const PORT = "  [decision] Keep port 8080\nRedis is not needed";

  function seed(): void {
    log("user", SQLITE, 1);
    log("assistant", "[DECISION] Noted: SQLite.", 2);
    log("user", "Why did we drop Redis?", 3);
    log("user", REDIS, 4);
    log("user", "Is [DECISION] a tag for SQLite?", 5);
    log("user", PORT, 6);
  }

  it("returns tagged user entries word for word with kind and date, and nothing else", () => {
    seed();
    const expected = {
      ok: true,
      count: 3,
      totalMatches: 3,
      entries: [
        { kind: "decision", timestamp: at(1), content: SQLITE },
        { kind: "revert", timestamp: at(4), content: REDIS },
        { kind: "decision", timestamp: at(6), content: PORT },
      ],
    };
    assert.deepEqual(search(), expected);
    assert.deepEqual(search({ query: "   " }), expected);
    assert.deepEqual(JSON.parse(runTool("search_decisions", "", { logPath })), expected);
  });

  it("filters by kind", () => {
    seed();
    assert.deepEqual(contents({ kind: "decision" }), [SQLITE, PORT]);
    assert.deepEqual(contents({ kind: "revert" }), [REDIS]);
    assert.deepEqual(contents({ kind: "all" }), [SQLITE, REDIS, PORT]);
  });

  it("reports a kind it does not know", () => {
    seed();
    assert.deepEqual(search({ kind: "maybe" }), { ok: false, error: "kind must be one of all, decision, revert" });
  });

  it("matches the query in any case, together with kind", () => {
    seed();
    assert.deepEqual(contents({ query: "sqlite" }), [SQLITE]);
    assert.deepEqual(contents({ query: " STALE reads " }), [REDIS]);
    assert.deepEqual(contents({ query: "redis" }), [REDIS, PORT]);
    assert.deepEqual(contents({ query: "redis", kind: "revert" }), [REDIS]);
    assert.deepEqual(search({ query: "postgres" }), { ok: true, count: 0, totalMatches: 0, entries: [] });
  });

  it("keeps the most recent entries, 10 by default and 1 to 50", () => {
    for (let i = 0; i < 55; i++) log("user", `[DECISION] number ${i}`, i);
    const last = search({ limit: 2 });
    assert.equal(last.count, 2);
    assert.equal(last.totalMatches, 55);
    assert.deepEqual(contents({ limit: 2 }), ["[DECISION] number 53", "[DECISION] number 54"]);
    assert.equal(search().count, 10);
    assert.equal(search({ limit: 0 }).count, 1);
    assert.equal(search({ limit: -5 }).count, 1);
    assert.equal(search({ limit: 999 }).count, 50);
  });

  it("returns no entries for a missing or empty log", () => {
    const none = { ok: true, count: 0, totalMatches: 0, entries: [] };
    assert.deepEqual(search(), none);
    writeFileSync(logPath, "");
    assert.deepEqual(search(), none);
  });
});

describe("runTool", () => {
  it("reports arguments that are not a JSON object instead of throwing", () => {
    for (const raw of ["{", "not json", "null", "[]", '"text"']) {
      for (const name of ["add_to_gift_list", "search_decisions"]) {
        const result = JSON.parse(runTool(name, raw, { giftsPath, logPath }));
        assert.deepEqual(result, { ok: false, error: "invalid JSON arguments" }, `${name} ${raw}`);
      }
    }
  });

  it("reports an unknown tool", () => {
    assert.deepEqual(run("fly_sleigh", {}), { ok: false, error: "unknown tool fly_sleigh" });
  });
});
