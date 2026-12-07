'use client';
import { useState, type FormEvent } from 'react';
import { Avatar } from './Avatar';

export function ProfileForm({ initial }: { initial: { handle: string; displayName: string; bio: string; avatarUrl: string | null } }) {
  const [handle, setHandle] = useState(initial.handle);
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [bio, setBio] = useState(initial.bio);
  const [avatar, setAvatar] = useState(initial.avatarUrl);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch('/api/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle, displayName, bio }) });
    const d = await res.json();
    setMsg(res.ok ? 'Saved' : d.error);
    setBusy(false);
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/profile/avatar', { method: 'POST', body: fd });
    const d = await res.json();
    if (res.ok) setAvatar(d.url);
    setMsg(res.ok ? 'Photo updated' : d.error);
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="card stack tight">
      <div className="row">
        <Avatar url={avatar} name={displayName || handle} size={64} />
        <label className="btn small">
          Change photo
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(e) => upload(e.target.files?.[0])} />
        </label>
      </div>
      <label className="lbl">Username</label>
      <input value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase())} maxLength={20} />
      <label className="lbl">Display name</label>
      <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={40} />
      <label className="lbl">Bio</label>
      <input value={bio} onChange={(e) => setBio(e.target.value)} maxLength={280} placeholder="Optional" />
      <button className="btn primary" disabled={busy}>
        Save profile
      </button>
      {msg && <p className="muted small">{msg}</p>}
    </form>
  );
}
