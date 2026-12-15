import type { Metadata } from 'next';
import HomePage from '@/components/HomePage';
import HomeAbout from '@/components/HomeAbout';

export const metadata: Metadata = {
  title: { absolute: 'ExiThreat: report abuse and threats without being named' },
  alternates: { canonical: '/' },
};

// What search engines read about the site and the Android app (schema.org).
const LD = [
  { '@context': 'https://schema.org', '@type': 'WebSite', name: 'ExiThreat', url: 'https://exithreat.iyugam.com/',
    publisher: { '@type': 'Organization', name: 'iYugam', url: 'https://iyugam.com/', logo: 'https://iyugam.com/img/logo.png' } },
  { '@context': 'https://schema.org', '@type': 'MobileApplication', name: 'ExiThreat', operatingSystem: 'Android',
    applicationCategory: 'SocialNetworkingApplication', url: 'https://exithreat.iyugam.com/', image: 'https://exithreat.iyugam.com/og.png',
    description: 'Disclose abuse or a threat under a pseudonym; random groups of members vote a report onward.',
    publisher: { '@type': 'Organization', name: 'iYugam', url: 'https://iyugam.com/' } },
];

export default function Page() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD) }} />
      <HomePage />
      <HomeAbout />
    </>
  );
}
