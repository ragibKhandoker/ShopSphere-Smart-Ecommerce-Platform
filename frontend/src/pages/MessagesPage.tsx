import { MessageSquare, Wifi, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { chatApi } from '../api/chatApi.ts';
import AccountPanel, { EmptyState } from '../components/account/AccountPanel.tsx';
import ChatWindow from '../components/chat/ChatWindow.tsx';
import ConversationList from '../components/chat/ConversationList.tsx';
import { useChat } from '../context/ChatContext.tsx';
import type { Conversation, ConversationFilter } from '../types/chat.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { byLatest } from '../utils/chat.ts';

const PER_PAGE = 20;
const SEARCH_PAUSE_MS = 300;

// /account/messages and /seller/messages (/:conversationId): the conversations of a customer or of a shop on the
// left, the open one on the right. On a phone one at a time: the list, or the conversation with a way back.
export default function MessagesPage() {
  const { conversationId } = useParams();
  const [params, setParams] = useSearchParams();
  const { enabled, role, connected, on, unread } = useChat();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ConversationFilter>('all');
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(0);

  // Typing pauses before the list is asked again.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(
    async (next: number) => {
      const ticket = ++asked.current;
      if (next === 1) setLoading(true);
      else setLoadingMore(true);
      try {
        const res = await chatApi.list({ search: query || undefined, filter, page: next, limit: PER_PAGE });
        if (ticket !== asked.current) return;
        setConversations((list) => (next === 1 ? res.conversations : [...list, ...res.conversations.filter((c) => !list.some((o) => o.id === c.id))]));
        setPage(res.page);
        setPages(res.pages);
        setError('');
      } catch (err) {
        if (ticket === asked.current) setError(readApiError(err).message);
      } finally {
        if (ticket === asked.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [query, filter],
  );

  useEffect(() => {
    if (enabled) void load(1);
  }, [enabled, load, attempt]);

  // Back after a lost connection: the list may have changed meanwhile.
  const wasConnected = useRef(connected);
  useEffect(() => {
    if (connected && !wasConnected.current && enabled) void load(1);
    wasConnected.current = connected;
  }, [connected, enabled, load]);

  /** A conversation changed: in its place, newest first. A new one only shows when the list isn't searched. */
  const upsert = useCallback(
    (c: Conversation) => {
      setConversations((list) => {
        const known = list.some((o) => o.id === c.id);
        if (!known && query) return list;
        const next = known ? list.map((o) => (o.id === c.id ? { ...o, ...c } : o)) : [c, ...list];
        return [...next].sort(byLatest);
      });
    },
    [query],
  );

  useEffect(() => {
    const offs = [
      on('message:new', ({ conversation }) => upsert(conversation)),
      on('message:sent', ({ conversation }) => upsert(conversation)),
      on('conversation:updated', ({ conversation }) => upsert(conversation)),
    ];
    return () => offs.forEach((off) => off());
  }, [on, upsert]);

  const productHint = params.get('product');
  const dropHint = useCallback(() => {
    setParams(
      (old) => {
        const p = new URLSearchParams(old);
        p.delete('product');
        return p;
      },
      { replace: true },
    );
  }, [setParams]);

  if (!enabled) {
    return (
      <AccountPanel title="Messages">
        <EmptyState icon={<MessageSquare size={26} />} title="Messages are for customers and shops">
          Customers chat with the shops they buy from here.
        </EmptyState>
      </AccountPanel>
    );
  }

  const description =
    role === 'seller'
      ? 'Answer your customers’ questions about products and orders.'
      : 'Your conversations with shops. Ask about a product before you buy, or about an order.';

  return (
    <AccountPanel
      title="Messages"
      description={description}
      className="chat-panel"
      action={
        <span className={`chat-live${connected ? ' is-on' : ''}`} title={connected ? 'New messages arrive instantly' : 'Reconnecting…'}>
          {connected ? <Wifi size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
          {connected ? 'Live' : 'Reconnecting…'}
          {unread.messages > 0 && <span className="chat-live__count">{unread.messages} unread</span>}
        </span>
      }
    >
      <div className={`chat-page${conversationId ? ' has-open' : ''}`}>
        <ConversationList
          conversations={conversations}
          activeId={conversationId}
          loading={loading}
          error={error}
          onRetry={() => setAttempt((a) => a + 1)}
          search={search}
          onSearch={setSearch}
          filter={filter}
          onFilter={setFilter}
          hasMore={page < pages}
          loadingMore={loadingMore}
          onLoadMore={() => void load(page + 1)}
        />
        {conversationId ? (
          <ChatWindow key={conversationId} conversationId={conversationId} productHint={productHint} onProductHintUsed={dropHint} onChange={upsert} />
        ) : (
          <section className="chat-window chat-window--state chat-window--idle">
            <MessageSquare size={30} aria-hidden="true" />
            <strong>Select a conversation</strong>
            <p>
              {role === 'seller'
                ? 'Pick a customer on the left to read and answer their messages.'
                : 'Pick a shop on the left, or start a chat from any product or store page.'}
            </p>
          </section>
        )}
      </div>
    </AccountPanel>
  );
}
