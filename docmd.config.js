// Docs site config (docmd). Build with `npm run docs:build`; the source is assembled by scripts/docs-sync.mjs.
// Published at https://www.noahprail.com/locate/ (the workflow sets DOCS_URL and DOCS_BASE). Without them the
// site is built for the root, which is what `docs:dev` wants.
const repo = process.env.GITHUB_REPOSITORY // "owner/name" in CI
const [owner, name] = repo ? repo.split('/') : []

module.exports = {
  title: 'CirclePin',
  url: process.env.DOCS_URL ?? (repo ? `https://${owner}.github.io/${name}` : undefined),
  base: process.env.DOCS_BASE ?? (repo ? `/${name}/` : '/'),
  src: 'docs-build',
  out: 'site',
  layout: {
    footer: { style: 'minimal', content: 'MIT licensed. Self-hosted, private by design.', branding: false },
  },
  theme: { name: 'default', appearance: 'system', codeHighlight: true },
  navigation: [
    { title: 'Overview', path: '/', icon: 'home' },
    { title: 'Self-hosting', path: '/deployment/', icon: 'server' },
    { title: 'Synology NAS', path: '/synology/', icon: 'hard-drive' },
    { title: 'Configuration', path: '/configuration/', icon: 'settings' },
    {
      title: 'Apps',
      icon: 'smartphone',
      collapsible: false,
      children: [
        { title: 'iOS', path: '/ios/' },
        { title: 'Android', path: '/android/' },
      ],
    },
    {
      title: 'Reference',
      icon: 'book-open',
      collapsible: false,
      children: [
        { title: 'API', path: '/api/' },
        { title: 'Location fix filter', path: '/fix-filter/' },
        { title: 'Releasing', path: '/releasing/' },
        { title: 'Privacy', path: '/privacy/' },
        { title: 'Push notifications', path: '/push/' },
        { title: 'Push relay', path: '/relay/' },
      ],
    },
    ...(repo ? [{ title: 'GitHub', path: `https://github.com/${repo}`, icon: 'github', external: true }] : []),
  ],
  plugins: { ai: { assistant: false } },
}
