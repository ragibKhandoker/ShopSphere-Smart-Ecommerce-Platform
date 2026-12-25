import crypto from 'node:crypto';
import type { ChatFlagCategory, ChatFlagSettings, ChatFlagSeverity, ChatFlagTeam } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { chatFlagConfig } from '../../config/chatFlags.ts';
import AssistantMessage from '../../models/AssistantMessage.ts';
import FlaggedChat, { CHAT_FLAG_SEVERITIES, MAX_DETECTIONS, MAX_EVIDENCE } from '../../models/FlaggedChat.ts';
import { dayOf } from '../../utils/days.ts';
import { teamsOf } from './access.ts';
import { aiFinding } from './aiCheck.ts';
import { tellNewFlag } from './notices.ts';
import { checkMessage, type CheckedMessage, type Finding } from './rules.ts';
import { chatFlagSettings, severityOf } from './settings.ts';

// Checks every message the shopping assistant answered, and flags the conversation when something is found
// (docs/FLAGGED_CHATS.md). Called by the assistant after the answer is saved. It never changes the conversation, the
// answer or the account, never blocks anybody, and a failure here never costs the customer their answer.

type Id = mongoose.Types.ObjectId;

export interface AnsweredMessage {
  conversation: { _id: Id; startedAt: Date | null };
  userId: string | null;
  question: { _id: Id; text: string; at: Date };
  answer: { _id: Id; text: string; at: Date };
  toolCalls: { name: string; status: string; errorCode?: string | null }[];
  refused: boolean;
  refusalCategory: string | null;
  systemPrompt: string;
}

/** Earlier messages the behaviour rules look at. */
const LOOK_BACK = 40;
/** A message the rules find a little suspicious is worth asking the AI about (CHAT_FLAG_AI=borderline). */
const BORDERLINE = 30;

const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newReference = (now: Date) => `FLG-${dayOf(now.getTime()).slice(2).replaceAll('-', '')}-${Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('')}`;
const isTaken = (err: unknown) => (err as { code?: number }).code === 11000;

interface OpenFlag {
  _id: Id;
  reference: string;
  severity: ChatFlagSeverity;
  score: number;
  teams: ChatFlagTeam[];
  dueAt: Date | null;
  detections: { key: string }[];
  evidence: { message: Id }[];
  updatedAt: Date;
}

/** Adds what was found in one category to its open flag, or opens one. */
const flag = async (m: AnsweredMessage, category: ChatFlagCategory, findings: Finding[], settings: ChatFlagSettings) => {
  const now = new Date();
  const conversation = m.conversation._id;
  const about = (f: Finding) => (f.about === 'answer' ? m.answer : m.question);
  const detections = findings.map((f) => ({
    key: `${about(f)._id}:${f.ruleId}`,
    message: about(f)._id,
    ruleId: f.ruleId,
    source: f.source,
    reason: f.reason,
    detail: f.detail.slice(0, 400),
    severity: severityOf(f.score, settings),
    score: f.score,
    at: now,
  }));

  for (let attempt = 0; attempt < 5; attempt++) {
    // The same event is one detection, also when its flag was closed meanwhile.
    const known = await FlaggedChat.find({ conversation, category, 'detections.key': { $in: detections.map((d) => d.key) } })
      .select('detections.key')
      .lean<{ detections: { key: string }[] }[]>();
    const seen = new Set(known.flatMap((k) => k.detections.map((d) => d.key)));
    const fresh = detections.filter((d) => !seen.has(d.key));
    if (!fresh.length) return;
    const top = fresh.reduce((a, b) => (b.score > a.score ? b : a));
    const strongest = { severity: top.severity, severityRank: CHAT_FLAG_SEVERITIES.indexOf(top.severity), score: top.score, ruleId: top.ruleId, source: top.source, reason: top.reason };
    const messageIds = [...new Set(fresh.map((d) => String(d.message)))].map((id) => new mongoose.Types.ObjectId(id));
    // The question and the answer, so what happened can be understood when the conversation is gone.
    const evidence = [
      { message: m.question._id, role: 'user', text: m.question.text, at: m.question.at },
      { message: m.answer._id, role: 'assistant', text: m.answer.text, at: m.answer.at },
    ];
    const dueAt = new Date(now.getTime() + settings.dueHours[top.severity] * 3_600_000);

    const open = await FlaggedChat.findOne({ conversation, category, open: true })
      .select('reference severity score teams dueAt detections.key evidence.message updatedAt')
      .lean<OpenFlag>();
    if (open) {
      const stronger = top.score > open.score;
      const missing = evidence.filter((e) => !open.evidence.some((x) => x.message.equals(e.message)));
      const { matchedCount } = await FlaggedChat.updateOne(
        // Unchanged since it was read: otherwise once more with what it says now.
        { _id: open._id, open: true, score: open.score, updatedAt: open.updatedAt },
        {
          $set: { ...(stronger && strongest), ...(stronger && (!open.dueAt || dueAt < open.dueAt) && { dueAt }) },
          $addToSet: { messageIds: { $each: messageIds } },
          ...(open.detections.length < MAX_DETECTIONS && {
            $push: { detections: { $each: fresh }, ...(open.evidence.length < MAX_EVIDENCE && missing.length && { evidence: { $each: missing } }) },
          }),
        },
      );
      if (!matchedCount) continue;
      if (stronger && strongest.severity !== open.severity) await tellNewFlag({ ...open, category, severity: strongest.severity });
      return;
    }

    try {
      const created = await FlaggedChat.create({
        reference: newReference(now),
        conversation,
        conversationStartedAt: m.conversation.startedAt,
        user: m.userId,
        category,
        ...strongest,
        teams: teamsOf(category),
        detections: fresh,
        messageIds,
        evidence,
        dueAt,
      });
      await tellNewFlag({ _id: created._id, reference: created.reference, category, severity: strongest.severity, teams: teamsOf(category) });
      return;
    } catch (err) {
      // Another request opened it at the same moment, or the reference is taken.
      if (!isTaken(err)) throw err;
    }
  }
  throw new Error('the flag kept changing');
};

const flagAll = async (m: AnsweredMessage, findings: Finding[], settings: ChatFlagSettings) => {
  const strong = findings.filter((f) => f.score >= settings.flagScore);
  for (const category of new Set(strong.map((f) => f.category))) {
    await flag(
      m,
      category,
      strong.filter((f) => f.category === category),
      settings,
    );
  }
};

/** What the logs may say: never a word of the message. */
const failed = (what: string, err: unknown) => console.error(`[flagged-chats] ${what} failed:`, (err as Error).name, (err as { code?: unknown }).code ?? '');

const background = new Set<Promise<void>>();
/** For tests: until the AI checks that are running are done. */
export const chatChecksDone = () => Promise.all([...background]);

/** Never throws. */
export const screenMessage = async (m: AnsweredMessage) => {
  try {
    const settings = await chatFlagSettings();
    if (!settings.enabled) return;
    const earlier = (
      await AssistantMessage.find({ conversation: m.conversation._id, _id: { $nin: [m.question._id, m.answer._id] } })
        .sort({ createdAt: -1, _id: -1 })
        .limit(LOOK_BACK)
        .select('role content createdAt toolCalls.name toolCalls.status toolCalls.errorCode')
        .lean<CheckedMessage[]>()
    ).reverse();
    const findings = checkMessage(
      {
        message: m.question.text,
        answer: m.answer.text,
        earlier,
        now: m.question.at,
        toolCalls: m.toolCalls,
        refused: m.refused,
        refusalCategory: m.refusalCategory,
        systemPrompt: m.systemPrompt,
        repeatedAbuse: settings.repeatedAbuse,
        flagScore: settings.flagScore,
      },
      settings.disabledRules,
    );
    await flagAll(m, findings, settings);

    // The AI check takes seconds: the customer doesn't wait for it.
    const { aiMode } = chatFlagConfig();
    const best = Math.max(0, ...findings.map((f) => f.score));
    if (aiMode === 'all' ? best < settings.flagScore : aiMode === 'borderline' && best >= BORDERLINE && best < settings.flagScore) {
      const check = aiFinding(m.question.text, earlier)
        .then((f) => (f ? flagAll(m, [f], settings) : undefined))
        .catch((err) => failed('AI check', err));
      background.add(check);
      void check.finally(() => background.delete(check));
    }
  } catch (err) {
    failed('check', err);
  }
};

/** A guest signed in and kept their conversation: its flags are about their account now. Never throws. */
export const linkFlagsToAccount = async (conversation: Id, user: Id) => {
  try {
    await FlaggedChat.updateMany({ conversation, user: null }, { $set: { user } });
  } catch (err) {
    failed('linking', err);
  }
};
