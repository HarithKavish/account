import { resolvePicture } from '@/lib/account/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `PersonMark`, drawn on a disc of its own because it stands alone here. */
const PLACEHOLDER = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
<rect width="24" height="24" fill="#e4e7ec"/>
<g fill="#667085" transform="translate(12 12) scale(.72) translate(-12 -12.35)">
<path d="M12 12.4a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Z"/>
<path d="M12 14.1c-4.05 0-7.3 2.2-7.3 4.9v.9a.9.9 0 0 0 .9.9h12.8a.9.9 0 0 0 .9-.9v-.9c0-2.7-3.25-4.9-7.3-4.9Z"/>
</g></svg>`;

/** Long enough to spare a page's worth of lookups, short enough to feel current. */
const CACHE = 'public, max-age=300';

/**
 * The picture an account shows, at an address that never changes.
 *
 * Public, as the picture is: an `<img>` on another site sends no session. An
 * account that has chosen none and one that does not exist get the same answer.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ account: string }> }) {
  const { account } = await params;
  const picture = UUID.test(account) ? await resolvePicture(account) : null;

  if (picture?.startsWith('https://')) {
    return new Response(null, { status: 302, headers: { location: picture, 'cache-control': CACHE } });
  }

  return new Response(PLACEHOLDER, {
    headers: { 'content-type': 'image/svg+xml', 'cache-control': CACHE },
  });
}
