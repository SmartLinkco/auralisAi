import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Log in',
  description: 'Log in to Auralis AI with a one-time code.',
  alternates: { canonical: '/login' }
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
