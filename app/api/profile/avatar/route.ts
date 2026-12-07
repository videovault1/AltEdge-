import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

/** Profile picture upload (max 2 MB) to the public "avatars" bucket. */
export async function POST(req: Request) {
  const v = await getViewer();
  if (!v || !v.termsOk || v.access === 'banned') return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose an image.' }, { status: 400 });
  const ext = TYPES[file.type];
  if (!ext) return NextResponse.json({ error: 'Use a JPG, PNG, WebP or GIF.' }, { status: 400 });
  if (file.size > 2 * 1024 * 1024) return NextResponse.json({ error: 'Max 2 MB.' }, { status: 400 });
  const sb = supabaseAdmin();
  const path = `${v.userId}/${Date.now()}.${ext}`;
  const { error } = await sb.storage.from('avatars').upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: true });
  if (error) return NextResponse.json({ error: 'Upload failed.' }, { status: 500 });
  const url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
  await sb.from('profiles').update({ avatar_url: url }).eq('id', v.userId);
  return NextResponse.json({ url });
}
