export type Route =
  | { name: 'petnet'; path: '/petnet' }
  | { name: 'lan'; path: '/lan' }
  | { name: 'pet'; path: '/pet' }
  | { name: 'pets'; path: '/pets' }
  | { name: 'pet-detail'; path: string; key: string }
  | { name: 'settings'; path: '/settings' };

export function parseRoute(hash = window.location.hash): Route {
  const raw = hash.replace(/^#/, '') || '/petnet';
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  const petMatch = path.match(/^\/pets\/(.+)$/);
  if (petMatch) {
    return {
      name: 'pet-detail',
      path,
      key: decodeURIComponent(petMatch[1])
    };
  }
  if (path === '/pets') return { name: 'pets', path: '/pets' };
  if (path === '/pet') return { name: 'pet', path: '/pet' };
  if (path === '/lan') return { name: 'lan', path: '/lan' };
  if (path === '/petnet' || path === '/network') {
    return { name: 'petnet', path: '/petnet' };
  }
  if (path === '/settings') return { name: 'settings', path: '/settings' };
  return { name: 'petnet', path: '/petnet' };
}

export function navigate(path: string): void {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (window.location.hash === `#${normalized}`) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = normalized;
}

export function petDetailPath(key: string): string {
  return `/pets/${encodeURIComponent(key)}`;
}
