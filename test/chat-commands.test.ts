// Offline tests: no network, no API key, no cost, and the real data/ folder is never read.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  DEFAULT_TURNS,
  chatStats,
  formatBanner,
  formatHelp,
  formatHistory,
  formatStats,
  parseCommand,
  parseResumeArg,
  preview,
  shortTime,
} from "../src/lib/chat-commands.js";
import type { LogEntry } from "../src/lib/log.js";
import { MEMORY_WRITE_TOKENS } from "../src/lib/save-plan.js";
import { countTokens } from "../src/lib/tokens.js";

// Built from local time, so the expected "12-24 21:03" holds in every time zone.
const at = (minute: number) => new Date(2026, 11, 24, 21, minute).toISOString();
const entry = (role: LogEntry["role"], content: string, minute = 3): LogEntry => ({ role, content, timestamp: at(minute) });

describe("parseCommand", () => {
  it("sends plain text as it is, trimmed", () => {
    assert.deepEqual(parseCommand("  why did we pick SQLite?  "), { kind: "say", text: "why did we pick SQLite?" });
    assert.deepEqual(parseCommand("use /help if stuck"), { kind: "say", text: "use /help if stuck" });
  });

  it("ignores blank lines", () => {
    assert.deepEqual(parseCommand(""), { kind: "empty" });
    assert.deepEqual(parseCommand(" \t "), { kind: "empty" });
  });

  it("tags /decision and /revert messages", () => {
    assert.deepEqual(parseCommand("/decision Use SQLite: one file is enough"), {
      kind: "say",
      text: "[DECISION] Use SQLite: one file is enough",
    });
    assert.deepEqual(parseCommand("/revert   Redis cache, stale reads "), {
      kind: "say",
      text: "[REVERTED] Redis cache, stale reads",
    });
  });

  it("shows usage and sends nothing when /decision or /revert has no text", () => {
    for (const line of ["/decision", "/decision   ", "/revert", "/revert\t"]) {
      const command = parseCommand(line);
      assert.equal(command.kind, "usage", line);
      assert.ok(command.kind === "usage" && command.usage.startsWith(line.trim()));
    }
  });

  it("reads the number for /resume and /history, 6 by default", () => {
    assert.equal(DEFAULT_TURNS, 6);
    assert.deepEqual(parseCommand("/resume"), { kind: "resume", turns: 6 });
    assert.deepEqual(parseCommand("/resume 12"), { kind: "resume", turns: 12 });
    assert.deepEqual(parseCommand("/history"), { kind: "history", turns: 6 });
    assert.deepEqual(parseCommand("/history 2"), { kind: "history", turns: 2 });
  });

  it("shows usage for a number that makes no sense", () => {
    for (const bad of ["0", "-3", "2.5", "all", "3 4", "99999999999999999999"]) {
      assert.equal(parseCommand(`/resume ${bad}`).kind, "usage", bad);
      assert.equal(parseCommand(`/history ${bad}`).kind, "usage", bad);
    }
  });

  it("knows /help, /stats, /exit and /quit, in any case", () => {
    assert.deepEqual(parseCommand("/help"), { kind: "help" });
    assert.deepEqual(parseCommand("/stats"), { kind: "stats" });
    assert.deepEqual(parseCommand("/exit"), { kind: "exit" });
    assert.deepEqual(parseCommand("/quit"), { kind: "exit" });
    assert.deepEqual(parseCommand("/EXIT"), { kind: "exit" });
  });

  it("reports an unknown command instead of sending it", () => {
    assert.deepEqual(parseCommand("/decisions use SQLite"), { kind: "unknown", name: "/decisions" });
    assert.deepEqual(parseCommand("/"), { kind: "unknown", name: "/" });
  });
});

describe("parseResumeArg", () => {
  it("is undefined without the flag", () => {
    assert.equal(parseResumeArg([]), undefined);
    assert.equal(parseResumeArg(["10"]), undefined);
  });

  it("reads --resume, --resume 10 and --resume=10", () => {
    assert.equal(parseResumeArg(["--resume"]), DEFAULT_TURNS);
    assert.equal(parseResumeArg(["--resume", "10"]), 10);
    assert.equal(parseResumeArg(["--resume=10"]), 10);
    assert.equal(parseResumeArg(["--resume", "--other"]), DEFAULT_TURNS);
  });

  it("rejects a value that is not a number of turns", () => {
    for (const argv of [["--resume", "0"], ["--resume", "abc"], ["--resume=-1"]]) {
      assert.throws(() => parseResumeArg(argv), /--resume needs a number of turns/);
    }
  });
});

describe("formatHistory", () => {
  const log = [entry("user", "one", 1), entry("assistant", "two", 2), entry("user", "three\n\n  lines", 3)];

  it("shows the last n turns with their place in the log, time and speaker", () => {
    assert.equal(formatHistory(log, 2, "Vesper"), "#2  12-24 21:02  Vesper: two\n#3  12-24 21:03  You: three lines");
  });

  it("shows the whole log when n is larger, and says when it is empty", () => {
    assert.equal(formatHistory(log, 50, "Vesper").split("\n").length, 3);
    assert.equal(formatHistory([], 6, "Vesper"), "The log is empty.");
  });

  it("cuts long previews without splitting an emoji", () => {
    assert.equal(preview("abcdef", 6), "abcdef");
    assert.equal(preview("abcdefg", 6), "abcde…");
    assert.equal(preview("🎄🎄🎄🎄", 3), "🎄🎄…");
  });

  it("survives a missing or broken timestamp", () => {
    assert.equal(shortTime(""), "--");
    assert.equal(shortTime("not a date"), "--");
  });
});

describe("stats", () => {
  const oneEach = (text: string) => text.length;

  it("counts session turns, log turns and log tokens", () => {
    const session = [{ role: "user" }, { role: "assistant" }, { role: "user" }];
    const stats = chatStats(session, [entry("user", "12345"), entry("assistant", "123")], oneEach);
    assert.deepEqual(stats, {
      userTurns: 2,
      assistantTurns: 1,
      logTurns: 2,
      logTokens: 8,
      percent: 0,
      tokensToGo: 65_528,
    });
  });

  it("measures progress toward 65,536 tokens and never rounds up to 100%", () => {
    assert.equal(MEMORY_WRITE_TOKENS, 65_536);
    const percent = (tokens: number) => chatStats([], [entry("user", "x")], () => tokens).percent;
    assert.equal(percent(16_384), 25);
    assert.equal(percent(65_535), 99.9);
    assert.equal(percent(65_536), 100);
    assert.equal(percent(200_000), 100);
  });

  it("prints the numbers", () => {
    const text = formatStats(chatStats([{ role: "user" }], [entry("user", "x")], () => 16_384));
    assert.match(text, /This session: 1 user, 0 assistant/);
    assert.match(text, /Log: 1 turn, about 16,384 tokens/);
    assert.match(text, /25\.0% of 65,536 tokens, 49,152 to go/);
  });

  it("counts text that looks like a special token instead of throwing", () => {
    const stats = chatStats([], [entry("user", "the model printed <|endoftext|> again")], countTokens);
    assert.ok(stats.logTokens > 5);
  });
});

describe("banner and help", () => {
  it("names the agent, the model and the log size, and lists every command", () => {
    const banner = formatBanner("Vesper", "0gm-2.0", 12, "data/log.jsonl");
    assert.match(banner, /Vesper on 0gm-2\.0/);
    assert.match(banner, /data\/log\.jsonl \(12 turns so far\)/);
    for (const name of ["/decision", "/revert", "/resume", "/history", "/stats", "/help", "/exit", "/quit"]) {
      assert.ok(formatHelp().includes(name), name);
      assert.ok(banner.includes(name), name);
    }
  });
});
