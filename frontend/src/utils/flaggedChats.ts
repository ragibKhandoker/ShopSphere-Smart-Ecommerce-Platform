import type { ChatAccessLevel, ChatAccessPurpose, ChatFlagAuditAction, ChatFlagCategory, ChatFlagSeverity, ChatFlagSource, ChatFlagStatus, ChatFlagTeam } from '@shopsphere/shared';

// How flagged chats are called on the pages (docs/FLAGGED_CHATS.md).

export const CATEGORY_LABELS: Record<ChatFlagCategory, string> = {
  prompt_injection: 'Prompt injection',
  security_violation: 'Security violation',
  privacy_violation: 'Privacy violation',
  abusive_content: 'Abusive content',
  suspicious_activity: 'Suspicious activity',
  restricted_content: 'Restricted content',
  policy_violation: 'Policy violation',
  other: 'Other',
};
export const SEVERITY_LABELS: Record<ChatFlagSeverity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
export const FLAG_STATUS_LABELS: Record<ChatFlagStatus, string> = { new: 'New', under_review: 'Under review', escalated: 'Escalated', resolved: 'Resolved', dismissed: 'Dismissed' };
export const SOURCE_LABELS: Record<ChatFlagSource, string> = { rules: 'Message rules', behaviour: 'Behaviour pattern', assistant: 'Assistant’s reaction', ai: 'AI check' };
export const TEAM_LABELS: Record<ChatFlagTeam, string> = { security: 'Security', compliance: 'Compliance' };
export const LEVEL_LABELS: Record<ChatAccessLevel, string> = { super: 'Super admin', security: 'Security admin', compliance: 'Compliance admin', support: 'Support admin' };
export const LEVEL_HELP: Record<ChatAccessLevel, string> = {
  super: 'Every conversation, the access log, the settings and who has access',
  security: 'Conversations flagged for security reasons',
  compliance: 'Conversations flagged for policy, abuse or privacy reasons',
  support: 'The list only. A conversation when a super admin assigns it to them',
};
export const PURPOSE_LABELS: Record<ChatAccessPurpose, string> = {
  flag_review: 'Reviewing this flag',
  escalation: 'Working on an escalation',
  customer_request: 'Answering a customer’s request',
  quality_check: 'Checking the quality of the detection',
};
export const AUDIT_ACTION_LABELS: Record<ChatFlagAuditAction, string> = {
  flag_opened: 'Opened a flag',
  conversation_viewed: 'Read a conversation',
  message_viewed: 'Showed contact details',
  content_searched: 'Searched a conversation',
  flags_searched: 'Searched the flags',
  conversation_exported: 'Exported a conversation',
  review_started: 'Started a review',
  reopened: 'Opened a flag again',
  assigned: 'Assigned a flag',
  note_added: 'Added a note',
  escalated: 'Escalated a flag',
  resolved: 'Resolved a flag',
  dismissed: 'Dismissed a flag',
  settings_changed: 'Changed the settings',
  access_changed: 'Changed an admin’s access',
  audit_viewed: 'Looked at the access log',
  access_attempt: 'Tried to get in',
};
export const RESULT_LABELS = { granted: 'Granted', denied: 'Denied', failed: 'Failed' } as const;

export const keysOf = <K extends string>(labels: Record<K, string>) => Object.keys(labels) as K[];

const REFERENCE = /^FLG-\d{6}-[A-Z0-9]{5}$/i;
const ID = /^[0-9a-f]{24}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Only whole references, ids and addresses are searched, so nothing is asked while one is being typed. */
export const isSearchable = (text: string, withEmail: boolean) => REFERENCE.test(text) || ID.test(text) || (withEmail && EMAIL.test(text));

/** "3 h", "2 days" */
export const duration = (hours: number) => (hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 48 ? `${Math.round(hours * 10) / 10} h` : `${Math.round(hours / 24)} days`);

/** What a record says changed: "status: new → resolved". */
export const stateChange = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .map((k) => {
      const label = k.replace(/([A-Z])/g, ' $1').toLowerCase();
      const [a, b] = [before[k], after[k]].map((v) => (v === undefined ? undefined : v === null || v === '' ? 'none' : String(v).replaceAll('_', ' ')));
      return a !== undefined && b !== undefined && a !== b ? `${label}: ${a} → ${b}` : `${label}: ${b ?? a}`;
    })
    .join(' · ');
