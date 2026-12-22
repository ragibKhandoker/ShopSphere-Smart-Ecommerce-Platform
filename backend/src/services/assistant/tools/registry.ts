import type { AssistantAttachment, AssistantToolName, UserRole } from '@shopsphere/shared';
import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { z } from 'zod';
import { assistantConfig } from '../../../config/assistant.ts';

// The shopping assistant's tools (docs/AI_TOOL_BASED_ANSWERS.md). The model never reaches the database: it can only
// ask for one of these tools by name, with arguments that are checked here against the tool's schema before
// anything runs. Each tool states who may use it (permission), and always answers in one shape:
//
//   { success: true, source, data, metadata }         or         { success: false, error: { code, message } }
//
// Who is asking comes from ToolContext, which the controller builds from the verified access token. Arguments can
// never name an account: the order tools read only orders of ctx.userId.

export type ToolPermission = 'public' | 'customer';

export interface ToolContext {
  /** The signed-in account, from the access token; null for a guest. */
  userId: string | null;
  role: UserRole | 'guest';
}

/** A tool's context once its permission is checked: customer tools always have an account. */
export interface CustomerContext extends ToolContext {
  userId: string;
}

export type ToolErrorCode = 'INVALID_INPUT' | 'NOT_FOUND' | 'AUTH_REQUIRED' | 'TIMEOUT' | 'UNKNOWN_TOOL' | 'TOO_MANY_CALLS' | 'INTERNAL_ERROR';

export interface ToolSuccess {
  success: true;
  /** Where the data came from, e.g. "product_catalogue". */
  source: string;
  data: unknown;
  metadata: Record<string, unknown>;
}

export interface ToolFailure {
  success: false;
  error: { code: ToolErrorCode; message: string };
}

export type ToolResult = ToolSuccess | ToolFailure;

/** What answers point to, kept with the stored message (no details, only ids). */
export interface ToolReferences {
  products?: string[];
  orders?: string[];
  articles?: string[];
}

/** What a tool's run returns: the data for the model, and what the chat shows. */
export interface ToolRun {
  data: unknown;
  metadata?: Record<string, unknown>;
  attachment?: AssistantAttachment;
  references?: ToolReferences;
}

/** Thrown by a tool for an expected failure (nothing found…); its message goes to the model as it is. */
export class ToolError extends Error {
  readonly code: ToolErrorCode;
  constructor(code: ToolErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface ToolDefinition<S extends z.ZodType = z.ZodType> {
  name: AssistantToolName;
  description: string;
  input: S;
  permission: ToolPermission;
  source: string;
  /** Public data whose answer can be reused for the same arguments for a short while. */
  cacheable?: boolean;
  run: (input: z.output<S>, ctx: CustomerContext) => Promise<ToolRun>;
}

/** Keeps the input type of a tool's run in step with its schema. */
export const defineTool = <S extends z.ZodType>(tool: ToolDefinition<S>) => tool as unknown as ToolDefinition;

// ---------- Cache of public answers ----------

const MAX_CACHED = 500;
const cache = new Map<string, { until: number; outcome: ToolOutcome }>();

export const clearToolCache = () => cache.clear();

const cacheKey = (name: string, input: unknown) => `${name}:${JSON.stringify(input, Object.keys((input as object) ?? {}).sort())}`;

const fromCache = (key: string) => {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.until < Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.outcome;
};

const toCache = (key: string, outcome: ToolOutcome, seconds: number) => {
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
  cache.set(key, { until: Date.now() + seconds * 1000, outcome });
};

// ---------- Running a tool ----------

export type ToolCallStatus = 'success' | 'error' | 'denied';

export interface ToolOutcome {
  result: ToolResult;
  attachment?: AssistantAttachment;
  references?: ToolReferences;
}

export interface ToolCallRecord extends ToolOutcome {
  name: string;
  status: ToolCallStatus;
  durationMs: number;
  cached: boolean;
}

const failure = (code: ToolErrorCode, message: string): ToolFailure => ({ success: false, error: { code, message } });

/** The model sometimes sends null for an argument it means to leave out. */
const withoutNulls = (input: unknown) =>
  input && typeof input === 'object' && !Array.isArray(input) ? Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null)) : input;

const timeout = (ms: number) =>
  new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new ToolError('TIMEOUT', 'This took too long. Please try again in a moment.')), ms);
    timer.unref?.();
  });

/**
 * Runs one tool call the model asked for: unknown tools, missing permission and invalid arguments are refused before
 * anything runs; the run itself is time-limited. Never throws: every problem becomes a ToolFailure for the model.
 */
export const runTool = async (tools: ReadonlyMap<string, ToolDefinition>, name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolCallRecord> => {
  const started = Date.now();
  const done = (outcome: ToolOutcome, status: ToolCallStatus, cached = false): ToolCallRecord => ({ ...outcome, name, status, durationMs: Date.now() - started, cached });

  const tool = tools.get(name);
  if (!tool) return done({ result: failure('UNKNOWN_TOOL', `There is no tool called ${String(name).slice(0, 60)}.`) }, 'error');
  if (tool.permission === 'customer' && !ctx.userId) {
    return done({ result: failure('AUTH_REQUIRED', 'The customer is not signed in. Order information is only available after signing in.') }, 'denied');
  }

  const parsed = tool.input.safeParse(withoutNulls(rawInput));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    return done({ result: failure('INVALID_INPUT', `${where}${issue?.message ?? 'Invalid arguments'}`.slice(0, 300)) }, 'error');
  }

  const { toolTimeoutMs, cacheSeconds } = assistantConfig();
  const key = tool.cacheable && tool.permission === 'public' && cacheSeconds > 0 ? cacheKey(name, parsed.data) : null;
  const hit = key ? fromCache(key) : null;
  if (hit) return done(hit, 'success', true);

  try {
    const run = await Promise.race([tool.run(parsed.data, ctx as CustomerContext), timeout(toolTimeoutMs)]);
    const outcome: ToolOutcome = {
      result: { success: true, source: tool.source, data: run.data, metadata: { ...run.metadata, retrievedAt: new Date().toISOString() } },
      attachment: run.attachment,
      references: run.references,
    };
    if (key) toCache(key, outcome, cacheSeconds);
    return done(outcome, 'success');
  } catch (err) {
    if (err instanceof ToolError) return done({ result: failure(err.code, err.message) }, 'error');
    // The tool's name only: arguments may hold what the customer typed.
    console.error(`Assistant tool ${name} failed:`, (err as Error)?.message ?? err);
    return done({ result: failure('INTERNAL_ERROR', 'This information is not available right now.') }, 'error');
  }
};

// ---------- Describing the tools to the model ----------

/** JSON Schema for the model, from the tool's Zod schema (the same schema that checks the arguments). */
const inputSchemaOf = (schema: z.ZodType): BetaTool.InputSchema => {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  return { ...json, type: 'object' } as BetaTool.InputSchema;
};

export const toolDefinitionsFor = (tools: ReadonlyMap<string, ToolDefinition>): BetaTool[] =>
  [...tools.values()].map((t) => ({
    name: t.name,
    description: t.permission === 'customer' ? `${t.description} Only for the signed-in customer's own orders.` : t.description,
    input_schema: inputSchemaOf(t.input),
  }));
