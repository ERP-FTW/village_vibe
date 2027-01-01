// Runs after every build and does nothing unless Cloudflare Pages is building (CF_PAGES=1).
//
// Pages answers an unknown path with index.html (its single-page-app fallback) only when
// the output has no top-level 404.html. With one, direct links and reloads of client
// routes are served as HTTP 404. GitHub Pages needs 404.html and other hosts use the
// _redirects catch-all, so the ordinary build keeps both; this drops them from the Pages
// output only.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

if (process.env.CF_PAGES === '1') {
  rmSync('dist/404.html', { force: true });

  const redirects = 'dist/_redirects';
  if (existsSync(redirects)) {
    const kept = readFileSync(redirects, 'utf8').split('\n')
      .filter(line => !/^\s*\/\*\s+\/index\.html(\s+200)?\s*$/.test(line));
    if (kept.some(line => line.trim())) writeFileSync(redirects, kept.join('\n'));
    else rmSync(redirects);
  }

  // Public build identification only: the commit and branch this deployment was built from.
  const info = {
    commit: process.env.CF_PAGES_COMMIT_SHA ?? null,
    branch: process.env.CF_PAGES_BRANCH ?? null,
    basePath: process.env.VITE_BASE_PATH || '/',
    builtAt: new Date().toISOString(),
    host: 'cloudflare-pages',
  };
  writeFileSync('dist/build-info.json', `${JSON.stringify(info, null, 2)}\n`);
  console.log('Cloudflare Pages output:', JSON.stringify(info));
}
