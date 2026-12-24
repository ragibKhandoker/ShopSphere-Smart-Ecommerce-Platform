import type { ChatAccessLevel } from '@shopsphere/shared';
import { useEffect, useState } from 'react';
import { flaggedChatApi } from '../api/flaggedChatApi.ts';
import { useAuth } from '../context/AuthContext.jsx';

// Whether the signed-in admin has access to flagged chats, for the menu and the pages. Only what is shown depends on
// it: the server decides about every request itself.

let asked: { user: string; level: Promise<ChatAccessLevel | null> } | null = null;

/** undefined: not known yet. null: no access. */
export default function useChatFlagAccess(): ChatAccessLevel | null | undefined {
  const { user } = useAuth() as { user: { id: string; role: string } | null };
  const admin = user?.role === 'admin' ? user.id : null;
  const [answer, setAnswer] = useState<{ user: string; level: ChatAccessLevel | null } | null>(null);

  useEffect(() => {
    if (!admin) return;
    let alive = true;
    if (asked?.user !== admin) asked = { user: admin, level: flaggedChatApi.access().then((r) => r.level) };
    asked.level
      .then((level) => alive && setAnswer({ user: admin, level }))
      .catch(() => {
        asked = null; // ask again next time
        if (alive) setAnswer({ user: admin, level: null });
      });
    return () => {
      alive = false;
    };
  }, [admin]);

  if (!admin) return null;
  return answer?.user === admin ? answer.level : undefined;
}

/** After a super admin changed somebody's access: it may have been their own. */
export const forgetChatFlagAccess = () => {
  asked = null;
};
