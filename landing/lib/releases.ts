export const RELEASE_BASE_URL = "https://assets.pet-hop.online/desktop";

/** The latest marker must be a single immutable SemVer-style release tag. */
export const RELEASE_TAG_PATTERN = /^v(\d+\.\d+\.\d+)$/;

export const RELEASE_FILES = {
  "/download/windows": (version: string) => `pethop-${version}-setup.exe`,
  "/download/macos": (version: string) => `pethop-${version}-universal.dmg`,
} as const;

export type DownloadPath = keyof typeof RELEASE_FILES;

export function isDownloadPath(pathname: string): pathname is DownloadPath {
  return Object.prototype.hasOwnProperty.call(RELEASE_FILES, pathname);
}

/** Validate and normalize the contents of `desktop/latest.txt`. */
export function parseLatestTag(input: string): string | null {
  const tag = input.trim();
  return RELEASE_TAG_PATTERN.test(tag) ? tag : null;
}

/** Build the immutable download URL for a validated release tag. */
export function releaseDownloadUrl(pathname: DownloadPath, tag: string): string {
  const match = RELEASE_TAG_PATTERN.exec(tag);
  if (!match) throw new Error("Invalid release tag");
  const version = match[1];
  return `${RELEASE_BASE_URL}/${tag}/${RELEASE_FILES[pathname](version)}`;
}
