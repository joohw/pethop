const ELECTRON_CODE_EXTENSION = /\.(?:js|html|css)$/i;

export function isElectronCodeFilename(filename) {
  const normalized = String(filename || '').replaceAll('\\', '/');
  return Boolean(normalized) &&
    !normalized.includes('/') &&
    ELECTRON_CODE_EXTENSION.test(normalized);
}
