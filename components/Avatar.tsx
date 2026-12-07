/* eslint-disable @next/next/no-img-element */
export function Avatar({ url, name, size = 36 }: { url: string | null | undefined; name: string; size?: number }) {
  const initials = name
    .split(/[\s_]+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return url ? (
    <img src={url} alt="" width={size} height={size} className="avatar" style={{ width: size, height: size }} />
  ) : (
    <span className="avatar ph" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>
      {initials || '?'}
    </span>
  );
}
