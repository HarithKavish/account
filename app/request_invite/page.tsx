import type { Metadata } from 'next';

import { AppShell } from '@/components/app-shell';
import { RequestForm } from './request-form';

export const metadata: Metadata = {
  title: 'Request an invite',
};

export default async function RequestInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return (
    <AppShell centered>
      <RequestForm next={typeof next === 'string' ? next : undefined} />
    </AppShell>
  );
}
