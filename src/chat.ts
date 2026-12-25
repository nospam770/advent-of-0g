// Vesper's chat: a streamed, multi-turn conversation that keeps decisions and
// reverted attempts. Every turn goes to data/log.jsonl. Type /help for commands.
// Usage: npm run chat   (or npm run chat -- --resume 10)
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import type OpenAI from "openai";
import {
  chatStats,
  formatBanner,
  formatHelp,
  formatHistory,
  formatStats,
  parseCommand,
  parseResumeArg,
  plural,
} from "./lib/chat-commands.js";
import { MODEL, createClient, loadConfig, systemMessage } from "./lib/client.js";
import { LOG_PATH, type LogEntry, logTurn, readLog } from "./lib/log.js";
import { countTokens } from "./lib/tokens.js";

let resumeAtStart: number | undefined;
try {
  resumeAtStart = parseResumeArg(process.argv.slice(2));
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const config = loadConfig();
const client = createClient(config);

// The system message, then `resumed` turns from earlier sessions, then this session.
const messages: OpenAI.ChatCompletionMessageParam[] = [{ role: "system", content: systemMessage(config) }];
let resumed = 0;
let added = 0;

// Read once, before this session logs anything, so /resume never repeats a turn
// that is already in `messages`.
const earlier = readLog();

function record(role: LogEntry["role"], content: string): void {
  logTurn(role, content);
  added++;
}

function resume(turns: number): void {
  const history = earlier.slice(-turns);
  messages.splice(1, resumed, ...history.map(({ role, content }) => ({ role, content })));
  resumed = history.length;
  if (!resumed) {
    console.log("Nothing to resume: there are no turns from earlier sessions.\n");
    return;
  }
  const tokens = history.reduce((n, e) => n + countTokens(e.content), 0);
  console.log(`Resumed ${plural(resumed, "turn")} from earlier sessions (about ${plural(tokens, "token")}).\n`);
}

async function say(text: string): Promise<void> {
  messages.push({ role: "user", content: text });
  record("user", text);

  stdout.write(`${config.name}: `);
  let reply = "";
  try {
    const stream = await client.chat.completions.create({ model: MODEL, messages, stream: true });
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content ?? "";
      reply += delta;
      stdout.write(delta);
    }
  } catch (err) {
    console.error(`\n[error] ${(err as Error).message}`);
    messages.pop();
    return;
  }
  stdout.write("\n\n");

  messages.push({ role: "assistant", content: reply });
  record("assistant", reply);
}

function printSummary(): void {
  console.log(`\n${plural(added, "turn")} added this session, ${plural(readLog().length, "turn")} in ${LOG_PATH}.`);
}

console.log(formatBanner(config.name, MODEL, earlier.length, LOG_PATH));
if (resumeAtStart) resume(resumeAtStart);

// Reading `rl` as an async iterator queues the lines that arrive while a reply is
// streaming. rl.question() would drop them, and fail once piped input has ended.
// Keep this free of `await` until the loop starts, or early lines are lost.
const interactive = Boolean(stdin.isTTY);
const rl = createInterface({ input: stdin, output: stdout, terminal: interactive && Boolean(stdout.isTTY) });
let closed = false;
rl.on("close", () => {
  closed = true;
});
rl.on("SIGINT", () => {
  rl.close();
  printSummary();
  process.exit(0);
});

const label = () => `You [#${messages.slice(1 + resumed).filter((m) => m.role === "user").length + 1}]: `;
function prompt(): void {
  if (!interactive || closed) return;
  rl.setPrompt(label());
  rl.prompt();
}

prompt();
for await (const line of rl) {
  const command = parseCommand(line);
  // Piped input is not echoed by a terminal, so show it to keep the transcript readable.
  if (!interactive && command.kind !== "empty") console.log(`${label()}${line.trim()}`);
  if (command.kind === "exit") break;

  switch (command.kind) {
    case "empty":
      break;
    case "say":
      await say(command.text);
      break;
    case "resume":
      resume(command.turns);
      break;
    case "history":
      console.log(`${formatHistory(readLog(), command.turns, config.name)}\n`);
      break;
    case "stats":
      console.log(`${formatStats(chatStats(messages.slice(1 + resumed), readLog(), countTokens))}\n`);
      break;
    case "help":
      console.log(`${formatHelp()}\n`);
      break;
    case "usage":
      console.log(`Usage: ${command.usage}\n`);
      break;
    case "unknown":
      console.log(`Unknown command ${command.name}. Type /help for the list.\n`);
      break;
  }
  prompt();
}

rl.close();
printSummary();
