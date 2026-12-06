import type { Metadata } from 'next';
import { LegalPage, legalTitle } from '@/components/legal';

export const metadata: Metadata = { title: legalTitle('risk-disclaimer'), alternates: { canonical: '/risk-disclaimer' } };

export default function Page() {
  return <LegalPage slug="risk-disclaimer" />;
}
