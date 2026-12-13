import { matchingParts } from '../../utils/highlight.ts';

/** A text with what was searched for marked. Plain text all the way: nothing in it is read as HTML. */
export default function Highlight({ text, search }: { text: string; search: string }) {
  return matchingParts(text, search).map((part, i) => (part.match ? <mark key={i}>{part.text}</mark> : part.text));
}
