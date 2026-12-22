import type { AssistantLanguage } from '@shopsphere/shared';

// Which language a customer wrote in (docs/AI_TOOL_BASED_ANSWERS.md): Bangla script, Banglish (Bangla in Latin
// letters) or English. The assistant answers in the same one; the guess is also kept for the usage statistics.

const BENGALI = /[\u0980-\u09FF]/g;

// Common Bangla words as people type them in Latin letters. Two or more make it Banglish.
const BANGLISH_WORDS = new Set([
  'ami', 'amar', 'amake', 'amra', 'apni', 'apnar', 'tumi', 'tomar', 'ki', 'keno', 'kothay', 'kotha', 'kobe', 'kokhon', 'koto', 'kemon',
  'ache', 'achhe', 'nai', 'nei', 'na', 'hobe', 'hoye', 'hoyeche', 'korbo', 'korte', 'koren', 'korun', 'kori', 'kore', 'chai', 'dao', 'den', 'din',
  'bolo', 'bolen', 'janan', 'jante', 'ta', 'ti', 'gulo', 'ekta', 'ekhon', 'kintu', 'ar', 'theke', 'jonno', 'diye', 'pabo', 'pai', 'pete',
  'valo', 'bhalo', 'dam', 'daam', 'taka', 'kom', 'beshi', 'shob', 'sob', 'onek', 'ase', 'jabe', 'jay', 'parbo', 'parben', 'lagbe', 'dekhan',
  'dekhao', 'bujhi', 'thik', 'accha', 'acha', 'haa', 'hya', 'oi', 'eita', 'oita', 'eta', 'ota', 'kon', 'konta', 'koyta', 'pathan', 'pathiye',
]);

export const detectLanguage = (text: string): AssistantLanguage => {
  const letters = text.replace(/[^\p{L}]/gu, '').length || 1;
  if ((text.match(BENGALI)?.length ?? 0) / letters >= 0.3) return 'bn';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hits = words.filter((w) => BANGLISH_WORDS.has(w)).length;
  return hits >= 2 || (hits === 1 && words.length <= 3) ? 'banglish' : 'en';
};

export const LANGUAGE_NAMES: Record<AssistantLanguage, string> = {
  en: 'English',
  bn: 'Bangla (in Bengali script)',
  banglish: 'Banglish (Bangla written in Latin letters)',
};
