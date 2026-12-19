import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import data from '../mock-data.json' with { type: 'json' };

const assetDir = fileURLToPath(new URL('../public/', import.meta.url));
const assets = Object.fromEntries(await Promise.all((await readdir(assetDir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && /\.(html|css|js)$/u.test(entry.name))
  .map(async (entry) => {
    const local = join(entry.parentPath, entry.name);
    const assetKey = relative(assetDir, local).split(sep).join('/');
    return [assetKey, await readFile(local, 'utf8')];
  })));
if (!Object.hasOwn(assets, 'index.html')) throw new Error('Build không tìm thấy public/index.html.');
const fixtures = Object.fromEntries(await Promise.all(Object.entries(data.fixtures).map(async ([id, fixture]) =>
  [id, (await readFile(new URL(`../${fixture.path}`, import.meta.url))).toString('base64')])));

await build({
  entryPoints: ['worker/index.mjs'], outfile: 'dist/server/index.js', platform: 'neutral',
  format: 'esm', target: 'es2024', bundle: true, minify: true,
  conditions: ['workerd', 'worker', 'import'], external: ['node:*'],
  plugins: [{
    name: 'hustly-assets',
    setup(tool) {
      tool.onResolve({ filter: /^virtual:hustly-assets$/ }, (args) => ({ path: args.path, namespace: 'hustly-assets' }));
      tool.onLoad({ filter: /.*/, namespace: 'hustly-assets' }, () => ({
        contents: `export const assets = ${JSON.stringify(assets)}; export const fixtures = ${JSON.stringify(fixtures)};`,
      }));
    },
  }],
});
await mkdir('dist/.openai', { recursive: true });
await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
console.log(`Worker built with ${Object.keys(assets).length} web assets and ${Object.keys(fixtures).length} synthetic PDFs.`);
