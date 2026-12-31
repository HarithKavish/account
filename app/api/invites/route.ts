import { listRequests } from '@/lib/account/invites';
import { fromHub, reply } from './key';

export const dynamic = 'force-dynamic';

/** The invite requests that need the owner. */
export async function GET(request: Request) {
  if (!fromHub(request)) return reply({ error: 'not_authorised' }, 401);
  try {
    return reply({ requests: await listRequests() });
  } catch {
    return reply({ error: 'store_unavailable' }, 503);
  }
}
