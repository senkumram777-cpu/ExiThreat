import type { MetadataRoute } from 'next';

// Members' pages (posts, groups, chat, accounts) stay out of search: disclosures name or describe
// the people accused, and only the members' own groups should see them. The admin subdomain
// redirects here for anything but /admin.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/$', '/privacy', '/terms', '/auth/register', '/auth/login'],
      disallow: ['/admin', '/account', '/common', '/delete-account', '/disclosures', '/group', '/groups', '/law-enforcement',
        '/offline', '/post', '/promic', '/top', '/auth/reset'],
    },
    sitemap: 'https://exithreat.iyugam.com/sitemap.xml',
    host: 'https://exithreat.iyugam.com',
  };
}
