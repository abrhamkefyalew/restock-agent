import type { Metadata } from 'next';
import { Shell } from '@/components/Shell';
import './globals.css';

export const metadata: Metadata = {
  title: 'StockPilot - Inventory operations',
  description:
    'StockPilot is an AI procurement control tower for e-commerce inventory: risk scan, purchase order drafts, human approval, supplier email.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
