import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { getFeed } from '@/lib/social';
import { toCard } from '@/lib/postview';
import { PostCard } from '@/components/PostCard';

export const dynamic = 'force-dynamic';

export default async function FeedPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const v = await requireAccess();
  const tab = (await searchParams).tab === 'following' ? 'following' : 'all';
  const posts = await getFeed(v.userId, tab);
  return (
    <div className="stack">
      <div className="seg">
        <Link href="/feed" className={tab === 'all' ? 'on' : ''}>
          Everyone
        </Link>
        <Link href="/feed?tab=following" className={tab === 'following' ? 'on' : ''}>
          Following
        </Link>
      </div>
      <p className="muted small">
        Members post picks they built in the app, before tip-off. Results are marked automatically: green hit, red missed.
      </p>
      {posts.length === 0 ? (
        <div className="empty">
          {tab === 'following' ? 'Follow members to see their picks here.' : 'No posts yet. Build a ticket and tap Post to feed.'}
        </div>
      ) : (
        posts.map((p) => <PostCard key={p.id} p={toCard(p)} isAdmin={v.isAdmin} />)
      )}
    </div>
  );
}
