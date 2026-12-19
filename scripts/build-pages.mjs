import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const apiOrigin = process.env.RENDER_API_ORIGIN;
const appBase = process.env.PAGES_BASE_PATH || '/hustly-judge';
if (!/^https:\/\/[a-z0-9-]+\.onrender\.com$/u.test(apiOrigin ?? '')) {
  throw new Error('RENDER_API_ORIGIN must be the HTTPS onrender.com origin without a trailing slash.');
}
if (!/^\/[a-zA-Z0-9_.-]+$/u.test(appBase) || appBase === '/.' || appBase === '/..') {
  throw new Error('PAGES_BASE_PATH must be a GitHub repository path, such as /hustly-judge.');
}

const publicRoot = new URL('../public/', import.meta.url);
const output = 'dist/pages';
const html = (await readFile(new URL('index.html', publicRoot), 'utf8'))
  .replace('<meta name="theme-color"', `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src ${apiOrigin}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'">\n    <meta name="judge-api-origin" content="${apiOrigin}">\n    <meta name="judge-app-base" content="${appBase}">\n    <meta name="theme-color"`)
  .replace('href="/styles.css"', `href="${appBase}/styles.css"`)
  .replace('src="/app.js"', `src="${appBase}/app.js"`);

await cp(publicRoot, output, { recursive: true });
await writeFile(join(output, '.nojekyll'), '');
for (const route of ['', 'radar', 'rubric', 'soat-bai', 'nop-bai', 'so-loai', 'giam-khao', 'ket-qua']) {
  const file = join(output, route, 'index.html');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html);
}
