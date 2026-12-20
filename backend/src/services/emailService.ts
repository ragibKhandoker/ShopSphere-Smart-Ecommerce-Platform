import type mongoose from 'mongoose';
import { isMailConfigured, sendMail } from '../config/mailer.ts';
import EmailJob from '../models/EmailJob.ts';
import { EMAIL_RE } from '../validators/commonValidator.ts';
import { EMAIL_TEMPLATES, emailTypeOf, renderEmail, type EmailData, type EmailTemplate } from '../views/emails/index.ts';
import { preferenceOfEmail } from '../views/emails/preferences.ts';
import { hookFor } from './emailHooks.ts';
import { wants } from './notificationPreferences.ts';

// Sends the emails that tell people something happened (welcome, orders, security alerts).
//
//   queueEmail()         saves the email as a job and returns at once: a request never waits for SMTP
//   processEmailQueue()  sends what is due, one by one; failed ones are tried again later
//   startEmailWorker()   does that every half minute, for retries and for jobs left by a restart
//   retryEmailJob()      an admin sends a failed one again
//
// The queue lives in MongoDB, so it needs nothing else to run and survives restarts. By default the API
// server sends the emails itself, in the background. With EMAIL_WORKER=separate it only queues them, and
// `npm run email:worker` (src/workers/emailWorker.ts) sends them in a process of its own.
//
// An email that its reader has switched off (docs/NOTIFICATION_PREFERENCES.md) isn't queued, and one that was
// switched off while it waited isn't sent.
//
// Emails with a code are not sent through here: their controllers send them directly, because the
// person is waiting for them and a code must not be stored.

const MINUTE = 60_000;
/** Wait before each new try. After the last one the email is given up. */
const RETRY_AFTER = [1, 5, 30, 2 * 60, 6 * 60].map((m) => m * MINUTE);
export const MAX_EMAIL_ATTEMPTS = RETRY_AFTER.length + 1;
/** Longer than the SMTP timeouts in config/mailer.ts together. */
const LOCK_MS = 2 * MINUTE;
/** News this old (e.g. the mail server was never set up) is not worth sending any more. */
const STALE_MS = 48 * 60 * MINUTE;
const POLL_MS = 30_000;

/** "ra***@gmail.com", for logs. */
export const maskEmail = (email: string) => email.replace(/^(.{1,2})[^@]*/, '$1***');

interface Job {
  _id: mongoose.Types.ObjectId;
  key: string;
  to: string;
  template: EmailTemplate;
  data: EmailData<EmailTemplate>;
  user?: mongoose.Types.ObjectId;
  attempts: number;
  createdAt: Date;
  retriedAt?: Date;
}

type Id = mongoose.Types.ObjectId | string;

interface QueueInput<T extends EmailTemplate> {
  /** What this email is about. The same key is never sent twice. */
  key: string;
  to: string;
  template: T;
  data: EmailData<T>;
  /** The account it goes to: its settings decide whether it is sent. Without one (a guest) it always is. */
  user?: Id;
  /** For the log: the order it is about. */
  order?: Id;
  orderNumber?: string;
  /** One of many sent at once: other emails go first. */
  bulk?: boolean;
  /** The caller has just asked for many accounts at once whether they want it. */
  wanted?: boolean;
}

/** EMAIL_WORKER=separate: this process only queues; `npm run email:worker` sends. */
export const sendsHere = () => process.env.EMAIL_WORKER !== 'separate';

/** The subject, for the log. A template that can't be rendered fails when it is sent, with the reason. */
const subjectOf = <T extends EmailTemplate>(template: T, data: EmailData<T>) => {
  try {
    return Object.hasOwn(EMAIL_TEMPLATES, template) ? renderEmail(template, data).subject.slice(0, 300) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Saves an email to be sent in the background. Never throws: what the email is about (an order, a
 * new password) has already happened and must not fail because of it. Returns false if it wasn't saved.
 * Switched off by the account it goes to: true, as there is nothing to try again.
 */
export const queueEmail = async <T extends EmailTemplate>({ key, to, template, data, user, order, orderNumber, bulk, wanted }: QueueInput<T>) => {
  if (!EMAIL_RE.test(to)) {
    console.error(`[email] ${template} not queued: invalid address`);
    return false;
  }
  try {
    if (user && !wanted && !(await wants(user, preferenceOfEmail(template, data), 'email'))) return true;
    await EmailJob.create({ key, to, template, type: emailTypeOf(template, data), data, user, order, orderNumber, bulk, subject: subjectOf(template, data) });
  } catch (err) {
    // Already queued or sent: exactly what the key is for.
    if ((err as { code?: number }).code === 11000) return true;
    console.error(`[email] ${template} not queued:`, (err as Error).message);
    return false;
  }
  if (sendsHere()) setImmediate(() => void processEmailQueue());
  return true;
};

/** Takes the next due job, so that no other server instance sends it too. */
const claimJob = async (now: Date) =>
  (await EmailJob.findOneAndUpdate(
    {
      $or: [
        { status: 'pending', nextAttemptAt: { $lte: now } },
        { status: 'sending', lockedUntil: { $lte: now } },
      ],
    },
    { $set: { status: 'sending', lockedUntil: new Date(now.getTime() + LOCK_MS), lastAttemptAt: now }, $inc: { attempts: 1 } },
    { sort: { bulk: 1, nextAttemptAt: 1 }, returnDocument: 'after' },
  ).lean()) as Job | null;

interface SmtpError extends Error {
  code?: string;
  responseCode?: number;
  command?: string;
}

// The mail server's final "no" (5xx) to this recipient or message: trying again can't help. A refused
// login, sender or used-up daily quota (Gmail: 5.4.5) is about our account, and may be fine later.
const isPermanent = (err: SmtpError) =>
  (err.responseCode ?? 0) >= 500 &&
  err.code !== 'EAUTH' &&
  err.command !== 'MAIL FROM' &&
  !err.message.includes('5.4.5');

// A sent email's contents are removed. A failed one keeps them, so an admin can send it again (retryEmailJob).
// What waits for the outcome is told first (services/emailHooks.ts): after a crash in between it is told again.
const finish = async (job: Job, status: 'sent' | 'failed', extra: Record<string, unknown>) => {
  const hook = hookFor(job.template);
  if (hook && job.data) await (status === 'sent' ? hook.sent(job.data) : hook.failed(job.data, String(extra.lastError ?? '')));
  await EmailJob.updateOne(
    { _id: job._id },
    { $set: { status, ...extra }, $unset: status === 'sent' ? { data: 1, lockedUntil: 1 } : { lockedUntil: 1 } },
  );
};

const deliver = async (job: Job, now: Date) => {
  const label = `[email] ${job.template} to ${maskEmail(job.to)}`;
  // lastError stays in our own database; addresses in the server's answer are masked all the same.
  const reason = (err: Error) => err.message.replaceAll(job.to, maskEmail(job.to)).slice(0, 300);

  // Counted from an admin's "send again", when there was one.
  if (now.getTime() - (job.retriedAt ?? job.createdAt).getTime() > STALE_MS || job.attempts > MAX_EMAIL_ATTEMPTS) {
    await finish(job, 'failed', { lastError: 'Too old to send' });
    return console.error(`${label} given up: too old`);
  }

  // Cancelled, or not true any more since it was queued: gone without being sent.
  const hook = hookFor(job.template);
  if (job.user && !(await wants(job.user, preferenceOfEmail(job.template, job.data), 'email'))) {
    // Switched off since it was queued.
    if (hook?.unwanted && job.data) await hook.unwanted(job.data);
    await EmailJob.deleteOne({ _id: job._id });
    return;
  }
  if (hook && job.data && !(await hook.stillNeeded(job.data))) {
    await EmailJob.deleteOne({ _id: job._id });
    return;
  }

  let message;
  try {
    if (!Object.hasOwn(EMAIL_TEMPLATES, job.template)) throw new Error('Unknown template');
    message = renderEmail(job.template, job.data);
  } catch (err) {
    await finish(job, 'failed', { lastError: reason(err as Error) });
    return console.error(`${label} given up:`, reason(err as Error));
  }

  try {
    // The same Message-ID on every try: if we crash after the server took the email but before we
    // noted it, most mailboxes recognise the second copy.
    await sendMail({ to: job.to, ...message, messageId: `<${job._id}@shopsphere.mail>` });
  } catch (err) {
    const retryIn = RETRY_AFTER[job.attempts - 1];
    if (isPermanent(err as SmtpError) || retryIn === undefined) {
      await finish(job, 'failed', { lastError: reason(err as Error) });
      return console.error(`${label} given up after ${job.attempts} of ${MAX_EMAIL_ATTEMPTS} tries:`, reason(err as Error));
    }
    await EmailJob.updateOne(
      { _id: job._id },
      {
        $set: { status: 'pending', nextAttemptAt: new Date(now.getTime() + retryIn), lastError: reason(err as Error) },
        $unset: { lockedUntil: 1 },
      },
    );
    return console.warn(`${label} failed, next try in ${retryIn / MINUTE} min:`, reason(err as Error));
  }

  await finish(job, 'sent', { sentAt: new Date(), subject: message.subject.slice(0, 300) });
  if (process.env.NODE_ENV !== 'test') console.log(`${label} sent`);
};

let running: Promise<void> | null = null;
let again = false;

/** Sends everything that is due. Calls made while it is busy share the same run. Never throws. */
export const processEmailQueue = (): Promise<void> => {
  // Without SMTP settings the jobs simply wait.
  if (!isMailConfigured()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        for (let job = await claimJob(new Date()); job; job = await claimJob(new Date())) await deliver(job, new Date());
      } while (again);
    } catch (err) {
      console.error('[email] queue stopped:', (err as Error).message);
    } finally {
      running = null;
    }
  })();
  return running;
};

interface WorkerOptions {
  /** Send what is due. false: only run `beforeRun` (the API server when EMAIL_WORKER=separate). */
  send?: boolean;
  /** How often to look. The separate worker looks more often: it isn't told about new emails. */
  everyMs?: number;
}

/**
 * Keeps the queue moving. `beforeRun` can add emails that should exist but don't (orders saved just
 * before a crash). Returns a function that stops it and resolves once the email being sent is done.
 */
export const startEmailWorker = (beforeRun: () => Promise<unknown> = async () => {}, { send = true, everyMs = POLL_MS }: WorkerOptions = {}) => {
  let stopped = false;
  let current: Promise<unknown> = Promise.resolve();
  const tick = () => {
    if (stopped) return;
    current = beforeRun()
      .catch((err: Error) => console.error('[email] check failed:', err.message))
      .then(() => (send && !stopped ? processEmailQueue() : undefined));
  };
  tick();
  const timer = setInterval(tick, everyMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await current;
    await running;
  };
};

export type RetryResult = { ok: true } | { ok: false; problem: 'not_found' | 'not_failed' | 'no_contents' };

/**
 * Sends a failed email again: it becomes pending with all its tries, and is due now. Only a failed one
 * that still has its contents, and in one atomic step, so two clicks (or two admins) queue it once, and an
 * email that was sent can never be sent a second time from here.
 */
export const retryEmailJob = async (id: Id): Promise<RetryResult> => {
  const now = new Date();
  const job = await EmailJob.findOneAndUpdate(
    { _id: id, status: 'failed', data: { $exists: true } },
    { $set: { status: 'pending', attempts: 0, nextAttemptAt: now, retriedAt: now }, $inc: { retries: 1 } },
  ).lean();
  if (!job) {
    const there = await EmailJob.findById(id).select('status').lean();
    return { ok: false, problem: !there ? 'not_found' : there.status === 'failed' ? 'no_contents' : 'not_failed' };
  }
  console.log(`[email] ${job.template} to ${maskEmail(job.to)} queued again by an admin`);
  if (sendsHere()) setImmediate(() => void processEmailQueue());
  return { ok: true };
};
