import { CATALOGUE_TOOLS } from './catalogueTools.ts';
import { HELP_TOOLS } from './helpTools.ts';
import { ORDER_TOOLS } from './orderTools.ts';
import type { ToolDefinition } from './registry.ts';

// Every tool the shopping assistant has, by name (docs/AI_TOOL_BASED_ANSWERS.md). A tool that isn't in this list
// can't be called, whatever the model asks for.
export const ASSISTANT_TOOLS: ReadonlyMap<string, ToolDefinition> = new Map([...CATALOGUE_TOOLS, ...HELP_TOOLS, ...ORDER_TOOLS].map((t) => [t.name, t]));
