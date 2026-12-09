import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { address } from './location.mjs';
import { addContentSecurityPolicy } from './scripts/csp.mjs';
import { site } from './src/i18n/en.mjs';

export default defineConfig({
  site: address.origin,
  base: address.pathname,
  trailingSlash: 'always',
  build: { inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  prefetch: false,
  integrations: [
    starlight({
      title: site.name,
      description: site.description,
      defaultLocale: 'root',
      locales: { root: { label: 'English', lang: 'en' } },
      favicon: '/favicon.svg',
      pagefind: false,
      disable404Route: true,
      expressiveCode: false,
      customCss: ['./src/styles/site.css'],
    }),
    addContentSecurityPolicy(),
  ],
});
