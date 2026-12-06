import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Create an account',
  description: 'Create a free Auralis AI account.',
  alternates: { canonical: '/signup' }
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
