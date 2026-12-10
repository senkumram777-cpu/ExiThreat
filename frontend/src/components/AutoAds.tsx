'use client';

// Google AdSense Auto ads on a few public pages of the website, while the iYugam Admin page's
// Advertising switch for ExiThreat is on (iyugam-web Firestore, site_settings/public, ads.exithreat).
// Google chooses where the ads go. Never on disclosures, groups, chat, accounts, sign-in, the
// officer page or the admin site, and never inside an Android app's WebView (AdSense doesn't allow
// it). Auto ads stay on a page once loaded, so moving from an ad page to any other page reloads
// it, and the other page opens without ads. If the switch can't be read, no ads load.

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const CLIENT = 'ca-pub-4566167691974079';
const SETTINGS = 'https://firestore.googleapis.com/v1/projects/iyugam-web/databases/(default)/documents/site_settings/public';
const HOST = 'exithreat.iyugam.com';
const AD_PAGES = new Set(['/', '/privacy', '/terms']);

let loaded = false;

async function adsSwitchedOn(): Promise<boolean> {
  try {
    const res = await fetch(SETTINGS, { cache: 'no-store' });
    if (!res.ok) return false;
    const doc = await res.json();
    const flag = doc?.fields?.ads?.mapValue?.fields?.exithreat?.booleanValue;
    return flag !== false;
  } catch {
    return false;
  }
}

export default function AutoAds() {
  const pathname = usePathname();
  useEffect(() => {
    const adPage = AD_PAGES.has(pathname);
    if (loaded) {
      if (!adPage) window.location.reload();
      return;
    }
    if (!adPage || window.location.hostname !== HOST || /; wv\)/.test(navigator.userAgent)) return;
    let cancelled = false;
    adsSwitchedOn().then((on) => {
      if (!on || cancelled || loaded || !AD_PAGES.has(window.location.pathname)) return;
      loaded = true;
      const s = document.createElement('script');
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${CLIENT}`;
      document.head.append(s);
    });
    return () => { cancelled = true; };
  }, [pathname]);
  return null;
}
