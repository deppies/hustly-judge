import { createHandler } from '../server/app.mjs';
import { useEmbeddedFixtures } from '../server/pdf.mjs';
import { edgeStore } from './store.mjs';
import { assets, fixtures } from 'virtual:hustly-assets';

const routes = new Set(['/rubric', '/soat-bai', '/nop-bai', '/so-loai', '/giam-khao', '/ket-qua']);
const contentTypes = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8' };
const safeHeaders = {
  'Cache-Control': 'no-cache',
  'Content-Security-Policy': "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
useEmbeddedFixtures(fixtures);

export default {
  async fetch(request, env) {
    const route = new URL(request.url).pathname.replace(/\/$/u, '') || '/';
    if (route.startsWith('/api/')) {
      const store = edgeStore(env.DB);
      const handler = createHandler(store, {
        ai: {
          apiKey: env.AI_API_KEY, model: env.AI_MODEL,
          geminiKey: env.GEMINI_API_KEY, geminiModel: env.GEMINI_MODEL, dailyLimit: env.AI_DAILY_LIMIT,
        },
      });
      return handler(request);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Phương thức không hợp lệ.', { status: 405 });
    if (route === '/') return new Response(null, { status: 302, headers: { Location: '/soat-bai' } });
    const path = routes.has(route) ? 'index.html' : route.slice(1);
    if (!Object.hasOwn(assets, path)) return new Response('Không tìm thấy trang.', { status: 404, headers: safeHeaders });
    return new Response(request.method === 'HEAD' ? null : assets[path], {
      headers: { ...safeHeaders, 'Content-Type': contentTypes[path.split('.').at(-1)] ?? 'application/octet-stream' },
    });
  },
};
