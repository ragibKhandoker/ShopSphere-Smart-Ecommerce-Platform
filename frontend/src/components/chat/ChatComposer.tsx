import { SendHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useChat } from '../../context/ChatContext.tsx';
import type { ChatProduct } from '../../types/chat.ts';
import { MAX_MESSAGE_LENGTH } from '../../utils/chat.ts';

interface ChatComposerProps {
  conversationId: string;
  onSend: (content: string) => void;
  /** The product the next message is about. */
  hint: ChatProduct | null;
  onDropHint: () => void;
  placeholder: string;
}

/** Tell the other side at most this often that typing goes on. */
const TYPING_EVERY_MS = 2_000;
/** No key for this long: stopped typing. */
const TYPING_IDLE_MS = 3_000;
const MAX_HEIGHT = 140;

/** The box to write in. Enter sends, Shift+Enter starts a new line. */
export default function ChatComposer({ conversationId, onSend, hint, onDropHint, placeholder }: ChatComposerProps) {
  const { typingStart, typingStop } = useChat();
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const lastTyping = useRef(0);
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined);

  const stop = () => {
    clearTimeout(idle.current);
    if (lastTyping.current) typingStop(conversationId);
    lastTyping.current = 0;
  };

  // Leaving the conversation stops "typing…" over there.
  useEffect(
    () => () => {
      clearTimeout(idle.current);
      if (lastTyping.current) typingStop(conversationId);
    },
    [conversationId, typingStop],
  );

  // Ready to type on a computer; on a phone the keyboard would cover the conversation.
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) box.current?.focus({ preventScroll: true });
  }, [conversationId]);

  // Grows with the text, up to a few lines.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  const change = (value: string) => {
    setText(value);
    if (!value.trim()) return stop();
    if (Date.now() - lastTyping.current > TYPING_EVERY_MS) {
      lastTyping.current = Date.now();
      typingStart(conversationId);
    }
    clearTimeout(idle.current);
    idle.current = setTimeout(stop, TYPING_IDLE_MS);
  };

  const content = text.trim();
  const tooLong = text.length > MAX_MESSAGE_LENGTH;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!content || tooLong) return;
    onSend(content);
    setText('');
    stop();
    box.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <form className="chat-composer" onSubmit={submit}>
      {hint && (
        <div className="chat-composer__hint">
          <span>
            Asking about <strong>{hint.title}</strong>
          </span>
          <button type="button" onClick={onDropHint} aria-label="Don’t attach this product">
            <X size={14} />
          </button>
        </div>
      )}
      <div className="chat-composer__row">
        <label className="sr-only" htmlFor={`chat-input-${conversationId}`}>
          Message
        </label>
        <textarea
          id={`chat-input-${conversationId}`}
          ref={box}
          rows={1}
          value={text}
          placeholder={placeholder}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={stop}
          aria-describedby={`chat-help-${conversationId}`}
          aria-invalid={tooLong || undefined}
        />
        <button type="submit" className="chat-composer__send" disabled={!content || tooLong} aria-label="Send message">
          <SendHorizontal size={19} />
        </button>
      </div>
      <p className="chat-composer__help" id={`chat-help-${conversationId}`}>
        <span>
          <kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line
        </span>
        {text.length > MAX_MESSAGE_LENGTH - 200 && (
          <span className={tooLong ? 'is-over' : ''}>
            {text.length}/{MAX_MESSAGE_LENGTH}
          </span>
        )}
      </p>
    </form>
  );
}
