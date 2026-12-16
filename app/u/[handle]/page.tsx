import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAccess } from '@/lib/auth';
import { getProfilePage } from '@/lib/social';
import { toCard } from '@/lib/postview';
import { Avatar } from '@/components/Avatar';
import { FollowButton } from '@/components/FollowButton';
import { PostCard } from '@/components/PostCard';
import { ReferralCard } from '@/components/ReferralCard';
import { getReferralSummary } from '@/lib/referrals';

export const dynamic = 'force-dynamic';

export default async function ProfilePage({ params }: { params: Promise<{ handle: string }> }) {
  const v = await requireAccess();
  const { handle } = await params;
  const page = await getProfilePage(decodeURIComponent(handle), v.userId);
  if (!page) notFound();
  const { profile, record } = page;
  const settled = record.won + record.lost;
  // Only the owner sees their referral link and earnings.
  const referral = page.isMe ? await getReferralSummary(v.userId).catch(() => null) : null;
  return (
    <div className="stack">
      <div className="card stack tight">
        <div className="row">
          <Avatar url={profile.avatar_url} name={profile.display_name ?? profile.handle} size={72} />
          <div className="grow">
            <h2>{profile.display_name ?? profile.handle}</h2>
            <div className="muted">@{profile.handle}</div>
          </div>
        </div>
        {profile.bio && <p>{profile.bio}</p>}
        <div className="row between">
          <div className="small">
            <strong>
              {record.won}-{record.lost}
            </strong>{' '}
            <span className="muted">
              posted record{settled ? ` · ${Math.round((record.won / settled) * 100)}%` : ''}
              {record.pending ? ` · ${record.pending} pending` : ''} · {page.following} following
            </span>
          </div>
          {page.isMe ? (
            <Link href="/settings" className="btn small">
              Edit profile
            </Link>
          ) : (
            <FollowButton userId={profile.id} initial={page.isFollowing} followers={page.followers} />
          )}
        </div>
      </div>
      {referral && <ReferralCard r={referral} />}
      {page.posts.length === 0 ? (
        <div className="empty">No posted picks yet.</div>
      ) : (
        page.posts.map((p) => <PostCard key={p.id} p={toCard(p)} isAdmin={v.isAdmin} />)
      )}
    </div>
  );
}
