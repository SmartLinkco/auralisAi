import type { Metadata } from 'next';
import { LegalPage, legalTitle } from '@/components/legal';

export const metadata: Metadata = { title: legalTitle('privacy'), alternates: { canonical: '/privacy' } };

export default function Page() {
  return <LegalPage slug="privacy" />;
}
