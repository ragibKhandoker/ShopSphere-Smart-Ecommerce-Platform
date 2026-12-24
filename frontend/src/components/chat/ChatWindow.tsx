import { AlertCircle, ArrowDown, ArrowLeft, Loader2, Lock, MessageSquareOff, RefreshCw, Store, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { chatApi } from '../../api/chatApi.ts';
import { ApiError } from '../../api/client.ts';
import { useChat } from '../../context/ChatContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { ChatMessage, Conversation, ConversationDetail } from '../../types/chat.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { dayLabel, laterStatus, mergeMessages, messageTime, newClientId, presenceText, sameDay, withPresence, type PendingMessage } from '../../utils/chat.ts';
import { formatDate } from '../../utils/orderStatus.ts';
import { storeUrl } from '../../utils/stores.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import ChatAvatar from './ChatAvatar.tsx';
import ChatComposer from './ChatComposer.tsx';
import ChatProductCard from './ChatProductCard.tsx';
import MessageStatusIcon from './MessageStatusIcon.tsx';

interface ChatWindowProps {
  conversationId: string;
  /** The product the customer came from (?product=): the next message is about it. */
  productHint: string | null;
  onProductHintUsed: () => void;
  /** Something changed that the list shows. */
  onChange: (conversation: Conversation) => void;
}

/** How close to the bottom still counts as "at the bottom", in pixels. */
const NEAR_BOTTOM = 120;

const QUICK_QUESTIONS = ['Is this item available?', 'When can it be delivered?', 'Does it come with a warranty?'];

/** One conversation: its messages, page by page, and the box to write in. */
export default function ChatWindow({ conversationId, productHint, onProductHintUsed, onChange }: ChatWindowProps) {
  const chat = useChat();
  const { notify } = useShop();
  const { on, join, leave, markRead, send, presence, typing, home, role } = chat;

  const [conversation, setConversation] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'missing'>('loading');
  const [error, setError] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [newBelow, setNewBelow] = useState(0);
  const [confirmClose, setConfirmClose] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  /** What the next render does with the scroll position. */
  const scrollPlan = useRef<{ kind: 'bottom' } | { kind: 'keep'; height: number; top: number } | null>(null);
  const current = useRef(conversationId);
  current.current = conversationId;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;

  const keepConversation = useCallback((next: Conversation) => {
    setConversation((old) => (old && old.id === next.id ? { ...old, ...next } : old));
    onChangeRef.current(next);
  }, []);

  /** Read what is there, while the tab is being looked at. */
  const readNow = useCallback(() => {
    if (document.visibilityState !== 'visible') return;
    const id = current.current;
    markRead(id).catch(() => {});
  }, [markRead]);

  // ---------- Loading ----------
  useEffect(() => {
    let gone = false;
    setState('loading');
    setMessages([]);
    setPending([]);
    setConversation(null);
    setNewBelow(0);
    Promise.all([chatApi.get(conversationId), chatApi.messages(conversationId)])
      .then(([{ conversation: c }, page]) => {
        if (gone) return;
        setConversation(c);
        setMessages(page.messages);
        setHasMore(page.hasMore);
        setState('ready');
        scrollPlan.current = { kind: 'bottom' };
        onChangeRef.current(c);
        if (c.unread > 0 || page.messages.some((m) => m.status !== 'read' && m.receiverId === chat.userId)) readNow();
      })
      .catch((err) => {
        if (gone) return;
        setError(readApiError(err).message);
        setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'error');
      });
    void join(conversationId);
    return () => {
      gone = true;
      leave(conversationId);
    };
    // chat.userId never changes while this is shown (another account remounts the page).
  }, [conversationId, attempt, join, leave, readNow]);

  // Read what arrived while the tab was in the background, once it is looked at.
  useEffect(() => {
    const look = () => document.visibilityState === 'visible' && conversation && conversation.unread > 0 && readNow();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [conversation, readNow]);

  // After a lost connection: what came meanwhile.
  const wasConnected = useRef(chat.connected);
  useEffect(() => {
    const back = chat.connected && !wasConnected.current;
    wasConnected.current = chat.connected;
    if (!back || state !== 'ready') return;
    chatApi
      .messages(conversationId)
      .then((page) => {
        if (current.current !== conversationId) return;
        setMessages((list) => mergeMessages(list, page.messages));
        readNow();
      })
      .catch(() => {});
  }, [chat.connected, conversationId, state, readNow]);

  // ---------- Live ----------
  useEffect(() => {
    const mine = (id: string) => id === current.current;
    const offs = [
      on('message:new', ({ message, conversation: c }) => {
        if (!mine(message.conversationId)) return;
        if (!atBottom.current) setNewBelow((n) => n + 1);
        else scrollPlan.current = { kind: 'bottom' };
        setMessages((list) => mergeMessages(list, [message]));
        keepConversation(c);
        readNow();
      }),
      on('message:sent', ({ message, conversation: c }) => {
        if (!mine(message.conversationId)) return;
        if (message.clientId) setPending((list) => list.filter((p) => p.clientId !== message.clientId));
        if (atBottom.current) scrollPlan.current = { kind: 'bottom' };
        setMessages((list) => mergeMessages(list, [message]));
        keepConversation(c);
      }),
      ...(['message:delivered', 'message:read'] as const).map((event) =>
        on(event, ({ conversationId: id, messageIds, status, at }) => {
          if (!mine(id)) return;
          const ids = new Set(messageIds);
          setMessages((list) =>
            list.map((m) =>
              ids.has(m.id)
                ? {
                    ...m,
                    status: laterStatus(m.status, status),
                    deliveredAt: m.deliveredAt ?? at,
                    readAt: status === 'read' ? (m.readAt ?? at) : m.readAt,
                  }
                : m,
            ),
          );
        }),
      ),
      on('conversation:updated', ({ conversation: c }) => mine(c.id) && keepConversation(c)),
    ];
    return () => offs.forEach((off) => off());
  }, [on, keepConversation, readNow]);

  // ---------- Scrolling ----------
  useLayoutEffect(() => {
    const box = scroller.current;
    const plan = scrollPlan.current;
    if (!box || !plan) return;
    scrollPlan.current = null;
    if (plan.kind === 'bottom') box.scrollTop = box.scrollHeight;
    else box.scrollTop = plan.top + (box.scrollHeight - plan.height);
  });

  const loadOlder = useCallback(async () => {
    const box = scroller.current;
    const oldest = messages[0];
    if (!box || !oldest || loadingOlder || !hasMore) return;
    setLoadingOlder(true);
    try {
      const page = await chatApi.messages(conversationId, { before: oldest.id });
      if (current.current !== conversationId) return;
      scrollPlan.current = { kind: 'keep', height: box.scrollHeight, top: box.scrollTop };
      setMessages((list) => mergeMessages(list, page.messages));
      setHasMore(page.hasMore);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t load earlier messages', variant: 'error' });
    } finally {
      setLoadingOlder(false);
    }
  }, [messages, loadingOlder, hasMore, conversationId, notify]);

  const onScroll = () => {
    const box = scroller.current;
    if (!box) return;
    atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM;
    if (atBottom.current && newBelow) setNewBelow(0);
    if (box.scrollTop < 80) void loadOlder();
  };

  const toBottom = () => {
    const box = scroller.current;
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    setNewBelow(0);
  };

  // ---------- Sending ----------
  const deliver = useCallback(
    async (item: PendingMessage) => {
      try {
        const message = await send(conversationId, { content: item.content, clientId: item.clientId, ...(item.productId && { productId: item.productId }) });
        if (current.current !== conversationId) return;
        setPending((list) => list.filter((p) => p.clientId !== item.clientId));
        scrollPlan.current = { kind: 'bottom' };
        setMessages((list) => mergeMessages(list, [message]));
        const lastMessage = { preview: message.content.slice(0, 140), at: message.createdAt, mine: true, status: message.status, type: message.type };
        setConversation((c) => (c ? { ...c, lastMessage } : c));
        if (conversationRef.current) onChangeRef.current({ ...conversationRef.current, lastMessage });
      } catch (err) {
        const { message } = readApiError(err);
        setPending((list) => list.map((p) => (p.clientId === item.clientId ? { ...p, state: 'failed', error: message } : p)));
        // Closed meanwhile: show it as it is now.
        if (err instanceof ApiError && err.status === 409) {
          chatApi
            .get(conversationId)
            .then(({ conversation: c }) => current.current === conversationId && keepConversation(c))
            .catch(() => {});
        }
      }
    },
    [send, conversationId, keepConversation],
  );

  const submit = (content: string) => {
    const item: PendingMessage = {
      clientId: newClientId(),
      content,
      createdAt: new Date().toISOString(),
      state: 'sending',
      ...(productHint && conversation?.product?.id === productHint && { productId: productHint }),
    };
    if (item.productId) onProductHintUsed();
    scrollPlan.current = { kind: 'bottom' };
    setNewBelow(0);
    setPending((list) => [...list, item]);
    void deliver(item);
  };

  const retry = (item: PendingMessage) => {
    setPending((list) => list.map((p) => (p.clientId === item.clientId ? { ...p, state: 'sending', error: undefined } : p)));
    void deliver({ ...item, state: 'sending' });
  };

  const discard = (clientId: string) => setPending((list) => list.filter((p) => p.clientId !== clientId));

  // ---------- Closing ----------
  const close = async () => {
    setBusy(true);
    try {
      const { conversation: c } = await chatApi.close(conversationId);
      setConversation(c);
      onChangeRef.current(c);
      setConfirmClose(false);
      notify('Nobody can send messages in it now.', { title: 'Conversation closed', variant: 'success' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t close the conversation', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    if (!conversation) return;
    setBusy(true);
    try {
      const { conversation: c } = await chatApi.start({ sellerId: conversation.with.id });
      setConversation(c);
      onChangeRef.current(c);
      setAttempt((a) => a + 1);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t open the conversation', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // ---------- Showing ----------
  if (state === 'loading') {
    return (
      <section className="chat-window chat-window--state" aria-busy="true">
        <Loader2 size={26} className="spin" aria-hidden="true" />
        <p>Loading conversation…</p>
      </section>
    );
  }
  if (state === 'missing' || state === 'error' || !conversation) {
    return (
      <section className="chat-window chat-window--state" role="alert">
        {state === 'missing' ? <MessageSquareOff size={28} aria-hidden="true" /> : <AlertCircle size={28} aria-hidden="true" />}
        <strong>{state === 'missing' ? 'Conversation not found' : 'Couldn’t load this conversation'}</strong>
        <p>{state === 'missing' ? 'It doesn’t exist, or it isn’t one of yours.' : error}</p>
        {state === 'missing' ? (
          <Link to={home} className="btn btn--ghost btn--sm">
            Back to messages
          </Link>
        ) : (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAttempt((a) => a + 1)}>
            <RefreshCw size={15} aria-hidden="true" /> Try again
          </button>
        )}
      </section>
    );
  }

  const person = withPresence(conversation.with, presence);
  const isTyping = typing[conversation.id];
  const status = isTyping ? 'typing…' : presenceText(person);
  const closed = conversation.status === 'closed';
  const hint = productHint && conversation.product?.id === productHint ? conversation.product : null;

  let previous: string | null = null;
  const rows = messages.map((m) => {
    const showDay = !previous || !sameDay(previous, m.createdAt);
    previous = m.createdAt;
    const mine = m.senderId === chat.userId;
    return (
      <Fragment key={m.id}>
        {showDay && (
          <li className="chat-day">
            <span>{dayLabel(m.createdAt)}</span>
          </li>
        )}
        {m.type === 'system' ? (
          <li className="chat-system">
            <span>{m.content}</span>
          </li>
        ) : (
          <li className={`chat-msg ${mine ? 'chat-msg--mine' : 'chat-msg--theirs'}`}>
            <div className="chat-bubble">
              {m.product && <ChatProductCard product={m.product} compact />}
              <p className="chat-bubble__text">{m.content}</p>
              <span className="chat-bubble__meta">
                <time dateTime={m.createdAt}>{messageTime(m.createdAt)}</time>
                {mine && <MessageStatusIcon status={m.status} />}
              </span>
            </div>
          </li>
        )}
      </Fragment>
    );
  });

  return (
    <section className="chat-window" aria-label={`Conversation with ${person.name}`}>
      <header className="chat-head">
        <Link to={home} className="chat-head__back" aria-label="Back to conversations">
          <ArrowLeft size={20} />
        </Link>
        <ChatAvatar person={person} size={42} />
        <div className="chat-head__who">
          <strong>
            {person.storeSlug ? (
              <Link to={storeUrl(person.storeSlug)} className="chat-head__name">
                {person.name}
              </Link>
            ) : (
              person.name
            )}
          </strong>
          <span className={`chat-head__status${isTyping ? ' is-typing' : person.online ? ' is-online' : ''}`} aria-live="polite">
            {status || (role === 'seller' ? 'Customer' : 'Seller')}
          </span>
        </div>
        <div className="chat-head__actions">
          {person.storeSlug && (
            <Link to={storeUrl(person.storeSlug)} className="btn btn--ghost btn--sm chat-head__store">
              <Store size={15} aria-hidden="true" /> <span>Visit store</span>
            </Link>
          )}
          {!closed && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmClose(true)}>
              <Lock size={15} aria-hidden="true" /> <span>Close</span>
            </button>
          )}
        </div>
      </header>

      {(conversation.customer || conversation.product) && (
        <div className="chat-context">
          {conversation.customer && (
            <p className="chat-context__customer">
              Customer since {formatDate(conversation.customer.memberSince)} ·{' '}
              <strong>
                {conversation.customer.ordersWithShop} {conversation.customer.ordersWithShop === 1 ? 'order' : 'orders'}
              </strong>{' '}
              from your shop
            </p>
          )}
          {conversation.product && <ChatProductCard product={conversation.product} label="About" />}
        </div>
      )}

      <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
        {hasMore ? (
          <button type="button" className="chat-older" onClick={() => void loadOlder()} disabled={loadingOlder}>
            {loadingOlder ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null} Load earlier messages
          </button>
        ) : (
          messages.length > 0 && <p className="chat-start">This is the start of your conversation with {person.name}.</p>
        )}
        {!messages.length && !pending.length ? (
          <div className="chat-empty">
            <ChatAvatar person={person} size={64} />
            <strong>Say hello to {person.name}</strong>
            <p>
              {role === 'seller'
                ? 'The customer hasn’t written yet.'
                : 'Ask about availability, delivery, sizes or anything else. The shop usually answers here.'}
            </p>
            {role === 'customer' && !closed && (
              <div className="chat-quick">
                {QUICK_QUESTIONS.map((q) => (
                  <button key={q} type="button" onClick={() => submit(q)}>
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <ol className="chat-messages" aria-live="polite" aria-relevant="additions">
            {rows}
            {pending.map((p) => (
              <li key={p.clientId} className={`chat-msg chat-msg--mine${p.state === 'failed' ? ' is-failed' : ''}`}>
                <div className="chat-bubble">
                  <p className="chat-bubble__text">{p.content}</p>
                  <span className="chat-bubble__meta">
                    <time dateTime={p.createdAt}>{messageTime(p.createdAt)}</time>
                    <MessageStatusIcon status={p.state} />
                  </span>
                </div>
                {p.state === 'failed' && (
                  <div className="chat-failed">
                    <span>{p.error || 'Not sent.'}</span>
                    <button type="button" onClick={() => retry(p)}>
                      Try again
                    </button>
                    <button type="button" onClick={() => discard(p.clientId)} aria-label="Remove this message">
                      <X size={14} />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {isTyping && (
          <div className="chat-typing" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
      </div>

      {newBelow > 0 && (
        <button type="button" className="chat-new-below" onClick={toBottom}>
          <ArrowDown size={15} aria-hidden="true" /> {newBelow === 1 ? '1 new message' : `${newBelow} new messages`}
        </button>
      )}

      {closed ? (
        <div className="chat-closed">
          <Lock size={16} aria-hidden="true" />
          <span>This conversation is closed{conversation.closedAt ? ` since ${formatDate(conversation.closedAt)}` : ''}.</span>
          {role === 'customer' && (
            <button type="button" className="btn btn--primary btn--sm" onClick={() => void reopen()} disabled={busy}>
              Open it again
            </button>
          )}
        </div>
      ) : (
        <ChatComposer
          key={conversation.id}
          conversationId={conversation.id}
          onSend={submit}
          hint={hint}
          onDropHint={onProductHintUsed}
          placeholder={`Message ${person.name}…`}
        />
      )}

      <ConfirmDialog
        open={confirmClose}
        title="Close this conversation?"
        message={`Neither you nor ${person.name} can send messages in it afterwards. ${role === 'customer' ? 'You can open it again later.' : 'The customer can open it again.'}`}
        confirmLabel="Close conversation"
        busy={busy}
        onConfirm={() => void close()}
        onCancel={() => setConfirmClose(false)}
      />
    </section>
  );
}
