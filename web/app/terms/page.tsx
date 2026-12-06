import type { Metadata } from 'next';
import { LegalPage, legalTitle } from '@/components/legal';

export const metadata: Metadata = { title: legalTitle('terms'), alternates: { canonical: '/terms' } };

export default function Page() {
  return <LegalPage slug="terms" />;
}
