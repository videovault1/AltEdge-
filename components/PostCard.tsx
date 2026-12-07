'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import type { TicketView } from '@/lib/view';
import { Avatar } from './Avatar';
import { TicketCard } from './TicketCard';

export interface PostCardData {
  id: string;
  caption: string | null;
  createdAt: string;
  author: { id: string; handle: string; displayName: string; avatarUrl: string | null };
  ticket: TicketView;
  likes: number;
  comments: number;
  likedByMe: boolean;
  mine: boolean;
  locked: boolean;
}

interface CommentItem {
  id: string;
  body: string;
  created_at: string;
  mine: boolean;
  author: { handle: string; display_name: string | null; avatar_url: string | null };
}

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function PostCard({ p, isAdmin = false }: { p: PostCardData; isAdmin?: boolean }) {
  const [liked, setLiked] = useState(p.likedByMe);
  const [likes, setLikes] = useState(p.likes);
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<CommentItem[] | null>(null);
  const [count, setCount] = useState(p.comments);
  const [text, setText] = useState('');
  const [gone, setGone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function like() {
    setLiked(!liked);
    setLikes(likes + (liked ? -1 : 1));
    const res = await fetch('/api/social/like', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ postId: p.id }) });
    if (res.ok) {
      const d = await res.json();
      setLiked(d.liked);
      setLikes(d.count);
    }
  }

  async function toggleComments() {
    setOpen(!open);
    if (!comments) {
      const res = await fetch(`/api/social/comments?post=${p.id}`);
      if (res.ok) setComments((await res.json()).comments);
    }
  }

  async function addComment(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    const res = await fetch('/api/social/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ postId: p.id, body: text }) });
    const d = await res.json();
    if (res.ok) {
      setComments(d.comments);
      setCount(d.comments.length);
      setText('');
    } else setErr(d.error);
  }

  async function removeComment(id: string) {
    const res = await fetch(`/api/social/comments?id=${id}`, { method: 'DELETE' });
    if (res.ok) {
      const d = await res.json();
      setComments(d.comments);
      setCount(d.comments.length);
    }
  }

  async function removePost() {
    if (!window.confirm('Delete this post?')) return;
    const res = await fetch(`/api/social/posts?id=${p.id}`, { method: 'DELETE' });
    if (res.ok) setGone(true);
    else setErr((await res.json()).error);
  }

  if (gone) return null;
  const canDelete = isAdmin || (p.mine && !p.locked);

  return (
    <article className="post">
      <header className="post-head">
        <Link href={`/u/${p.author.handle}`} className="row">
          <Avatar url={p.author.avatarUrl} name={p.author.displayName} />
          <div>
            <div className="post-name">{p.author.displayName}</div>
            <div className="muted small">
              @{p.author.handle} · {ago(p.createdAt)}
            </div>
          </div>
        </Link>
        {canDelete && (
          <button type="button" className="link small" onClick={removePost}>
            Delete
          </button>
        )}
      </header>
      {p.caption && <p className="post-caption">{p.caption}</p>}
      <TicketCard t={p.ticket} title="Posted before tip-off" />
      <div className="post-actions">
        <button type="button" className={`act ${liked ? 'on' : ''}`} onClick={like}>
          {liked ? '♥' : '♡'} {likes}
        </button>
        <button type="button" className="act" onClick={toggleComments}>
          Comments {count}
        </button>
      </div>
      {err && <p className="notice">{err}</p>}
      {open && (
        <div className="comments">
          {comments?.map((c) => (
            <div key={c.id} className="comment">
              <Link href={`/u/${c.author.handle}`}>
                <Avatar url={c.author.avatar_url} name={c.author.display_name ?? c.author.handle} size={26} />
              </Link>
              <div className="grow">
                <span className="post-name small">@{c.author.handle}</span> <span className="muted small">{ago(c.created_at)}</span>
                <div>{c.body}</div>
              </div>
              {(c.mine || p.mine || isAdmin) && (
                <button type="button" className="link small" onClick={() => removeComment(c.id)}>
                  ×
                </button>
              )}
            </div>
          ))}
          <form onSubmit={addComment} className="row">
            <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Add a comment" />
            <button className="btn small">Post</button>
          </form>
        </div>
      )}
    </article>
  );
}
