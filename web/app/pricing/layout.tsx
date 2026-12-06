import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Free, or Premium at GHS 299 a month by mobile money or card. Every signal by SMS and email.',
  alternates: { canonical: '/pricing' }
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
