'use client';
import { useState } from 'react';

export function FollowButton({ userId, initial, followers }: { userId: string; initial: boolean; followers: number }) {
  const [following, setFollowing] = useState(initial);
  const [count, setCount] = useState(followers);
  async function toggle() {
    const res = await fetch('/api/social/follow', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId }) });
    if (res.ok) {
      const d = await res.json();
      setFollowing(d.following);
      setCount(d.followers);
    }
  }
  return (
    <div className="row">
      <span className="muted small">{count} followers</span>
      <button type="button" className={`btn small ${following ? '' : 'primary'}`} onClick={toggle}>
        {following ? 'Following' : 'Follow'}
      </button>
    </div>
  );
}
