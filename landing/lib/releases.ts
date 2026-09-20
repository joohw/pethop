export const RELEASE_BASE_URL =
  "https://assets.pet-hop.online/desktop";

export const RELEASE_TAG_PATTERN = /^v(\d+\.\d+\.\d+)$/;

export const RELEASE_FILES = {
  "/download/windows": (version: string) => `pethop-${version}-setup.exe`,
  "/download/macos": (version: string) => `pethop-${version}-universal.dmg`,
} as const;
