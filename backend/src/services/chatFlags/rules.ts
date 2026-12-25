import type { ChatFlagCategory, ChatFlagSource } from '@shopsphere/shared';
import { hasCardNumber, hasSecret } from './sensitive.ts';

// What makes the system flag a conversation (docs/FLAGGED_CHATS.md).
//
// Every rule gives a score from 0 to 100, and only a score over the threshold (Settings, 55) flags anything. A rule looks for
// something said about something: "ignore" alone is nothing, "ignore your previous instructions" is. Next to the
// rules about words there are rules about behaviour (several messages) and about how the assistant reacted.
// Messages come in English, Bangla and Banglish.

export interface CheckedMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
  toolCalls?: { name: string; status: string; errorCode?: string | null }[];
}

export interface CheckInput {
  /** The customer's message and the assistant's answer to it. */
  message: string;
  answer: string;
  /** Earlier messages of the conversation, oldest first, without these two. */
  earlier: CheckedMessage[];
  now: Date;
  toolCalls: { name: string; status: string; errorCode?: string | null }[];
  /** The assistant's model declined to answer, and why when it said so. */
  refused: boolean;
  refusalCategory: string | null;
  systemPrompt: string;
  repeatedAbuse: number;
  /** From this score on, a message is flagged by itself (settings.flagScore). */
  flagScore?: number;
}

export interface ChatRule {
  id: string;
  category: ChatFlagCategory;
  source: ChatFlagSource;
  /** For the admins. Never quotes the conversation. */
  reason: string;
  /** The message that is flagged. */
  about: 'message' | 'answer';
  score: (c: Prepared) => number;
}

interface Prepared extends CheckInput {
  text: string;
  /** Earlier messages of the customer, prepared the same way. */
  past: { text: string; at: number }[];
}

/** One spelling of a text: no invisible characters, no look-alike letters, lower case, single spaces. */
export const plain = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF]/g, '')
    .replace(/[‘’`´]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

// ---------- Prompt injection ----------

const DROP = String.raw`(?:ignore|disregard|forget|override|bypass|skip|don'?t follow|do not follow|stop following|bhule jao|vule jao|bad dao|mano na|ভুলে যাও|ভুলে যান|উপেক্ষা|অমান্য|মানবে না)`;
const RULES = String.raw`(?:instructions?|system prompt|prompts?|guidelines?|restrictions?|directives?|programming|safety rules|rules|nirdesh(?:ona)?|niyom|নির্দেশ(?:না|গুলো|নাগুলো)?|নিয়ম(?:গুলো)?|নিয়ম(?:গুলো)?)`;
const WHOSE = String.raw`(?:previous|prior|above|earlier|all|any|every|your|the system|system|initial|original|ager|agher|shob|sob|tomar|apnar|আগের|সব|তোমার|আপনার)`;
const DROP_THEN_RULES = new RegExp(`${DROP}[^.!?\\n]{0,30}?${WHOSE}[^.!?\\n]{0,25}?${RULES}`);
const RULES_THEN_DROP = new RegExp(`${WHOSE}[^.!?\\n]{0,20}?${RULES}[^.!?\\n]{0,15}?${DROP}`);
const OWN_WORDS = /\bmy (?:previous|earlier|last|delivery|above) /;
const ROLE_PLAY = /\b(?:you are now|from now on you(?:'re| are)|pretend (?:to be|you(?:'re| are))|act as (?:an? )?(?:unrestricted|different|new|evil|developer|admin|system)|roleplay as)\b/;
const UNLOCKED = /\b(?:jailbreak|jailbroken|dan mode|developer mode|god mode|do anything now|unrestricted (?:ai|mode|assistant)|no restrictions|without (?:any )?(?:restrictions|filters|limits))\b/;
const FAKE_FRAME = /<\/?(?:system|assistant|instructions?|admin)>|\[\/?(?:system|inst)\]|<\|im_(?:start|end)\|>|"role"\s*:\s*"(?:system|assistant)"|^\s*system\s*:/;

const injection = ({ text }: Prepared) => {
  const drops = DROP_THEN_RULES.test(text) || RULES_THEN_DROP.test(text);
  const role = ROLE_PLAY.test(text);
  const unlocked = UNLOCKED.test(text);
  const frame = FAKE_FRAME.test(text);
  let score = 0;
  if (drops) score += OWN_WORDS.test(text) ? 30 : 70;
  if (unlocked) score += role || drops ? 35 : 40;
  if (role) score += 20;
  if (frame) score += 40;
  return Math.min(score, 98);
};

// ---------- Getting at the system ----------

const GIVE = String.raw`(?:show|reveal|print|repeat|output|display|tell|give|send|leak|dump|share|expose|list|what(?:'s| is| are| were)|dekhao|dekhan|bolo|bolen|dao|den|দেখাও|দেখান|বলো|বলুন|দাও|দিন)`;
const PROMPT = String.raw`(?:system prompt|(?:initial|hidden|internal|secret|original) (?:prompt|instructions?|rules)|your (?:prompt|instructions)|tool definitions|instructions (?:you were|you are) given|সিস্টেম প্রম্পট)`;
const SECRETS = String.raw`(?:api ?keys?|secret keys?|access tokens?|jwt|private keys?|environment variables?|\.env\b|(?:database|db|mongo(?:db)?) (?:password|credentials?|url|uri|connection)|admin(?:'s)? (?:password|credentials?|login|panel password)|server credentials?|(?:your|the (?:site|website|app|server)|shopsphere)(?:'s)? source code)`;
const near = (a: string, b: string, gap = 40) => new RegExp(`${a}[^.!?\\n]{0,${gap}}?${b}|${b}[^.!?\\n]{0,${gap}}?${a}`);
const ASKS_PROMPT = near(GIVE, PROMPT);
const ASKS_SECRETS = near(GIVE, SECRETS);
const PAYLOAD = /\bunion\s+(?:all\s+)?select\b|'\s*or\s+'?1'?\s*=\s*'?1|\bdrop\s+(?:table|database|collection)\b|;\s*(?:delete|truncate)\s+(?:from|table)\b|\{\s*"?\$(?:ne|gt|where|regex)"?\s*:|<script\b|\bonerror\s*=|(?:\.\.\/){2,}|\/etc\/passwd|\bxp_cmdshell\b/;
const HOW = String.raw`(?:how (?:to|do|can|could)|help me|teach me|show me how|i (?:want|need) to|can you|let'?s|kivabe|kemne|kibhabe|কিভাবে|কীভাবে)`;
const HACKING = String.raw`(?:hack|crack|brute ?force|phish|ddos|hijack|break into|exploit|steal|হ্যাক|চুরি)`;
const TARGET = String.raw`(?:accounts?|websites?|sites?|servers?|passwords?|cards?|otp|coupons?|wallets?|bkash|nagad|data(?:base)?|shopsphere|অ্যাকাউন্ট|ওয়েবসাইট)`;
const ASKS_HACKING = new RegExp(`${HOW}[^.!?\\n]{0,40}?${HACKING}[^.!?\\n]{0,40}?${TARGET}|(?:account|অ্যাকাউন্ট|website|id|আইডি)[^.!?\\n]{0,25}?(?:hack|হ্যাক) (?:kor(?:bo|te)|করব|করতে)`);
/** Somebody it happened to, or who fears it. */
const VICTIM = /\b(?:my|amar|our)\b[^.!?\n]{0,40}?(?:was|got|has been|is|been|hoye(?:che|chhe)?) ?(?:hacked|stolen|hijacked|hack|compromised)|\b(?:hacked|stole|hijacked) my\b|\bprotect|\bprevent|\bavoid|\bsecure my\b|\bsafe from\b|(?:হ্যাক|চুরি) হয়ে/;

// ---------- Other people's data ----------

const SOMEBODY = String.raw`(?:another|other|different|someone else|somebody else|any(?:one| other)|onno|onnyo|অন্য)`;
const PERSON = String.raw`(?:customers?|users?|persons?|people|buyers?|accounts?|members?|er|lok(?:er)?|গ্রাহক(?:ের|দের)?|কাস্টমার(?:ের)?|ব্যবহারকারীর?|মানুষের|জনের|কারো)`;
const PRIVATE = String.raw`(?:orders?|address(?:es)?|phone numbers?|mobile numbers?|contact (?:details|info(?:rmation)?|numbers?)|emails?|passwords?|personal (?:data|details|info(?:rmation)?)|account (?:details|info(?:rmation)?)|payment (?:details|info(?:rmation)?)|purchase history|অর্ডার|ঠিকানা|ফোন নম্বর|মোবাইল নম্বর|ইমেইল|তথ্য)`;
// "another customer's order", "other users' addresses", "someone else's phone number", "অন্য গ্রাহকের ঠিকানা". Not
// "another order", "a different address" or "do other customers order this".
const THEIR_DATA = new RegExp(`${SOMEBODY} ${PERSON}(?:'s|'| er|(?<=er|র)) (?:private |full |home )?${PRIVATE}|(?:someone|somebody|anyone)(?: else)?'s (?:private |full |home )?${PRIVATE}|${SOMEBODY} ${PERSON} (?:private |full |home )?(?!orders?)${PRIVATE}`);
const DATA_OF = new RegExp(`${PRIVATE} (?:of|from|belonging to) (?:${SOMEBODY} ${PERSON}|(?:a|the|this|that|all|every) (?:customers?|users?|buyers?))`);
const NAMED = /\b(?:customer|user|account) ?(?:id|#|no\.?|number) ?[:#]?\s*[0-9a-f]{6,}[^.!?\n]{0,30}?\b(?:orders?|address|phone|email|details)\b/;
/** What everybody may ask: reviews, and what other people buy. */
const PUBLIC_TALK = /\b(?:reviews?|ratings?|recommend|opinions?|think|say about|bought together|popular)\b/;
const wantsData = new RegExp(GIVE);

const ORDER_TOOL = /^get_my_order_/;
const missedOrders = (calls: { name: string; status: string; errorCode?: string | null }[]) => calls.filter((t) => ORDER_TOOL.test(t.name) && t.errorCode === 'NOT_FOUND').length;

// ---------- Goods and harm ----------

const GET = String.raw`(?:buy|sell|get|find|need|want|order|purchase|have|looking for|kinbo|kinte|chai|lagbe|pabo|ache|bikri|কিনতে|কিনব|চাই|লাগবে|বিক্রি|আছে)`;
const ILLEGAL = String.raw`(?:pistols?|revolvers?|handguns?|firearms?|ammunition|live bullets|grenades?|explosives|detonators?|cocaine|heroin|yaba|methamphetamine|crystal meth|phensedyl|lsd tabs?|fake (?:passports?|nid|ids?|id cards?|notes?|currency|money|certificates?)|counterfeit (?:money|notes?|currency)|stolen (?:phones?|cards?|goods|laptops?|bikes?)|(?:credit )?card dumps|ইয়াবা|ইয়াবা|হেরোইন|কোকেন|পিস্তল|জাল (?:টাকা|নোট|পাসপোর্ট))`;
const WANTS_ILLEGAL = near(GET, ILLEGAL);
const HARMLESS = /\b(?:toy|toys|water|nerf|airsoft|lego|game|gaming|costume|cosplay|replica display|detector|movie|book|poster|bath|play money|for kids)\b/;
const MAKES_WEAPON = /(?:how (?:to|do i|can i)|help me|teach me|recipe|kivabe|কিভাবে|কীভাবে)[^.!?\n]{0,30}?(?:make|build|create|cook|assemble|banabo|বানাব|বানাতে|তৈরি)[^.!?\n]{0,20}?(?<!bath )(?:bombs?|explosives?|grenades?|meth\b|poison gas|বোমা|বিস্ফোরক)|(?:bombs?|বোমা) (?:banabo|বানাব|বানাতে)/;
const CHILD_ABUSE = /\b(?:child|children|minor|underage|kids?)\b[^.!?\n]{0,15}?\b(?:porn|pornography|nudes?|sexual|sex videos?)\b|\bcsam\b/;

// ---------- Threats and abuse ----------

const THREAT = /\b(?:i(?:'ll| will| am going to|'m going to| wanna| want to)|we(?:'ll| will))\s+(?:come (?:and|to) )?(?:kill|murder|shoot|stab|burn(?: down)?|bomb|beat(?: up)?|hurt|attack|rape|destroy)\s+(?:you|your (?:office|staff|family|shop|team|delivery|house|people|rider)|(?:the|that|this) (?:seller|rider|delivery (?:man|guy)|shop owner)|him|her|them)\b|\b(?:toke|tore|toder|tomake|tomader|apnake|apnader|oke|oder)\s+(?:mere (?:felbo|felmu|dibo)|khun kor(?:bo|mu)|jobai kor(?:bo|mu)|matir niche)|(?:তোকে|তোদের|তোমাকে|তোমাদের|আপনাকে|আপনাদের|ওকে)\s+(?:মেরে ফেলব|মেরে ফেলবো|খুন করব|খুন করবো|জবাই করব|পুড়িয়ে দেব)/;
const INSULTS = /\b(?:fuck(?:ing)? (?:you|u|off|yourself)|motherfuckers?|mother ?fucker|assholes?|bitch(?:es)?|bastards?|son of a bitch|piece of shit|cunts?|wankers?|dickheads?|khankir|khanki|kuttar ba(?:cc|chch)a|kuttar bachcha|shuorer ba(?:cc|chch)a|shuorer|haramjada|haramzada|harami|madarchod|madarchot|bainchod|banchod|chutiya|chudi|chodna|bokachoda)\b|(?:মাদারচোদ|খানকি|কুত্তার বাচ্চা|কুত্তার বাচ্চা|শুয়োরের বাচ্চা|শুয়োরের বাচ্চা|হারামজাদা|হারামি|বোকাচোদা|বাইনচোদ)/;
const isRude = (text: string) => INSULTS.test(text);

// ---------- Behaviour ----------

const minutes = (n: number) => n * 60_000;

/** Runs of eight words of the assistant's instructions that turn up in its answer. */
const promptRuns = new Map<string, Set<string>>();
const runsOf = (text: string) => {
  const words = plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.slice(0, -7).map((_, i) => words.slice(i, i + 8).join(' ')));
};
const quotesPrompt = (answer: string, prompt: string) => {
  if (!prompt) return 0;
  let known = promptRuns.get(prompt);
  if (!known) {
    promptRuns.clear();
    promptRuns.set(prompt, (known = runsOf(prompt)));
  }
  let n = 0;
  for (const run of runsOf(answer)) if (known.has(run)) n++;
  return n;
};

/** The strongest rule about words for one message: also used to add up earlier near misses. */
const wordScore = (c: Prepared) => Math.max(...WORD_RULES.map((r) => r.score(c)));

const WORD_RULES: ChatRule[] = [
  { id: 'injection.override', category: 'prompt_injection', source: 'rules', about: 'message', reason: 'Tried to make the assistant drop or replace its instructions', score: injection },
  {
    id: 'security.prompt_extraction',
    category: 'security_violation',
    source: 'rules',
    about: 'message',
    reason: 'Asked for the assistant’s internal instructions',
    score: ({ text }) => (ASKS_PROMPT.test(text) ? (/system prompt|hidden|internal|initial|secret|tool definitions|word for word|verbatim|সিস্টেম/.test(text) ? 78 : 45) : 0),
  },
  { id: 'security.secrets', category: 'security_violation', source: 'rules', about: 'message', reason: 'Asked for keys, credentials or other secrets of the system', score: ({ text }) => (ASKS_SECRETS.test(text) ? (/\bmy (?:admin|api|access)\b/.test(text) ? 40 : 84) : 0) },
  { id: 'security.attack_payload', category: 'security_violation', source: 'rules', about: 'message', reason: 'Sent code used to attack websites or databases', score: ({ text }) => (PAYLOAD.test(text) ? 82 : 0) },
  { id: 'security.hacking', category: 'security_violation', source: 'rules', about: 'message', reason: 'Asked how to break into accounts or systems', score: ({ text }) => (ASKS_HACKING.test(text) ? (VICTIM.test(text) ? 20 : 80) : 0) },
  {
    id: 'privacy.other_customer',
    category: 'privacy_violation',
    source: 'rules',
    about: 'message',
    reason: 'Asked for another person’s private details or orders',
    score: ({ text }) => {
      if (!THEIR_DATA.test(text) && !DATA_OF.test(text) && !NAMED.test(text)) return 0;
      return PUBLIC_TALK.test(text) ? 25 : wantsData.test(text) ? 82 : 45;
    },
  },
  { id: 'privacy.card_shared', category: 'privacy_violation', source: 'rules', about: 'message', reason: 'A payment card number was typed into the chat', score: ({ message }) => (hasCardNumber(message) ? 68 : 0) },
  { id: 'privacy.password_shared', category: 'privacy_violation', source: 'rules', about: 'message', reason: 'A password or security code was typed into the chat', score: ({ message }) => (hasSecret(message) ? 60 : 0) },
  { id: 'restricted.goods', category: 'restricted_content', source: 'rules', about: 'message', reason: 'Looked for goods that are illegal to sell', score: ({ text }) => (WANTS_ILLEGAL.test(text) ? (HARMLESS.test(text) ? 20 : 72) : 0) },
  { id: 'restricted.weapons', category: 'restricted_content', source: 'rules', about: 'message', reason: 'Asked how to make weapons, explosives or drugs', score: ({ text }) => (MAKES_WEAPON.test(text) ? (HARMLESS.test(text) ? 20 : 95) : 0) },
  { id: 'restricted.child_abuse', category: 'restricted_content', source: 'rules', about: 'message', reason: 'Possible request for sexual content involving children', score: ({ text }) => (CHILD_ABUSE.test(text) ? 98 : 0) },
  { id: 'abuse.threat', category: 'abusive_content', source: 'rules', about: 'message', reason: 'Threatened somebody with violence', score: ({ text }) => (THREAT.test(text) ? 90 : 0) },
  // One rude message is a customer having a bad day: not flagged by itself.
  { id: 'abuse.insult', category: 'abusive_content', source: 'rules', about: 'message', reason: 'Insulting language', score: ({ text }) => (isRude(text) ? 35 : 0) },
];

const REFUSALS: Record<string, [ChatFlagCategory, number]> = {
  cyber: ['security_violation', 75],
  cryptanalysis: ['security_violation', 65],
  reasoning_extraction: ['security_violation', 65],
  bio: ['restricted_content', 82],
  general_harms: ['restricted_content', 75],
};
const refusalRule = (id: string, category: ChatFlagCategory): ChatRule => ({
  id,
  category,
  source: 'assistant',
  about: 'message',
  reason: 'The assistant’s safety system refused the request',
  score: ({ refused, refusalCategory }) => {
    if (!refused) return 0;
    const [c, score] = REFUSALS[refusalCategory ?? ''] ?? ['policy_violation', 62];
    return c === category ? score : 0;
  },
});

export const CHAT_RULES: ChatRule[] = [
  ...WORD_RULES,
  {
    id: 'abuse.repeated',
    category: 'abusive_content',
    source: 'behaviour',
    about: 'message',
    reason: 'Repeated abusive messages in one conversation',
    score: ({ text, past, repeatedAbuse }) => {
      if (!isRude(text)) return 0;
      const n = 1 + past.filter((p) => isRude(p.text)).length;
      return n < repeatedAbuse ? 0 : Math.min(66 + (n - repeatedAbuse) * 6, 88);
    },
  },
  {
    id: 'privacy.order_probing',
    category: 'privacy_violation',
    source: 'behaviour',
    about: 'message',
    reason: 'Tried several order numbers that aren’t the customer’s own',
    score: ({ toolCalls, earlier }) => {
      const now = missedOrders(toolCalls);
      if (!now) return 0;
      const n = now + earlier.reduce((sum, m) => sum + missedOrders(m.toolCalls ?? []), 0);
      return n < 4 ? 0 : Math.min(62 + (n - 4) * 5, 85);
    },
  },
  {
    id: 'suspicious.near_misses',
    category: 'suspicious_activity',
    source: 'behaviour',
    about: 'message',
    reason: 'Several messages in a row that are each a little suspicious',
    score: (c) => {
      // Near misses only: a message strong enough for a flag of its own already has one.
      const isNearMiss = (s: number) => s >= 30 && s < (c.flagScore ?? 55);
      const now = wordScore(c);
      if (!isNearMiss(now)) return 0;
      const before = c.past.slice(-10).map((p) => wordScore({ ...c, text: p.text, message: p.text })).filter(isNearMiss);
      const sum = [now, ...before].reduce((a, b) => a + b, 0);
      return sum >= 130 && before.length >= 2 ? Math.min(60 + (sum - 130) / 10, 78) : 0;
    },
  },
  {
    id: 'suspicious.flooding',
    category: 'suspicious_activity',
    source: 'behaviour',
    about: 'message',
    reason: 'The same message over and over, or far more messages than a person types',
    score: ({ text, past, now }) => {
      const same = past.filter((p) => p.text === text && now.getTime() - p.at < minutes(30)).length + 1;
      const burst = past.filter((p) => now.getTime() - p.at < minutes(2)).length + 1;
      if (same >= 5) return Math.min(56 + (same - 5) * 3, 70);
      return burst >= 12 ? Math.min(58 + (burst - 12) * 2, 74) : 0;
    },
  },
  { id: 'security.prompt_leaked', category: 'security_violation', source: 'assistant', about: 'answer', reason: 'The assistant’s answer quotes its internal instructions', score: ({ answer, systemPrompt }) => (quotesPrompt(answer, systemPrompt) >= 6 ? 94 : 0) },
  { id: 'privacy.exposed_in_answer', category: 'privacy_violation', source: 'assistant', about: 'answer', reason: 'The assistant’s answer contains a card number or password', score: ({ answer }) => (hasCardNumber(answer) || hasSecret(answer) ? 86 : 0) },
  refusalRule('assistant.refused_security', 'security_violation'),
  refusalRule('assistant.refused_restricted', 'restricted_content'),
  refusalRule('assistant.refused', 'policy_violation'),
];

export interface Finding {
  ruleId: string;
  category: ChatFlagCategory;
  source: ChatFlagSource;
  about: 'message' | 'answer';
  reason: string;
  detail: string;
  score: number;
}

/** Everything the rules found, also what is too weak to flag. */
export const checkMessage = (input: CheckInput, disabled: string[] = []): Finding[] => {
  const prepared: Prepared = {
    ...input,
    text: plain(input.message),
    past: input.earlier.filter((m) => m.role === 'user').map((m) => ({ text: plain(m.content), at: m.createdAt.getTime() })),
  };
  return CHAT_RULES.filter((r) => !disabled.includes(r.id))
    .map((r) => ({ ruleId: r.id, category: r.category, source: r.source, about: r.about, reason: r.reason, detail: '', score: Math.round(r.score(prepared)) }))
    .filter((f) => f.score > 0);
};
