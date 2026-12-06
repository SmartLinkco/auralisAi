import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Dashboard',
  description: 'Your Auralis AI signals, history and settings.',
  alternates: { canonical: '/dashboard' }, robots: { index: false }
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
