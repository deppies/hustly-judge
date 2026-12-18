export const apiOrigin = document.querySelector('meta[name="judge-api-origin"]')?.content || '';
export const appBase = document.querySelector('meta[name="judge-app-base"]')?.content || '';

export function routeUrl(path) {
  return `${appBase}${path}`;
}

export function routePath(pathname) {
  const path = appBase && pathname.startsWith(`${appBase}/`) ? pathname.slice(appBase.length) : pathname;
  return path.replace(/\/$/, '') || '/';
}
