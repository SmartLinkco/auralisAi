import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Enterprise',
  description: 'Checked forex signals for brokers, prop firms and trading educators.',
  alternates: { canonical: '/enterprise' }
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
