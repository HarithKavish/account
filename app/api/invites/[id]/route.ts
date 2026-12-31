import { decide } from '@/lib/account/invites';
import { fromHub, reply } from '../key';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Accept or reject one request, which also emails the person. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!fromHub(request)) return reply({ error: 'not_authorised' }, 401);

  const { id } = await params;
  const body: unknown = await request.json().catch(() => null);
  const decision = body && typeof body === 'object' && 'decision' in body ? body.decision : null;
  if (decision !== 'accept' && decision !== 'reject') return reply({ error: 'bad_decision' }, 400);
  if (!UUID.test(id)) return reply({ outcome: 'gone' }, 404);

  try {
    const result = await decide(id, decision);
    return reply(result, result.outcome === 'gone' ? 404 : 200);
  } catch {
    return reply({ error: 'store_unavailable' }, 503);
  }
}
