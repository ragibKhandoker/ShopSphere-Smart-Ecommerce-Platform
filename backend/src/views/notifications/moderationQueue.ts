import type { Notice } from './index.ts';

// Admin alerts of the moderation job queue (docs/AI_MODERATION_QUEUE.md). Each leads to the AI Product Moderation
// Center. Sellers' notices stay in index.ts (listingNotice): they never mention scores, AI or the queue.

const CENTER = '/admin/moderation-center';

export const criticalListingNotice = (p: { productId: string; title: string; score: number }): Notice => ({
  type: 'moderation_alert',
  preference: null,
  title: 'Critical-risk listing',
  message: `“${p.title.slice(0, 80)}” scored ${p.score}/100 and is waiting for review.`,
  link: `${CENTER}?product=${p.productId}`,
});

export const jobFailedNotice = (p: { jobId: string; title: string; attempts: number; error: string }): Notice => ({
  type: 'moderation_alert',
  preference: null,
  title: 'Moderation check failed',
  message: `The check of “${p.title.slice(0, 80)}” failed ${p.attempts} times (${p.error}). The listing is held for review; retry the job from the moderation center.`,
  link: `${CENTER}?job=${encodeURIComponent(p.jobId)}`,
});

export const backlogNotice = (queued: number): Notice => ({
  type: 'moderation_alert',
  preference: null,
  title: 'Moderation backlog',
  message: `${queued} listings are waiting for their check. Check that a moderation worker is running (npm run worker:moderation).`,
  link: CENTER,
});

export const stuckQueueNotice = (minutes: number): Notice => ({
  type: 'moderation_alert',
  preference: null,
  title: 'Moderation queue is stuck',
  message: `The oldest check has been waiting for ${minutes} minutes. No worker may be running, or the AI provider is failing.`,
  link: CENTER,
});

export const aiFailuresNotice = (failures: number): Notice => ({
  type: 'moderation_alert',
  preference: null,
  title: 'AI review failing',
  message: `The AI product review failed ${failures} times in the last hour. Listings wait for admin review meanwhile. Check the AI provider settings and status.`,
  link: CENTER,
});
