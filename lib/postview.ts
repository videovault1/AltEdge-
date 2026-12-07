// Converts server post rows into the client PostCard shape.
import type { PostView } from './social';
import type { PostCardData } from '@/components/PostCard';
import { ticketFromRow } from './view';

export function toCard(p: PostView): PostCardData {
  return {
    id: p.id,
    caption: p.caption,
    createdAt: p.created_at,
    author: { id: p.author.id, handle: p.author.handle, displayName: p.author.display_name ?? p.author.handle, avatarUrl: p.author.avatar_url },
    ticket: { ...ticketFromRow(p.ticket), tracked: false, canPost: false },
    likes: p.likes,
    comments: p.comments,
    likedByMe: p.likedByMe,
    mine: p.mine,
    locked: p.locked,
  };
}
