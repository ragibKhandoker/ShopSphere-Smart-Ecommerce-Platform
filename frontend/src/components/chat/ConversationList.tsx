import { AlertCircle, Loader2, MessageSquare, RefreshCw, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useChat } from '../../context/ChatContext.tsx';
import type { Conversation, ConversationFilter } from '../../types/chat.ts';
import { listTime, withPresence } from '../../utils/chat.ts';
import ChatAvatar from './ChatAvatar.tsx';
import MessageStatusIcon from './MessageStatusIcon.tsx';

interface ConversationListProps {
  conversations: Conversation[];
  activeId?: string;
  loading: boolean;
  error: string;
  onRetry: () => void;
  search: string;
  onSearch: (text: string) => void;
  filter: ConversationFilter;
  onFilter: (filter: ConversationFilter) => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

/** The left side of the messages page: every conversation, newest first, with search and an unread filter. */
export default function ConversationList({
  conversations,
  activeId,
  loading,
  error,
  onRetry,
  search,
  onSearch,
  filter,
  onFilter,
  hasMore,
  loadingMore,
  onLoadMore,
}: ConversationListProps) {
  const { role, home, presence, typing, unread } = useChat();
  const searchLabel = role === 'seller' ? 'Search by customer name' : 'Search by shop name';

  return (
    <aside className="chat-list" aria-label="Conversations">
      <div className="chat-list__tools">
        <label className="chat-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">{searchLabel}</span>
          <input type="search" value={search} placeholder={searchLabel} maxLength={80} onChange={(e) => onSearch(e.target.value)} />
          {search && (
            <button type="button" className="chat-search__clear" onClick={() => onSearch('')} aria-label="Clear search">
              <X size={15} />
            </button>
          )}
        </label>
        <div className="chat-tabs" role="tablist" aria-label="Show">
          {(['all', 'unread'] as const).map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'is-active' : ''} onClick={() => onFilter(f)}>
              {f === 'all' ? 'All' : 'Unread'}
              {f === 'unread' && unread.conversations > 0 && <span className="chat-tabs__count">{unread.conversations}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="chat-list__items">
        {loading && !conversations.length ? (
          <ul className="chat-list__skeleton" aria-label="Loading conversations">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i}>
                <span className="skeleton chat-sk-circle" />
                <span className="chat-sk-lines">
                  <span className="skeleton skeleton--line" />
                  <span className="skeleton skeleton--line chat-sk-short" />
                </span>
              </li>
            ))}
          </ul>
        ) : error && !conversations.length ? (
          <div className="chat-list__state" role="alert">
            <AlertCircle size={22} aria-hidden="true" />
            <p>{error}</p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
              <RefreshCw size={15} aria-hidden="true" /> Try again
            </button>
          </div>
        ) : !conversations.length ? (
          <div className="chat-list__state">
            <MessageSquare size={24} aria-hidden="true" />
            <strong>{search ? 'No conversations found' : filter === 'unread' ? 'You’re all caught up' : 'No messages yet'}</strong>
            <p>
              {search
                ? `Nothing matches “${search}”.`
                : filter === 'unread'
                  ? 'Every message has been read.'
                  : role === 'seller'
                    ? 'When customers ask about your products, their messages appear here.'
                    : 'Have a question about a product? Use “Chat with seller” on any product or store page.'}
            </p>
            {!search && filter === 'all' && role === 'customer' && (
              <Link to="/shop" className="btn btn--primary btn--sm">
                Browse products
              </Link>
            )}
          </div>
        ) : (
          <ul className="chat-list__list">
            {conversations.map((c) => {
              const person = withPresence(c.with, presence);
              const isTyping = typing[c.id];
              const last = c.lastMessage;
              return (
                <li key={c.id}>
                  <Link
                    to={`${home}/${c.id}`}
                    className={`chat-item${c.id === activeId ? ' is-active' : ''}${c.unread ? ' is-unread' : ''}`}
                    aria-current={c.id === activeId ? 'page' : undefined}
                  >
                    <ChatAvatar person={person} />
                    <span className="chat-item__body">
                      <span className="chat-item__top">
                        <strong className="chat-item__name">{person.name}</strong>
                        {last && <time dateTime={last.at}>{listTime(last.at)}</time>}
                      </span>
                      <span className="chat-item__bottom">
                        {isTyping ? (
                          <span className="chat-item__typing">typing…</span>
                        ) : (
                          <span className="chat-item__preview">
                            {last?.mine && last.type !== 'system' && <MessageStatusIcon status={last.status} size={14} />}
                            {last ? (
                              <>
                                {last.mine && last.type !== 'system' && <span className="chat-item__you">You: </span>}
                                {last.preview}
                              </>
                            ) : (
                              <em>{c.product ? `About ${c.product.title}` : 'No messages yet'}</em>
                            )}
                          </span>
                        )}
                        {c.unread > 0 ? (
                          <span className="chat-item__unread" aria-label={`${c.unread} unread`}>
                            {c.unread > 99 ? '99+' : c.unread}
                          </span>
                        ) : (
                          c.status === 'closed' && <span className="chat-item__closed">Closed</span>
                        )}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {hasMore && conversations.length > 0 && (
          <button type="button" className="chat-list__more" onClick={onLoadMore} disabled={loadingMore}>
            {loadingMore ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null} Show more conversations
          </button>
        )}
      </div>
    </aside>
  );
}
