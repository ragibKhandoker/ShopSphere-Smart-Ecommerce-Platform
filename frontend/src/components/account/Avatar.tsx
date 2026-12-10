import { useState } from 'react';
import type { User } from '../../types/account.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { initials } from '../../utils/format.js';

// Profile photo, or the user's initials when there is none (or the link fails to load).
export default function Avatar({ user, size = 64 }: { user: Pick<User, 'name' | 'avatar'>; size?: number }) {
  // Remembers which link failed, so a new link gets a fresh try.
  const [brokenSrc, setBrokenSrc] = useState('');
  const show = Boolean(user.avatar) && user.avatar !== brokenSrc;
  return (
    <span className="profile-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden="true">
      {show ? (
        <img src={assetUrl(user.avatar)} alt="" referrerPolicy="no-referrer" onError={() => setBrokenSrc(user.avatar)} />
      ) : (
        initials(user.name)
      )}
    </span>
  );
}
