import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'GEX & Market Structure Terminal | SPY · QQQ',
  description:
    'Intraday Dealer Gamma Exposure (GEX) and Market Structure Proof-of-Concept Dashboard powered by TradingView Lightweight Charts v5 and FastAPI.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#090c12] text-slate-200 antialiased selection:bg-cyan-500/30 selection:text-cyan-200">
        {children}
      </body>
    </html>
  );
}
