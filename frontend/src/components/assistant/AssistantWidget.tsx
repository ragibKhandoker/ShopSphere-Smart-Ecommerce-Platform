import type { AssistantChatMessage, AssistantConversationSummary, AssistantStatusResponse } from '@shopsphere/shared';
import { AlertCircle, ArrowLeft, Bot, History, Loader2, MessageSquarePlus, RotateCcw, SendHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { assistantApi } from '../../api/assistantApi.ts';
import { ApiError } from '../../api/client.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { formatDateTime } from '../../utils/orderStatus.ts';
import AssistantAttachments from './AssistantAttachments.tsx';
import RichText from './RichText.tsx';

// The shopping assistant's chat (docs/AI_TOOL_BASED_ANSWERS.md): a button in the corner of the shop that opens a
// chat panel (full screen on phones). Answers come from the backend, which looks things up with tools; this only
// shows them. Other parts of the app open it with: window.dispatchEvent(new CustomEvent('assistant:open',
// { detail: { message: 'What is your return policy?' } })).

interface Saved {
  conversationId: string;
  /** Guests: the token their conversation belongs to. */
  guestToken?: string;
}

const STORE_PREFIX = 'ss-assistant:';
const keyFor = (userId?: string) => `${STORE_PREFIX}${userId ?? 'guest'}`;
const readSaved = (key: string): Saved | null => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Saved | null;
    return value?.conversationId ? value : null;
  } catch {
    return null;
  }
};
const writeSaved = (key: string, value: Saved | null) => {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Private mode: the conversation lasts as long as the page.
  }
};

/** Pages with their own work area, where a floating button would be in the way. */
const HIDDEN_ON = [/^\/admin/, /^\/seller/, /^\/login/, /^\/register/, /^\/forgot-password/, /^\/verify-/, /^\/restore-account/, /^\/checkout/];

const PAGE_SIZE = 30;

const errorText = (err: unknown) => {
  if (err instanceof ApiError) {
    if (err.code === 'RATE_LIMITED') return err.message;
    if (err.code === 'ASSISTANT_UNAVAILABLE') return err.message;
    if (err.status === 0) return 'You seem to be offline. Check your connection and try again.';
    if (err.code === 'VALIDATION_ERROR') return Object.values(err.errors)[0] ?? err.message;
    return err.message;
  }
  return 'Something went wrong. Please try again.';
};

type View = 'chat' | 'history';

export default function AssistantWidget() {
  const { user, isAuthenticated } = useAuth() as { user: { id: string; name?: string } | null; isAuthenticated: boolean };
  const { pathname } = useLocation();
  const [status, setStatus] = useState<AssistantStatusResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('chat');
  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [failedText, setFailedText] = useState('');
  const [text, setText] = useState('');
  const [conversations, setConversations] = useState<AssistantConversationSummary[] | null>(null);
  const storeKey = keyFor(user?.id);
  const savedRef = useRef<Saved | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const loadedFor = useRef<string | null>(null);

  const hidden = HIDDEN_ON.some((re) => re.test(pathname));

  useEffect(() => {
    let alive = true;
    assistantApi
      .status()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    return () => {
      alive = false;
    };
  }, []);

  // Signing in keeps the guest's conversation: the next message moves it to the account.
  useEffect(() => {
    if (user?.id && !readSaved(storeKey)) {
      const guest = readSaved(keyFor());
      if (guest) {
        writeSaved(storeKey, guest);
        writeSaved(keyFor(), null);
      }
    }
    savedRef.current = readSaved(storeKey);
    loadedFor.current = null;
    setMessages([]);
    setConversations(null);
    setView('chat');
  }, [storeKey, user?.id]);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }));
  }, []);

  const loadConversation = useCallback(
    async (saved: Saved, before?: string) => {
      setLoadingHistory(true);
      setError('');
      try {
        const page = await assistantApi.conversation(saved.conversationId, { before, limit: PAGE_SIZE, guestToken: saved.guestToken });
        setMessages((current) => (before ? [...page.messages, ...current] : page.messages));
        setHasMore(page.hasMore);
        if (!before) scrollToEnd();
      } catch (err) {
        // Expired or deleted: start afresh.
        if (err instanceof ApiError && err.code === 'CONVERSATION_NOT_FOUND') {
          writeSaved(storeKey, null);
          savedRef.current = null;
          setMessages([]);
        } else setError(errorText(err));
      } finally {
        setLoadingHistory(false);
      }
    },
    [scrollToEnd, storeKey],
  );

  // The saved conversation, the first time the panel opens.
  useEffect(() => {
    if (!open || loadedFor.current === storeKey) return;
    loadedFor.current = storeKey;
    const saved = savedRef.current;
    if (saved) void loadConversation(saved);
  }, [open, storeKey, loadConversation]);

  useEffect(() => {
    if (open && view === 'chat') inputRef.current?.focus();
  }, [open, view]);

  const close = useCallback(() => {
    setOpen(false);
    launcherRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  const ask = useCallback(
    async (raw: string) => {
      const message = raw.trim();
      if (!message || sending) return;
      setSending(true);
      setError('');
      setFailedText('');
      setText('');
      const pending: AssistantChatMessage = {
        id: `pending-${Date.now()}`,
        role: 'user',
        content: message,
        language: 'en',
        attachments: [],
        toolsUsed: [],
        createdAt: new Date().toISOString(),
      };
      setMessages((current) => [...current, pending]);
      scrollToEnd();
      try {
        const saved = savedRef.current;
        const reply = await assistantApi.send({ message, conversationId: saved?.conversationId, guestToken: saved?.guestToken });
        // A guest keeps their token; an account doesn't need one.
        const next: Saved = { conversationId: reply.conversationId, ...(!isAuthenticated && { guestToken: reply.guestToken ?? saved?.guestToken }) };
        savedRef.current = next;
        writeSaved(storeKey, next);
        setMessages((current) => [...current.filter((m) => m.id !== pending.id), reply.userMessage, reply.message]);
        setConversations(null);
        scrollToEnd();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'CONVERSATION_NOT_FOUND') {
          writeSaved(storeKey, null);
          savedRef.current = null;
        }
        setMessages((current) => current.filter((m) => m.id !== pending.id));
        setFailedText(message);
        setText(message);
        setError(errorText(err));
      } finally {
        setSending(false);
        inputRef.current?.focus();
      }
    },
    [isAuthenticated, scrollToEnd, sending, storeKey],
  );

  // assistant:open from elsewhere in the app, optionally with a question to ask.
  useEffect(() => {
    const onOpen = (e: Event) => {
      setOpen(true);
      setView('chat');
      const message = (e as CustomEvent<{ message?: string }>).detail?.message;
      if (message) void ask(message);
    };
    window.addEventListener('assistant:open', onOpen);
    return () => window.removeEventListener('assistant:open', onOpen);
  }, [ask]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask(text);
    }
  };

  const startNew = () => {
    writeSaved(storeKey, null);
    savedRef.current = null;
    setMessages([]);
    setHasMore(false);
    setError('');
    setView('chat');
  };

  const showHistory = async () => {
    setView('history');
    setConversations(null);
    try {
      setConversations((await assistantApi.conversations({ limit: 30 })).conversations);
    } catch (err) {
      setError(errorText(err));
      setConversations([]);
    }
  };

  const openConversation = (id: string) => {
    const saved = { conversationId: id };
    savedRef.current = saved;
    writeSaved(storeKey, saved);
    setMessages([]);
    setView('chat');
    void loadConversation(saved);
  };

  const removeConversation = async (id: string) => {
    try {
      await assistantApi.remove(id);
      setConversations((list) => list?.filter((c) => c.id !== id) ?? null);
      if (savedRef.current?.conversationId === id) startNew();
    } catch (err) {
      setError(errorText(err));
    }
  };

  if (hidden || !status?.enabled) return null;

  const max = status.maxMessageLength;
  const nearLimit = text.length > max * 0.8;

  return (
    <>
      {!open && (
        <button ref={launcherRef} type="button" className="ai-launcher" onClick={() => setOpen(true)} aria-label="Open the shopping assistant">
          <Sparkles size={20} aria-hidden="true" />
          <span>Ask ShopSphere</span>
        </button>
      )}
      {open && (
        <section className="ai-panel" role="dialog" aria-modal="false" aria-labelledby="ai-panel-title">
          <header className="ai-panel__head">
            {view === 'history' ? (
              <button type="button" className="ai-icon-btn" onClick={() => setView('chat')} aria-label="Back to the chat">
                <ArrowLeft size={18} />
              </button>
            ) : (
              <span className="ai-panel__avatar" aria-hidden="true">
                <Bot size={18} />
              </span>
            )}
            <div className="ai-panel__title">
              <h2 id="ai-panel-title">{view === 'history' ? 'Your conversations' : 'ShopSphere Assistant'}</h2>
              <p>{view === 'history' ? `Kept for ${status.retentionDays} days` : 'Products, help & your orders'}</p>
            </div>
            {view === 'chat' && isAuthenticated && (
              <button type="button" className="ai-icon-btn" onClick={showHistory} aria-label="Earlier conversations" title="Earlier conversations">
                <History size={18} />
              </button>
            )}
            {view === 'chat' && messages.length > 0 && (
              <button type="button" className="ai-icon-btn" onClick={startNew} aria-label="New conversation" title="New conversation">
                <MessageSquarePlus size={18} />
              </button>
            )}
            <button type="button" className="ai-icon-btn" onClick={close} aria-label="Close the assistant">
              <X size={18} />
            </button>
          </header>

          {view === 'history' ? (
            <div className="ai-panel__body ai-history">
              {conversations === null ? (
                <div className="ai-center">
                  <Loader2 className="spin" size={22} aria-label="Loading" />
                </div>
              ) : conversations.length === 0 ? (
                <div className="ai-center ai-muted">No earlier conversations.</div>
              ) : (
                <ul>
                  {conversations.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="ai-history__item" onClick={() => openConversation(c.id)}>
                        <strong>{c.title}</strong>
                        <span>
                          {formatDateTime(c.lastMessageAt)} · {c.messageCount} messages
                        </span>
                      </button>
                      <button type="button" className="ai-icon-btn ai-icon-btn--danger" onClick={() => removeConversation(c.id)} aria-label={`Delete “${c.title}”`}>
                        <Trash2 size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <>
              <div className="ai-panel__body" ref={listRef} aria-live="polite" aria-busy={sending || loadingHistory}>
                {hasMore && (
                  <button
                    type="button"
                    className="ai-load-earlier"
                    disabled={loadingHistory}
                    onClick={() => savedRef.current && loadConversation(savedRef.current, messages[0]?.id)}
                  >
                    {loadingHistory ? 'Loading…' : 'Show earlier messages'}
                  </button>
                )}
                {messages.length === 0 && !loadingHistory && (
                  <div className="ai-welcome">
                    <span className="ai-welcome__icon" aria-hidden="true">
                      <Sparkles size={26} />
                    </span>
                    <h3>Hi{user?.name ? ` ${user.name.split(' ')[0]}` : ''}! How can I help?</h3>
                    <p>Ask me about products, prices, delivery, returns{isAuthenticated ? ' or your orders' : ''}, in English, বাংলা or Banglish.</p>
                    <div className="ai-suggestions">
                      {status.suggestions
                        .filter((s) => isAuthenticated || !/order|অর্ডার/i.test(s))
                        .map((s) => (
                          <button key={s} type="button" onClick={() => ask(s)}>
                            {s}
                          </button>
                        ))}
                    </div>
                    {!isAuthenticated && (
                      <p className="ai-welcome__signin">
                        <Link to="/login" state={{ from: pathname }}>
                          Sign in
                        </Link>{' '}
                        to ask about your orders.
                      </p>
                    )}
                  </div>
                )}
                {loadingHistory && messages.length === 0 && (
                  <div className="ai-center">
                    <Loader2 className="spin" size={22} aria-label="Loading the conversation" />
                  </div>
                )}
                {messages.map((m) => (
                  <article key={m.id} className={`ai-msg ai-msg--${m.role}`}>
                    {m.role === 'assistant' ? (
                      <>
                        <RichText text={m.content} className="ai-msg__bubble" />
                        <AssistantAttachments attachments={m.attachments} />
                      </>
                    ) : (
                      <p className="ai-msg__bubble">{m.content}</p>
                    )}
                  </article>
                ))}
                {sending && (
                  <div className="ai-msg ai-msg--assistant">
                    <div className="ai-msg__bubble ai-typing" role="status">
                      <span />
                      <span />
                      <span />
                      <span className="sr-only">Looking that up…</span>
                    </div>
                  </div>
                )}
                {error && (
                  <div className="ai-error" role="alert">
                    <AlertCircle size={16} aria-hidden="true" />
                    <span>{error}</span>
                    {failedText && (
                      <button type="button" onClick={() => ask(failedText)} disabled={sending}>
                        <RotateCcw size={14} aria-hidden="true" /> Try again
                      </button>
                    )}
                  </div>
                )}
              </div>

              <form className="ai-composer" onSubmit={submit}>
                <label htmlFor="ai-input" className="sr-only">
                  Your question
                </label>
                <textarea
                  id="ai-input"
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value.slice(0, max))}
                  onKeyDown={onKeyDown}
                  placeholder="Ask about a product, an order or a policy…"
                  rows={1}
                  maxLength={max}
                  disabled={sending}
                />
                <button type="submit" className="ai-send" disabled={sending || !text.trim()} aria-label="Send">
                  {sending ? <Loader2 className="spin" size={18} /> : <SendHorizontal size={18} />}
                </button>
              </form>
              <p className="ai-disclaimer">
                {nearLimit ? `${text.length}/${max} characters · ` : ''}AI answers can be wrong: check the product or order page before you decide. Chats may be reviewed for safety, so don’t share passwords or card numbers.
              </p>
            </>
          )}
        </section>
      )}
    </>
  );
}
