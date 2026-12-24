import type { ChatAccessPurpose, ChatFlagConversationResponse, ChatFlagDetails, ChatFlagMessage } from '@shopsphere/shared';
import { Archive, Bot, EyeOff, Flag, LockKeyhole, Search, UserRound, X } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { flaggedChatApi } from '../../api/flaggedChatApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { keysOf, PURPOSE_LABELS, SOURCE_LABELS } from '../../utils/flaggedChats.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import Pager from '../common/Pager.tsx';
import { Busy, LoadError, SeverityBadge } from './flagUi.tsx';

function Message({ m, found, revealed, revealing, onReveal }: { m: ChatFlagMessage; found: boolean; revealed?: string; revealing: boolean; onReveal: () => void }) {
  const mine = m.sender === 'customer';
  return (
    <li className={`fc-message is-${m.sender} ${m.flagged ? 'is-flagged' : ''} ${found ? 'is-found' : ''}`} data-flagged={m.flagged || undefined}>
      <span className="fc-message__who" aria-hidden="true">
        {mine ? <UserRound size={16} /> : <Bot size={16} />}
      </span>
      <div className="fc-message__body">
        <header>
          <strong>{mine ? 'Customer' : 'Assistant'}</strong>
          <time dateTime={m.at}>{formatDateTime(m.at)}</time>
          {m.flagged && (
            <span className="fc-message__flag">
              <Flag size={12} aria-hidden="true" /> Flagged
            </span>
          )}
        </header>
        <p>{revealed ?? m.text}</p>
        {m.canReveal && revealed === undefined && (
          <button type="button" className="fc-reveal" onClick={onReveal} disabled={revealing}>
            {revealing ? <Busy when /> : <EyeOff size={13} aria-hidden="true" />} Show hidden contact details
          </button>
        )}
        {m.reasons.length > 0 && (
          <ul className="fc-reasons" aria-label="Why it was flagged">
            {m.reasons.map((r) => (
              <li key={r.ruleId}>
                <SeverityBadge severity={r.severity} />
                <span>
                  {r.reason}
                  <small>
                    {SOURCE_LABELS[r.source]} · {r.ruleId}
                    {r.detail && ` · ${r.detail}`}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/** The conversation, read-only. Closed until the admin says why they need it: opening it is recorded. */
export default function FlagConversation({ flag }: { flag: ChatFlagDetails }) {
  const { notify } = useShop();
  const listRef = useRef<HTMLOListElement>(null);
  const [purpose, setPurpose] = useState<ChatAccessPurpose>('flag_review');
  const [data, setData] = useState<ChatFlagConversationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealing, setRevealing] = useState('');
  const [text, setText] = useState('');
  const [found, setFound] = useState<string[] | null>(null);

  const load = async (page: number) => {
    setLoading(true);
    setError('');
    try {
      setData(await flaggedChatApi.conversation(flag.id, purpose, page));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  };
  const reveal = async (id: string) => {
    setRevealing(id);
    try {
      const res = await flaggedChatApi.reveal(flag.id, id, purpose);
      setRevealed((r) => ({ ...r, [id]: res.text }));
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setRevealing('');
    }
  };
  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 2) return;
    try {
      const { messageIds } = await flaggedChatApi.searchConversation(flag.id, text.trim(), purpose);
      setFound(messageIds);
      requestAnimationFrame(() => listRef.current?.querySelector('.is-found')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    }
  };

  if (!data) {
    return (
      <form
        className="fc-gate"
        onSubmit={(e) => {
          e.preventDefault();
          void load(1);
        }}
      >
        <LockKeyhole size={26} aria-hidden="true" />
        <strong>This conversation is private</strong>
        <p>Open it only if you need it. Your name, the time and the reason are recorded.</p>
        <label className="hlp-field">
          <span>Why do you need it?</span>
          <select value={purpose} onChange={(e) => setPurpose(e.target.value as ChatAccessPurpose)}>
            {keysOf(PURPOSE_LABELS).map((p) => (
              <option key={p} value={p}>
                {PURPOSE_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn--primary" disabled={loading}>
          <Busy when={loading} /> Open the conversation
        </button>
        {error && <LoadError message={error} />}
      </form>
    );
  }

  const here = new Set(data.messages.map((m) => m.id));
  const elsewhere = found?.filter((id) => !here.has(id)).length ?? 0;
  return (
    <div className="fc-conversation">
      <form className="fc-find" role="search" onSubmit={search}>
        <div className="hlp-admin-search">
          <Search size={16} aria-hidden="true" />
          <input value={text} maxLength={100} onChange={(e) => setText(e.target.value)} placeholder="Find in this conversation" aria-label="Find in this conversation" autoComplete="off" />
          {found && (
            <button
              type="button"
              className="fc-clear"
              aria-label="Clear search"
              onClick={() => {
                setFound(null);
                setText('');
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <button type="submit" className="btn btn--ghost btn--sm" disabled={text.trim().length < 2}>
          Find
        </button>
        <small role="status">{found && (found.length ? `${found.length} found${elsewhere ? `, ${elsewhere} on other pages` : ''}` : 'Nothing found')}</small>
      </form>
      {data.retainedOnly && (
        <p className="fc-note">
          <Archive size={16} aria-hidden="true" />
          <span>The conversation itself is gone: it expired or the customer deleted it. These are the messages that were kept with the flag.</span>
        </p>
      )}
      {error && <LoadError message={error} />}
      <ol className={`fc-messages ${loading ? 'is-loading' : ''}`} ref={listRef} aria-label="Messages, oldest first">
        {data.messages.map((m) => (
          <Message key={m.id} m={m} found={found?.includes(m.id) ?? false} revealed={revealed[m.id]} revealing={revealing === m.id} onReveal={() => void reveal(m.id)} />
        ))}
      </ol>
      {!data.messages.length && <p className="aia-empty">There are no messages left of this conversation.</p>}
      <Pager page={data.page} pages={data.pages} disabled={loading} onPage={(p) => void load(p)} />
    </div>
  );
}
