import type { AssistantAnalyticsResponse, AssistantLanguage, AssistantToolName } from '@shopsphere/shared';
import AssistantConversation from '../../models/AssistantConversation.ts';
import AssistantUsage from '../../models/AssistantUsage.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { ASSISTANT_TOOLS } from './tools/index.ts';

// Admin > AI assistant (docs/AI_TOOL_BASED_ANSWERS.md): how the assistant is used, from AssistantUsage, which holds
// no message text and no accounts.

type Analytics = Omit<BeforeJson<AssistantAnalyticsResponse>, 'success'>;

const round = (n: number) => Math.round(n);

export const assistantAnalytics = async (days: number): Promise<Analytics> => {
  const since = new Date(Date.now() - days * 86_400_000);
  const [turns, tools, daily, errors, languages, conversations] = await Promise.all([
    AssistantUsage.aggregate<{ requests: number; answered: number; failed: number; refused: number; toolCalls: number; duration: number; input: number; output: number; fallbacks: number }>([
      { $match: { kind: 'turn', at: { $gte: since } } },
      {
        $group: {
          _id: null,
          requests: { $sum: 1 },
          answered: { $sum: { $cond: [{ $eq: ['$outcome', 'answered'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$outcome', 'failed'] }, 1, 0] } },
          refused: { $sum: { $cond: [{ $eq: ['$outcome', 'refused'] }, 1, 0] } },
          toolCalls: { $sum: { $ifNull: ['$toolCalls', 0] } },
          duration: { $avg: '$durationMs' },
          input: { $sum: { $ifNull: ['$inputTokens', 0] } },
          output: { $sum: { $ifNull: ['$outputTokens', 0] } },
          fallbacks: { $sum: { $cond: ['$fallback', 1, 0] } },
        },
      },
    ]),
    AssistantUsage.aggregate<{ _id: string; calls: number; succeeded: number; failed: number; denied: number; duration: number }>([
      { $match: { kind: 'tool', at: { $gte: since } } },
      {
        $group: {
          _id: '$tool',
          calls: { $sum: 1 },
          succeeded: { $sum: { $cond: [{ $eq: ['$outcome', 'success'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$outcome', 'error'] }, 1, 0] } },
          denied: { $sum: { $cond: [{ $eq: ['$outcome', 'denied'] }, 1, 0] } },
          duration: { $avg: '$durationMs' },
        },
      },
    ]),
    AssistantUsage.aggregate<{ _id: string; requests: number; toolCalls: number; failed: number }>([
      { $match: { kind: 'turn', at: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: 'Asia/Dhaka' } },
          requests: { $sum: 1 },
          toolCalls: { $sum: { $ifNull: ['$toolCalls', 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$outcome', 'failed'] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    AssistantUsage.aggregate<{ _id: string; count: number }>([
      { $match: { at: { $gte: since }, errorCode: { $type: 'string' } } },
      { $group: { _id: '$errorCode', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]),
    AssistantUsage.aggregate<{ _id: AssistantLanguage; count: number }>([
      { $match: { kind: 'turn', at: { $gte: since }, language: { $type: 'string' } } },
      { $group: { _id: '$language', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    AssistantConversation.countDocuments({ createdAt: { $gte: since } }),
  ]);

  const t = turns[0];
  const byTool = new Map(tools.map((row) => [row._id, row]));
  return {
    days,
    totals: {
      requests: t?.requests ?? 0,
      answered: t?.answered ?? 0,
      failed: t?.failed ?? 0,
      refused: t?.refused ?? 0,
      toolCalls: t?.toolCalls ?? 0,
      avgDurationMs: round(t?.duration ?? 0),
      inputTokens: t?.input ?? 0,
      outputTokens: t?.output ?? 0,
      fallbacks: t?.fallbacks ?? 0,
      conversations,
    },
    // Every tool, the unused ones too, most used first.
    tools: [...ASSISTANT_TOOLS.keys()]
      .map((tool) => {
        const row = byTool.get(tool);
        return {
          tool: tool as AssistantToolName,
          calls: row?.calls ?? 0,
          succeeded: row?.succeeded ?? 0,
          failed: row?.failed ?? 0,
          denied: row?.denied ?? 0,
          avgDurationMs: round(row?.duration ?? 0),
        };
      })
      .sort((a, b) => b.calls - a.calls),
    daily: daily.map((d) => ({ day: d._id, requests: d.requests, toolCalls: d.toolCalls, failed: d.failed })),
    errors: errors.map((e) => ({ code: e._id, count: e.count })),
    languages: languages.map((l) => ({ language: l._id, count: l.count })),
  };
};
