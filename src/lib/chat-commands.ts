// Pure helpers for `npm run chat`. No network and no files here, so they are easy to test.
import type { LogEntry } from "./log.js";
import { MEMORY_WRITE_TOKENS, MIN_SAVE_TOKENS, type Counter } from "./save-plan.js";

/** How many logged turns `/resume` and `/history` use when no number is given. */
export const DEFAULT_TURNS = 6;
const PREVIEW_CHARS = 80;

export type ChatCommand =
  | { kind: "empty" }
  | { kind: "say"; text: string }
  | { kind: "resume"; turns: number }
  | { kind: "history"; turns: number }
  | { kind: "help" }
  | { kind: "stats" }
  | { kind: "exit" }
  | { kind: "usage"; usage: string }
  | { kind: "unknown"; name: string };

const fmt = (n: number) => n.toLocaleString("en-US");

export const plural = (n: number, noun: string) => `${fmt(n)} ${noun}${n === 1 ? "" : "s"}`;

/** A whole number above 0, the default when blank, or undefined when it is neither. */
function parseTurns(raw: string): number | undefined {
  if (!raw) return DEFAULT_TURNS;
  const n = /^\d+$/.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** Turns one typed line into what the chat should do. Only "say" reaches the model. */
export function parseCommand(line: string): ChatCommand {
  const text = line.trim();
  if (!text) return { kind: "empty" };
  if (!text.startsWith("/")) return { kind: "say", text };

  const name = text.split(/\s/, 1)[0]!;
  const rest = text.slice(name.length).trim();
  switch (name.toLowerCase()) {
    case "/help":
      return { kind: "help" };
    case "/decision":
      if (!rest) return { kind: "usage", usage: "/decision <what you chose and why>" };
      return { kind: "say", text: `[DECISION] ${rest}` };
    case "/revert":
      if (!rest) return { kind: "usage", usage: "/revert <what you undid and why>" };
      return { kind: "say", text: `[REVERTED] ${rest}` };
    case "/resume": {
      const turns = parseTurns(rest);
      return turns ? { kind: "resume", turns } : { kind: "usage", usage: "/resume [number of turns, 1 or more]" };
    }
    case "/history": {
      const turns = parseTurns(rest);
      return turns ? { kind: "history", turns } : { kind: "usage", usage: "/history [number of turns, 1 or more]" };
    }
    case "/stats":
      return { kind: "stats" };
    case "/exit":
    case "/quit":
      return { kind: "exit" };
    default:
      return { kind: "unknown", name };
  }
}

/** Reads `--resume`, `--resume 10` or `--resume=10`. Undefined when the flag is not there. */
export function parseResumeArg(argv: string[]): number | undefined {
  const at = argv.findIndex((arg) => arg === "--resume" || arg.startsWith("--resume="));
  if (at < 0) return undefined;
  const next = argv[at + 1] ?? "";
  const raw = argv[at] === "--resume" ? (next.startsWith("--") ? "" : next) : argv[at]!.slice("--resume=".length);
  const turns = parseTurns(raw);
  if (!turns) throw new Error(`--resume needs a number of turns, 1 or more (got "${raw}").`);
  return turns;
}

export function formatHelp(): string {
  return [
    "/decision <text>  record a choice and its reason as [DECISION]",
    "/revert <text>    record what you undid and why as [REVERTED]",
    `/resume [n]       bring the last n turns of earlier sessions into this chat (default ${DEFAULT_TURNS})`,
    `/history [n]      show the last n logged turns (default ${DEFAULT_TURNS})`,
    "/stats            count turns and tokens, and progress toward the Door III save",
    "/help             show this list",
    "/exit, /quit      stop",
  ].join("\n");
}

export function formatBanner(name: string, model: string, logTurns: number, logPath: string): string {
  return [
    `=== ${name} on ${model} ===`,
    "I keep your decisions, your reverted attempts, and the reasons for both.",
    `Log: ${logPath} (${plural(logTurns, "turn")} so far)`,
    "",
    formatHelp(),
    "",
  ].join("\n");
}

/** One line of at most `max` characters, with every run of whitespace as one space. */
export function preview(text: string, max = PREVIEW_CHARS): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

/** "12-24 21:03" in local time, or dashes when the log line has no usable timestamp. */
export function shortTime(timestamp: string): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return "--";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The last `turns` entries, one line each, numbered by their place in the log. */
export function formatHistory(log: LogEntry[], turns: number, agentName: string): string {
  if (!log.length) return "The log is empty.";
  const shown = log.slice(-turns);
  const first = log.length - shown.length + 1;
  return shown
    .map((e, i) => `#${first + i}  ${shortTime(e.timestamp)}  ${e.role === "user" ? "You" : agentName}: ${preview(e.content)}`)
    .join("\n");
}

export type ChatStats = {
  userTurns: number;
  assistantTurns: number;
  logTurns: number;
  logTokens: number;
  /** Progress to the memory write size, 0 to 100, rounded down so 100 always means reached. */
  percent: number;
  tokensToGo: number;
};

export function chatStats(session: { role: string }[], log: LogEntry[], count: Counter): ChatStats {
  const logTokens = log.reduce((n, e) => n + count(e.content), 0);
  return {
    userTurns: session.filter((m) => m.role === "user").length,
    assistantTurns: session.filter((m) => m.role === "assistant").length,
    logTurns: log.length,
    logTokens,
    percent: Math.min(100, Math.floor((logTokens * 1000) / MEMORY_WRITE_TOKENS) / 10),
    tokensToGo: Math.max(0, MEMORY_WRITE_TOKENS - logTokens),
  };
}

export function formatStats(s: ChatStats): string {
  return [
    `This session: ${s.userTurns} user, ${s.assistantTurns} assistant`,
    `Log: ${plural(s.logTurns, "turn")}, about ${plural(s.logTokens, "token")}`,
    `Door III: ${s.percent.toFixed(1)}% of ${fmt(MEMORY_WRITE_TOKENS)} tokens, ${fmt(s.tokensToGo)} to go ` +
      `(npm run save sends from ${fmt(MIN_SAVE_TOKENS)}, notes included)`,
  ].join("\n");
}
