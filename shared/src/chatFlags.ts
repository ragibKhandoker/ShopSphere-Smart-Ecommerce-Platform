// Admin > Flagged by System (docs/FLAGGED_CHATS.md): shopping assistant conversations the system flagged, who may read
// them, and the record of everybody who did.
import type { ApiOk, IsoDate } from './common.ts';

/** What an admin may do with flagged chats. An admin without a level has no access at all. */
export type ChatAccessLevel = 'super' | 'security' | 'compliance' | 'support';
export type ChatFlagTeam = 'security' | 'compliance';
export type ChatFlagCategory =
  | 'prompt_injection'
  | 'security_violation'
  | 'privacy_violation'
  | 'abusive_content'
  | 'suspicious_activity'
  | 'restricted_content'
  | 'policy_violation'
  | 'other';
export type ChatFlagSeverity = 'low' | 'medium' | 'high' | 'critical';
export type ChatFlagStatus = 'new' | 'under_review' | 'escalated' | 'resolved' | 'dismissed';
/** rules: what was written; behaviour: a pattern over several messages; assistant: how the assistant reacted; ai: the AI check. */
export type ChatFlagSource = 'rules' | 'behaviour' | 'assistant' | 'ai';
/** Why somebody opens a conversation. Recorded with every access. */
export type ChatAccessPurpose = 'flag_review' | 'escalation' | 'customer_request' | 'quality_check';

export interface ChatFlagPerson {
  id: string;
  name: string;
}

/** What the signed-in admin may do with one flag. The server checks again on every request. */
export interface ChatFlagPermissions {
  /** Read the conversation. */
  read: boolean;
  /** Start the review, add notes, escalate. */
  work: boolean;
  /** Resolve and dismiss. */
  close: boolean;
  assign: boolean;
  export: boolean;
  /** Open a closed flag again. */
  reopen: boolean;
  /** See who accessed it. */
  audit: boolean;
}

/** A row of the list: never any text of the conversation. */
export interface ChatFlagSummary {
  id: string;
  /** "FLG-261224-7QK4M" */
  reference: string;
  conversationId: string;
  /** null: a guest, or an account that was deleted. The email is masked unless the admin may read the conversation. */
  customer: { id: string; name: string; email: string } | null;
  category: ChatFlagCategory;
  severity: ChatFlagSeverity;
  source: ChatFlagSource;
  /** The rule that found it, e.g. "injection.override". */
  ruleId: string;
  /** In words, without quoting the conversation. */
  reason: string;
  flaggedMessages: number;
  status: ChatFlagStatus;
  assignedTo: ChatFlagPerson | null;
  teams: ChatFlagTeam[];
  /** When a review is late. null once closed. */
  dueAt: IsoDate | null;
  overdue: boolean;
  createdAt: IsoDate;
  updatedAt: IsoDate;
  can: ChatFlagPermissions;
}

export interface ChatFlagDetails extends ChatFlagSummary {
  conversation: {
    id: string;
    /** false: the customer deleted it or it expired. The flagged messages are still there. */
    available: boolean;
    startedAt: IsoDate | null;
    messageCount: number;
    language: string;
    assistantModel: string;
  };
  detections: { ruleId: string; source: ChatFlagSource; reason: string; severity: ChatFlagSeverity; score: number; messageId: string; at: IsoDate }[];
  reviewStartedAt: IsoDate | null;
  reviewStartedBy: ChatFlagPerson | null;
  escalations: { team: ChatFlagTeam; reason: string; by: ChatFlagPerson | null; at: IsoDate }[];
  closedAt: IsoDate | null;
  closedBy: ChatFlagPerson | null;
  /** The resolution summary, or why it was dismissed. */
  closingNote: string;
  assignments: { id: string; assignedTo: ChatFlagPerson | null; assignedBy: ChatFlagPerson | null; reason: string; at: IsoDate }[];
  /** For admins only. Empty for somebody who can't read the conversation. */
  notes: { id: string; text: string; author: ChatFlagPerson | null; at: IsoDate }[];
}

export interface ChatFlagMessage {
  id: string;
  sender: 'customer' | 'assistant';
  /** Email addresses, phone numbers, card numbers and passwords are masked. */
  text: string;
  /** Contact details in it can be shown with "reveal". Card numbers and passwords never. */
  canReveal: boolean;
  masked: boolean;
  at: IsoDate;
  flagged: boolean;
  reasons: { ruleId: string; reason: string; severity: ChatFlagSeverity; source: ChatFlagSource; detail: string }[];
}

/** GET /admin/flagged-chats/access: for the menu. Open to every admin. */
export type ChatFlagAccessResponse = ApiOk<{ level: ChatAccessLevel | null }>;

export type ChatFlagSort = 'newest' | 'oldest' | 'severity' | 'status';
/** GET /admin/flagged-chats */
export interface ChatFlagQuery {
  /** A flag reference, conversation id or customer id; a full email address for those who may read conversations. */
  search?: string;
  status?: ChatFlagStatus | 'open' | 'overdue' | 'all';
  severity?: ChatFlagSeverity | 'all';
  category?: ChatFlagCategory | 'all';
  source?: ChatFlagSource | 'all';
  /** An admin's id, "me" or "none". */
  assignedTo?: string;
  from?: string;
  to?: string;
  sort?: ChatFlagSort;
  page?: number;
  limit?: number;
}
export type ChatFlagListResponse = ApiOk<{ flags: ChatFlagSummary[]; total: number; page: number; pages: number }>;
export type ChatFlagResponse = ApiOk<{ flag: ChatFlagDetails }>;
/** GET /admin/flagged-chats/:id/conversation?purpose= */
export type ChatFlagConversationResponse = ApiOk<{
  messages: ChatFlagMessage[];
  /** true: the conversation is gone, these are the flagged messages kept with the flag. */
  retainedOnly: boolean;
  total: number;
  page: number;
  pages: number;
}>;
export type ChatFlagSearchResponse = ApiOk<{ messageIds: string[] }>;
export type ChatFlagRevealResponse = ApiOk<{ messageId: string; text: string }>;
export type ChatFlagExportResponse = ApiOk<{ fileName: string; content: string }>;
/** GET /admin/flagged-chats/assignees */
export type ChatFlagAssigneesResponse = ApiOk<{ admins: (ChatFlagPerson & { level: ChatAccessLevel })[] }>;

/** GET /admin/flagged-chats/analytics?days= */
export type ChatFlagAnalyticsResponse = ApiOk<{
  days: number;
  /** Now, whatever the period. */
  cards: { conversations: number; new: number; underReview: number; critical: number; escalated: number; resolved: number; overdue: number };
  byCategory: { category: ChatFlagCategory; count: number }[];
  bySeverity: { severity: ChatFlagSeverity; count: number }[];
  /** Every day of the period, also those without flags. */
  daily: { day: string; count: number }[];
  /** Of the flags of the period, 0 to 1. null while there is nothing to divide by. */
  resolutionRate: number | null;
  falsePositiveRate: number | null;
  averageReviewHours: number | null;
}>;

// ---------- Super admins ----------

export type ChatFlagAuditAction =
  | 'flag_opened'
  | 'conversation_viewed'
  | 'message_viewed'
  | 'content_searched'
  | 'flags_searched'
  | 'conversation_exported'
  | 'review_started'
  | 'reopened'
  | 'assigned'
  | 'note_added'
  | 'escalated'
  | 'resolved'
  | 'dismissed'
  | 'settings_changed'
  | 'access_changed'
  | 'audit_viewed'
  | 'access_attempt';

export interface ChatFlagAuditEntry {
  id: string;
  /** Its place in the log: a missing number means a record was removed. */
  seq: number;
  adminId: string | null;
  adminName: string;
  adminRole: string;
  flagId: string | null;
  flagReference: string;
  conversationId: string | null;
  action: ChatFlagAuditAction;
  /** failed: allowed, but it could not be done (somebody else changed the flag first). */
  result: 'granted' | 'denied' | 'failed';
  reason: string;
  /** The request it came with, e.g. "GET /admin/flagged-chats/:id/conversation". */
  relatedAction: string;
  previousState: Record<string, string | number | null>;
  newState: Record<string, string | number | null>;
  ipAddress: string;
  userAgent: string;
  createdAt: IsoDate;
}
export interface ChatFlagAuditQuery {
  action?: ChatFlagAuditAction | 'all';
  result?: 'granted' | 'denied' | 'failed' | 'all';
  adminId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}
export type ChatFlagAuditResponse = ApiOk<{ entries: ChatFlagAuditEntry[]; total: number; page: number; pages: number }>;
/** POST /admin/flagged-chats/audit-logs/verify */
export type ChatFlagAuditCheckResponse = ApiOk<{ intact: boolean; checked: number; problem: string }>;

export interface ChatFlagSettings {
  enabled: boolean;
  /** Scores (0 to 100) from which a message is flagged, and from which it is medium, high and critical. */
  flagScore: number;
  mediumScore: number;
  highScore: number;
  criticalScore: number;
  /** Rude messages in one conversation before it is flagged. */
  repeatedAbuse: number;
  /** Hours before an open flag is overdue. */
  dueHours: Record<ChatFlagSeverity, number>;
  /** Days a closed flag is kept with its notes. */
  retentionDays: number;
  disabledRules: string[];
}
export type ChatFlagSettingsResponse = ApiOk<{
  settings: ChatFlagSettings;
  rules: { id: string; category: ChatFlagCategory; source: ChatFlagSource; reason: string }[];
  /** The AI check is switched on in the server's environment only. */
  aiCheck: 'off' | 'borderline' | 'all';
}>;

export type ChatFlagAdminsResponse = ApiOk<{ admins: (ChatFlagPerson & { email: string; level: ChatAccessLevel | null; isActive: boolean })[] }>;
