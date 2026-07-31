export type Route =
  | { name: 'network'; path: '/network' }
  | { name: 'pet'; path: '/pet' }
  | { name: 'pets'; path: '/pets' }
  | { name: 'pet-detail'; path: string; key: string }
  | { name: 'settings'; path: '/settings' };

export function parseRoute(hash = window.location.hash): Route {
  const raw = hash.replace(/^#/, '') || '/network';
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
  if (path === '/settings') return { name: 'settings', path: '/settings' };
  return { name: 'network', path: '/network' };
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
