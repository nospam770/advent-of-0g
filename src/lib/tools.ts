// The function tools for `npm run tool`. No network here, and the paths can be swapped, so they are easy to test.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type OpenAI from "openai";
import { GIFTS_PATH, LOG_PATH, readLog } from "./log.js";

type Gift = { person: string; gift: string; added: string };

const KINDS = ["all", "decision", "revert"] as const;
type Kind = (typeof KINDS)[number];
type DecisionEntry = { kind: Exclude<Kind, "all">; timestamp: string; content: string };

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

export const TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "add_to_gift_list",
      description: "Add a gift idea for a person to the user's gift list.",
      parameters: {
        type: "object",
        properties: {
          person: { type: "string", description: "Who the gift is for" },
          gift: { type: "string", description: "The gift idea" },
        },
        required: ["person", "gift"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_decisions",
      description:
        "Search the [DECISION] and [REVERTED] entries the user recorded in the conversation log. " +
        "Returns matching entries word for word with their dates, oldest first. " +
        "Use it to check past decisions and to warn the user before they repeat an attempt they already reverted.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Keyword or exact phrase to find, in any case. Leave it out to get every entry of the chosen kind.",
          },
          kind: {
            type: "string",
            enum: [...KINDS],
            default: "all",
            description: "decision for [DECISION] entries, revert for [REVERTED] entries, all for both",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: MAX_LIMIT,
            default: DEFAULT_LIMIT,
            description: "The most entries to return. The most recent matches are kept.",
          },
        },
      },
    },
  },
];

type ToolOptions = { giftsPath?: string; logPath?: string; now?: () => string };

const fail = (error: string) => JSON.stringify({ ok: false, error });

/** The arguments as an object, or undefined when the model sent anything else. */
function parseArgs(rawArgs: string): Record<string, unknown> | undefined {
  try {
    const args: unknown = JSON.parse(rawArgs.trim() || "{}");
    return args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function addToGiftList(args: Partial<Gift>, path: string, now: () => string): string {
  if (!args.person || !args.gift) return fail("person and gift are required");
  const gifts = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Gift[]) : [];
  gifts.push({ person: args.person, gift: args.gift, added: now() });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(gifts, null, 2));
  return JSON.stringify({ ok: true, count: gifts.length, list: gifts.map((g) => `${g.person}: ${g.gift}`) });
}

function entryKind(content: string): DecisionEntry["kind"] | undefined {
  const text = content.trim().toUpperCase();
  if (text.startsWith("[DECISION]")) return "decision";
  if (text.startsWith("[REVERTED]")) return "revert";
  return undefined;
}

function searchDecisions(args: Record<string, unknown>, path: string): string {
  const kind = (args.kind ?? "all") as Kind;
  if (!KINDS.includes(kind)) return fail(`kind must be one of ${KINDS.join(", ")}`);
  const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const wanted = typeof args.limit === "number" ? Math.trunc(args.limit) : DEFAULT_LIMIT;
  const limit = Math.min(MAX_LIMIT, Math.max(1, wanted));

  const matches: DecisionEntry[] = [];
  for (const e of readLog(path)) {
    const found = e.role === "user" ? entryKind(e.content) : undefined;
    if (!found || (kind !== "all" && kind !== found)) continue;
    if (!e.content.toLowerCase().includes(query)) continue;
    matches.push({ kind: found, timestamp: e.timestamp, content: e.content });
  }
  const entries = matches.slice(-limit);
  return JSON.stringify({ ok: true, count: entries.length, totalMatches: matches.length, entries });
}

/** Runs one tool call and returns the JSON text that goes back to the model. */
export function runTool(name: string, rawArgs: string, opts: ToolOptions = {}): string {
  const args = parseArgs(rawArgs);
  if (!args) return fail("invalid JSON arguments");
  switch (name) {
    case "add_to_gift_list":
      return addToGiftList(args, opts.giftsPath ?? GIFTS_PATH, opts.now ?? (() => new Date().toISOString()));
    case "search_decisions":
      return searchDecisions(args, opts.logPath ?? LOG_PATH);
    default:
      return fail(`unknown tool ${name}`);
  }
}
