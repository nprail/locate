// Assembles the docmd site source (docs-build/) from files that already live elsewhere in the repo,
// so each doc has one home. Run by `npm run docs:build` / `docs:dev`; the output is gitignored.
//
//   README.md              -> index.md          docs/DEPLOYMENT.md -> deployment.md
//                                               docs/CONFIGURATION.md -> configuration.md
//                                               docs/SYNOLOGY.md -> synology.md
//   ios/README.md          -> ios.md            docs/PUSH.md       -> push.md
//   android/README.md      -> android.md        docs/API.md        -> api.md
//   relay/README.md        -> relay.md          docs/screenshots/  -> public/screenshots/ (docmd copies public/ to the site root)
//
// Relative links between these files are rewritten to the site layout. Links to other repo files
// (SPEC.md, source directories, ...) become GitHub links when REPO_URL is known, else plain text.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(root, 'docs-build')
const branch = process.env.DOCS_BRANCH ?? 'main'
const repoUrl = process.env.REPO_URL ?? `https://github.com/${process.env.GITHUB_REPOSITORY ?? 'nprail/locate'}`

/** repo path -> path inside the site source */
const pages = {
  'README.md': 'index.md',
  'docs/DEPLOYMENT.md': 'deployment.md',
  'docs/CONFIGURATION.md': 'configuration.md',
  'docs/SYNOLOGY.md': 'synology.md',
  'docs/PUSH.md': 'push.md',
  'docs/FIX_FILTER.md': 'fix-filter.md',
  'docs/RELEASING.md': 'releasing.md',
  'docs/PRIVACY.md': 'privacy.md',
  'docs/API.md': 'api.md',
  'ios/README.md': 'ios.md',
  'android/README.md': 'android.md',
  'relay/README.md': 'relay.md',
}
const assets = { 'docs/openapi.yaml': 'openapi.yaml' }
const mapped = { ...pages, ...assets, 'docs/screenshots': 'screenshots' }

/** Where a link target (relative to `from`, a repo path) should point from the page at `to`. */
function rewrite(target, from, to) {
  const [path, hash = ''] = target.split('#')
  if (!path) return target // same-page anchor
  const repoPath = posix.normalize(posix.join(posix.dirname(from), path)).replace(/\/$/, '')
  const dest = mapped[repoPath] ?? Object.entries(mapped).find(([k]) => repoPath.startsWith(k + '/'))?.[1]
  if (dest) {
    const sub = mapped[repoPath] ? dest : dest + repoPath.slice(repoPath.indexOf('/', 5))
    // Pages become <name>/index.html, so static files are reached from that folder; other pages are siblings.
    const from = sub.endsWith('.md') ? posix.dirname(to) : to === 'index.md' ? '.' : to.replace(/\.md$/, '')
    return posix.relative(from, sub) + (hash && '#' + hash)
  }
  if (!existsSync(resolve(root, repoPath))) return target
  if (!repoUrl) return null
  return `${repoUrl}/${statSync(resolve(root, repoPath)).isDirectory() ? 'tree' : 'blob'}/${branch}/${repoPath}`
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

for (const [from, to] of Object.entries(pages)) {
  let text = readFileSync(resolve(root, from), 'utf8')
  const fix = (target) => (/^([a-z]+:|#|\/\/)/i.test(target) ? target : rewrite(target, from, to))
  // [text](target) — drop the link but keep the text when the target can't be linked.
  text = text.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (m, bang, label, target) => {
    const t = fix(target)
    return t === null ? label : `${bang}[${label}](${t})`
  })
  // <img src="...">
  text = text.replace(/(<img [^>]*src=")([^"]+)(")/g, (m, a, target, b) => a + (fix(target) ?? target) + b)
  mkdirSync(dirname(resolve(out, to)), { recursive: true })
  writeFileSync(resolve(out, to), text)
}
for (const [from, to] of Object.entries(assets)) cpSync(resolve(root, from), resolve(out, 'public', to))
cpSync(resolve(root, 'docs/screenshots'), resolve(out, 'public/screenshots'), { recursive: true })
console.log(
  `docs source assembled in ${out}${repoUrl ? '' : ' (REPO_URL unset: links to source files left as plain text)'}`,
)
