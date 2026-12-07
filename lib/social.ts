// Community: profiles, posts of members' own app-built picks, likes, comments, follows.
// All reads go through the service role on the server; emails are never selected here.
import { supabaseAdmin } from './supabase/server';
import { tally, type RecordLine, type TicketRow } from './db';

export interface PublicProfile {
  id: string;
  handle: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  created_at: string;
}

export interface PostView {
  id: string;
  caption: string | null;
  created_at: string;
  author: PublicProfile;
  ticket: TicketRow;
  likes: number;
  comments: number;
  likedByMe: boolean;
  mine: boolean;
  locked: boolean; // a game has started: can no longer be deleted by its author
}

export interface CommentView {
  id: string;
  body: string;
  created_at: string;
  author: PublicProfile;
  mine: boolean;
}

const PROFILE_COLS = 'id, handle, display_name, avatar_url, bio, created_at';
type PostRow = { id: string; user_id: string; ticket_id: string; caption: string | null; created_at: string };

export const HANDLE_RE = /^[a-z0-9_]{3,20}$/;

async function hydrate(rows: PostRow[], viewerId: string): Promise<PostView[]> {
  if (!rows.length) return [];
  const sb = supabaseAdmin();
  const postIds = rows.map((r) => r.id);
  const [profiles, tickets, likes, comments] = await Promise.all([
    sb.from('profiles').select(PROFILE_COLS).in('id', [...new Set(rows.map((r) => r.user_id))]),
    sb.from('tickets').select('*, legs(*)').in('id', rows.map((r) => r.ticket_id)),
    sb.from('likes').select('post_id, user_id').in('post_id', postIds),
    sb.from('comments').select('post_id').in('post_id', postIds),
  ]);
  const byProfile = new Map(((profiles.data ?? []) as PublicProfile[]).map((p) => [p.id, p]));
  const byTicket = new Map(((tickets.data ?? []) as TicketRow[]).map((t) => [t.id, t]));
  const likeRows = (likes.data ?? []) as { post_id: string; user_id: string }[];
  const commentRows = (comments.data ?? []) as { post_id: string }[];
  const now = Date.now();
  return rows
    .filter((r) => byProfile.has(r.user_id) && byTicket.has(r.ticket_id))
    .map((r) => {
      const ticket = byTicket.get(r.ticket_id)!;
      ticket.legs?.sort((a, b) => a.position - b.position);
      return {
        id: r.id,
        caption: r.caption,
        created_at: r.created_at,
        author: byProfile.get(r.user_id)!,
        ticket,
        likes: likeRows.filter((l) => l.post_id === r.id).length,
        comments: commentRows.filter((c) => c.post_id === r.id).length,
        likedByMe: likeRows.some((l) => l.post_id === r.id && l.user_id === viewerId),
        mine: r.user_id === viewerId,
        locked: (ticket.legs ?? []).some((l) => new Date(l.commence_time).getTime() <= now),
      };
    });
}

export async function getFeed(viewerId: string, mode: 'all' | 'following', limit = 30): Promise<PostView[]> {
  const sb = supabaseAdmin();
  let q = sb.from('posts').select('id, user_id, ticket_id, caption, created_at').order('created_at', { ascending: false }).limit(limit);
  if (mode === 'following') {
    const { data } = await sb.from('follows').select('followee_id').eq('follower_id', viewerId);
    const ids = ((data ?? []) as { followee_id: string }[]).map((f) => f.followee_id);
    if (!ids.length) return [];
    q = q.in('user_id', ids);
  }
  const { data } = await q;
  return hydrate((data ?? []) as PostRow[], viewerId);
}

export interface ProfilePage {
  profile: PublicProfile;
  followers: number;
  following: number;
  isFollowing: boolean;
  isMe: boolean;
  record: RecordLine;
  posts: PostView[];
}

export async function getProfilePage(handle: string, viewerId: string): Promise<ProfilePage | null> {
  const sb = supabaseAdmin();
  const { data: profile } = await sb.from('profiles').select(PROFILE_COLS).eq('handle', handle.toLowerCase()).maybeSingle<PublicProfile>();
  if (!profile) return null;
  const [followers, following, mine, posts] = await Promise.all([
    sb.from('follows').select('follower_id').eq('followee_id', profile.id),
    sb.from('follows').select('followee_id').eq('follower_id', profile.id),
    sb.from('follows').select('followee_id').eq('follower_id', viewerId).eq('followee_id', profile.id),
    sb.from('posts').select('id, user_id, ticket_id, caption, created_at').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(50),
  ]);
  const views = await hydrate((posts.data ?? []) as PostRow[], viewerId);
  return {
    profile,
    followers: (followers.data ?? []).length,
    following: (following.data ?? []).length,
    isFollowing: (mine.data ?? []).length > 0,
    isMe: profile.id === viewerId,
    // The public record is built only from picks they posted before the games started.
    record: tally('posted', views.map((v) => v.ticket)),
    posts: views,
  };
}

export async function getComments(postId: string, viewerId: string): Promise<CommentView[]> {
  const sb = supabaseAdmin();
  const { data } = await sb.from('comments').select('id, user_id, body, created_at').eq('post_id', postId).order('created_at').limit(200);
  const rows = (data ?? []) as { id: string; user_id: string; body: string; created_at: string }[];
  if (!rows.length) return [];
  const { data: profiles } = await sb.from('profiles').select(PROFILE_COLS).in('id', [...new Set(rows.map((r) => r.user_id))]);
  const byId = new Map(((profiles ?? []) as PublicProfile[]).map((p) => [p.id, p]));
  return rows
    .filter((r) => byId.has(r.user_id))
    .map((r) => ({ id: r.id, body: r.body, created_at: r.created_at, author: byId.get(r.user_id)!, mine: r.user_id === viewerId }));
}
