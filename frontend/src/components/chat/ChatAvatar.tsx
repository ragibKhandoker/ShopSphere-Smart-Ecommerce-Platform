import Avatar from '../account/Avatar.tsx';
import type { ChatPerson } from '../../types/chat.ts';

/** The photo (or initials) of the other person, with a green dot while they are online. */
export default function ChatAvatar({ person, size = 44 }: { person: Pick<ChatPerson, 'name' | 'avatar' | 'online'>; size?: number }) {
  return (
    <span className="chat-avatar" style={{ width: size, height: size }}>
      <Avatar user={{ name: person.name, avatar: person.avatar }} size={size} />
      {person.online && <span className="chat-avatar__dot" aria-hidden="true" />}
    </span>
  );
}
