import { existsSync, readFileSync } from "node:fs";
import OpenAI from "openai";

export const BASE_URL = "https://router-api.0g.ai/v1";
export const MODEL = "0gm-2.0";
export const SOURCE_HEADER = "X-0G-Source-Id";
export const DEFAULT_SOURCE_ID = "advent-of-0g";

export type AgentConfig = {
  name: string;
  systemPrompt: string;
  sourceId: string;
};

export function loadConfig(path = "agent.config.json"): AgentConfig {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<AgentConfig>;
  return {
    name: raw.name?.trim() || "Comet",
    systemPrompt: raw.systemPrompt?.trim() || "You are a friendly agent with long term memory.",
    sourceId: raw.sourceId?.trim() || DEFAULT_SOURCE_ID,
  };
}

export function systemMessage(config: AgentConfig): string {
  return `Your name is ${config.name}. ${config.systemPrompt}`;
}

type ClientOptions = {
  apiKey?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
};

const CARD_KEY_NAME = /^IFY_ZEROG_KEY_[0-9A-F]{12}$/;

/**
 * An "It's for you" 0G card session passes its key in a variable whose name
 * changes on every run. Use it only when there is exactly one, and never print
 * its name or value.
 */
function cardSessionKey(): string | undefined {
  const names = Object.keys(process.env).filter((name) => CARD_KEY_NAME.test(name));
  return names.length === 1 ? process.env[names[0]!]?.trim() || undefined : undefined;
}

/**
 * The one place the client is made. Every request it sends carries the
 * X-0G-Source-Id header from agent.config.json. Do not remove it: that header
 * is how the Advent of 0G campaign stamps your doors.
 */
export function createClient(config: AgentConfig, opts: ClientOptions = {}): OpenAI {
  if (existsSync(".env")) process.loadEnvFile(".env");
  // "||" so the blank ZG_API_KEY= line copied from .env.example does not hide the card key.
  const apiKey = opts.apiKey ?? (process.env.ZG_API_KEY || cardSessionKey());
  if (!apiKey) {
    console.error("ZG_API_KEY is missing. Copy .env.example to .env and paste your key from pc.0g.ai.");
    process.exit(1);
  }
  return new OpenAI({
    apiKey,
    baseURL: BASE_URL,
    defaultHeaders: { [SOURCE_HEADER]: config.sourceId },
    timeout: opts.timeoutMs ?? 5 * 60 * 1000,
    maxRetries: opts.maxRetries ?? 2,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}
