// Personal details inside a text (docs/FLAGGED_CHATS.md): finding them, and masking them for whoever reads a flagged
// conversation. Contact details can be revealed one message at a time; card numbers and passwords never.

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE = /(?<![\d-])(?:\+?88[\s-]?)?0(?:[\s-]?\d){10}(?!\d)/g;
const CARD = /(?<!\d)[3-6]\d{3}(?:[ -]?\d){11,12}(?!\d)/g;
/** "my password is hunter2", "otp: 123456", "cvv 123". The value is the last group. */
const SECRET = /\b(pass ?word|passcode|(?:atm|card|bkash|nagad) pin|otp|cvv|cvc|verification code)\b(\s*(?:is|was|:|=|holo|hocche)\s*|\s+(?=\S*\d))(\S{3,64})/gi;
const BANGLA_SECRET = /(পাসওয়ার্ড|পাসওয়ার্ড|পিন|ওটিপি)(\s*(?:হলো|হল|হচ্ছে|:|=)\s*)(\S{3,64})/g;
/** Words that follow "password is" without being one. */
const NOT_A_SECRET = /^(?:wrong|incorrect|not|invalid|required|needed|working|correct|forgotten|lost|expired|reset|changed|the|a|my|too|very|so|safe|secure|saved|always|also|never|being|asked)\b/i;

/** The check digit of a card number (Luhn). */
export const isCardNumber = (text: string) => {
  const digits = text.replace(/\D/g, '');
  if (digits.length < 15 || digits.length > 16) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
};

export const hasCardNumber = (text: string) => (text.match(CARD) ?? []).some(isCardNumber);

const isSecret = (value: string) => !NOT_A_SECRET.test(value);
export const hasSecret = (text: string) => [...text.matchAll(SECRET), ...text.matchAll(BANGLA_SECRET)].some((m) => isSecret(m[3]));

const maskEmail = (email: string) => {
  const [name, domain] = email.split('@');
  return `${name[0]}•••@${domain[0]}•••${domain.slice(domain.lastIndexOf('.'))}`;
};
const maskPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, '');
  return `${digits.slice(0, 3)}••••••${digits.slice(-2)}`;
};

export const maskedEmail = (email: string) => (email.includes('@') ? maskEmail(email) : '');

/** Never shown to anybody. */
const withoutSecrets = (text: string) =>
  text
    .replace(CARD, (m) => (isCardNumber(m) ? '[card number hidden]' : m))
    .replace(SECRET, (m, word: string, link: string, value: string) => (isSecret(value) ? `${word}${link}[hidden]` : m))
    .replace(BANGLA_SECRET, (m, word: string, link: string, value: string) => (isSecret(value) ? `${word}${link}[hidden]` : m));

const withoutContacts = (text: string) => text.replace(EMAIL, maskEmail).replace(PHONE, maskPhone);

/** `reveal`: with contact details, still without card numbers and passwords. */
export const maskText = (text: string, { reveal = false } = {}) => {
  const safe = withoutSecrets(text);
  const masked = withoutContacts(safe);
  return { text: reveal ? safe : masked, masked: masked !== text, canReveal: masked !== safe };
};
