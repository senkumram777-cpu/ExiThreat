import type { Metadata, Viewport } from 'next';
import './globals.css';
import NavLinks from '@/components/NavLinks';
import ServiceWorker from '@/components/ServiceWorker';
import ActivityHeartbeat from '@/components/ActivityHeartbeat';
import { ReportBlockDialog } from '@/components/ReportBlock';
import AutoAds from '@/components/AutoAds';

const DESCRIPTION = 'Spotlight the abusers behind any threat to you, wherever it happened: at work, on the street, at home or by an official. Disclose under a pseudonym; random groups of members vote your story onward.';

export const metadata: Metadata = {
  metadataBase: new URL('https://exithreat.iyugam.com'),
  title: { default: 'ExiThreat', template: '%s · ExiThreat' },
  description: DESCRIPTION,
  applicationName: 'ExiThreat',
  // Search engines and link previews (WhatsApp, LinkedIn, X). Each public page sets its own canonical.
  openGraph: {
    type: 'website', siteName: 'ExiThreat', title: 'ExiThreat: spotlight the abusers behind any threat', description: DESCRIPTION,
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'ExiThreat' }],
  },
  twitter: { card: 'summary_large_image', title: 'ExiThreat: spotlight the abusers behind any threat', description: DESCRIPTION, images: ['/og.png'] },
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ExiThreat',
  },
};

export const viewport: Viewport = {
  themeColor: '#e94560',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <meta name="mobile-web-app-capable" content="yes" />
      </head>
      <body className="min-h-dvh flex flex-col">
        <ServiceWorker />
        <ActivityHeartbeat />
        <AutoAds />
        {/* Top nav */}
        <nav className="sticky top-0 z-50 border-b border-gray-800 bg-navy-900/95 backdrop-blur-sm">
          {/* On a narrow phone the links drop to a second line under the name. */}
          <div className="max-w-2xl mx-auto px-4 min-h-14 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <a href="/" className="text-accent-red font-mono font-bold text-lg tracking-tight no-underline hover:no-underline">
              ExiThreat
            </a>
            <NavLinks />
          </div>
        </nav>

        {/* Page content */}
        <main className="flex-1 max-w-2xl mx-auto w-full px-4 py-6">
          {children}
        </main>
        {/* Report or block (the ⋯ on posts, comments and chat), over whichever page opened it. */}
        <ReportBlockDialog />

        <footer className="border-t border-gray-800 py-4 text-center text-xs font-mono text-gray-700">
          ExiThreat · Security through Friction ·{' '}
          <a href="/terms" className="text-gray-500">Terms</a> ·{' '}
          <a href="/privacy" className="text-gray-500">Privacy</a>
        </footer>
      </body>
    </html>
  );
}
