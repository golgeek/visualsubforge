import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { address } from './location.mjs';
import { addContentSecurityPolicy } from './scripts/csp.mjs';
import { site, repository } from './src/i18n/en.mjs';
import { docs } from './src/i18n/en-docs';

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
      disable404Route: true,
      expressiveCode: false,
      customCss: [
        './src/styles/site.css',
        './src/styles/docs-shell.css',
        './src/styles/feature-docs.css',
      ],
      sidebar: [
        {
          label: docs.sections.guides.label,
          collapsed: true,
          items: [
            {
              slug: 'guides/getting-started',
              label: docs.guideLabels.gettingStarted,
            },
            { slug: 'guides/timing', label: docs.guideLabels.timing },
            { slug: 'guides/quality', label: docs.guideLabels.quality },
            { slug: 'guides/translation', label: docs.guideLabels.translation },
            { slug: 'guides/review', label: docs.guideLabels.review },
            { slug: 'guides/signs', label: docs.guideLabels.signs },
            {
              slug: 'guides/styles-fonts',
              label: docs.guideLabels.stylesFonts,
            },
            { slug: 'guides/lyrics', label: docs.guideLabels.lyrics },
            {
              slug: 'guides/export-variants',
              label: docs.guideLabels.exportVariants,
            },
          ],
        },
        {
          label: docs.sections.features.label,
          collapsed: true,
          items: [
            { label: docs.overview, link: '/features/' },
            ...[
              'waveform',
              'quality',
              'timing-repairs',
              'translation',
              'review',
              'extract',
              'resync',
            ].map((slug) => ({ slug: 'features/' + slug })),
          ],
        },
        {
          label: docs.sections.cli.label,
          collapsed: true,
          items: [
            { slug: 'cli', label: docs.overview },
            ...[
              'resync',
              'extract',
              'combine',
              'export',
              'compare',
              'review',
              'check',
              'fix-timing',
              'stats',
              'plugin',
            ].map((slug) => ({ slug: 'cli/' + slug })),
          ],
        },
      ],
      components: {
        Header: './src/components/docs/Header.astro',
        PageFrame: './src/components/docs/PageFrame.astro',
        Sidebar: './src/components/docs/Sidebar.astro',
        PageTitle: './src/components/docs/PageTitle.astro',
        TwoColumnContent: './src/components/docs/TwoColumnContent.astro',
        PageSidebar: './src/components/docs/PageSidebar.astro',
        Footer: './src/components/docs/Footer.astro',
      },
      editLink: { baseUrl: repository + '/edit/main/website/' },
    }),
    addContentSecurityPolicy(),
  ],
});
