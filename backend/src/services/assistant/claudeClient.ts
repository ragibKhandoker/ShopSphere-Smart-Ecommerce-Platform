import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';

// The connection to Claude for the shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md). Made on first use, so the
// server starts, and everything but the assistant works, without AI credentials. Tests swap in a fake model with
// setAssistantModel(), so they never call the real API.
//
// Credentials: ANTHROPIC_API_KEY, or on a developer's machine the sign-in from `ant auth login`, which the SDK
// finds by itself.

export interface AssistantModel {
  create(params: MessageCreateParamsNonStreaming, options: { signal?: AbortSignal; timeout?: number }): Promise<BetaMessage>;
}

let override: AssistantModel | null = null;
let client: Anthropic | null = null;

/** Tests: answer with this instead of Claude. null goes back to Claude. */
export const setAssistantModel = (model: AssistantModel | null) => {
  override = model;
};

export const assistantModel = (): AssistantModel =>
  override ?? {
    create: (params, options) => {
      // Two retries with backoff for 429 / 5xx / connection errors (the SDK's own).
      client ??= new Anthropic({ maxRetries: 2 });
      return client.beta.messages.create(params, options);
    },
  };

/** A failure that means the assistant can't answer right now (no credentials, rate limit, outage, timeout). */
export const isServiceProblem = (err: unknown) =>
  err instanceof Anthropic.APIError || err instanceof Anthropic.AnthropicError || (err as Error)?.name === 'AbortError';

/** A short code for the usage records: never the error's message, which can echo the request. */
export const serviceErrorCode = (err: unknown) => {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'AI_AUTH';
  if (err instanceof Anthropic.RateLimitError) return 'AI_RATE_LIMITED';
  if (err instanceof Anthropic.APIConnectionTimeoutError || (err as Error)?.name === 'AbortError') return 'AI_TIMEOUT';
  if (err instanceof Anthropic.APIConnectionError) return 'AI_UNREACHABLE';
  if (err instanceof Anthropic.BadRequestError) return 'AI_BAD_REQUEST';
  if (err instanceof Anthropic.InternalServerError) return 'AI_SERVER_ERROR';
  if (err instanceof Anthropic.APIError) return `AI_HTTP_${err.status ?? 'ERROR'}`;
  if (err instanceof Anthropic.AnthropicError) return 'AI_NOT_CONFIGURED';
  return 'INTERNAL_ERROR';
};
