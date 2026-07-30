"use client";

import { useEffect, useState } from "react";

const fallbackVersion = "v2.0.9";
type Platform = "windows" | "macos";

function detectPlatform(): Platform {
  const userAgent = navigator.userAgent.toLowerCase();
  return /macintosh|mac os x/.test(userAgent) ? "macos" : "windows";
}

function downloadUrl(version: string, platform: Platform) {
  const file =
    platform === "macos"
      ? `pethop-${version.slice(1)}-universal.dmg`
      : `pethop-${version.slice(1)}-setup.exe`;
  return `https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/${version}/${file}`;
}

function platformLabel(platform: Platform) {
  return platform === "macos" ? "macOS" : "Windows";
}

function useDownloadInfo() {
  const [version, setVersion] = useState(fallbackVersion);
  const [recommendedPlatform] = useState<Platform>(() =>
    typeof navigator === "undefined" ? "windows" : detectPlatform(),
  );

  useEffect(() => {
    fetch("/api/latest-release", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`latest release request failed: ${response.status}`);
        const payload = (await response.json()) as { version?: unknown };
        if (typeof payload.version === "string" && /^v\d+\.\d+\.\d+$/.test(payload.version)) {
          setVersion(payload.version);
        }
      })
      .catch(() => {
        // The verified fallback keeps downloads working if the release endpoint is unavailable.
      });
  }, []);

  const alternatePlatform: Platform = recommendedPlatform === "macos" ? "windows" : "macos";
  return { version, recommendedPlatform, alternatePlatform };
}

export function HeroDownloadActions() {
  const { version, recommendedPlatform } = useDownloadInfo();
  const label = platformLabel(recommendedPlatform);

  return (
    <div className="hero-actions">
      <a
        className="button primary"
        href={downloadUrl(version, recommendedPlatform)}
        target="_blank"
        rel="noreferrer"
      >
        下载推荐版本（{label}） <span>↓</span>
      </a>
      <a className="button text-button" href="#download">
        选择其他系统 <span>↓</span>
      </a>
    </div>
  );
}

export function FinalDownloadActions() {
  const { version, recommendedPlatform, alternatePlatform } = useDownloadInfo();
  const recommendedLabel = platformLabel(recommendedPlatform);
  const alternateLabel = platformLabel(alternatePlatform);

  return (
    <div className="final-actions">
      <a
        className="button primary large"
        href={downloadUrl(version, recommendedPlatform)}
        target="_blank"
        rel="noreferrer"
      >
        下载推荐版本（{recommendedLabel}） <span>↓</span>
      </a>
      <a
        className="button dark-outline large"
        href={downloadUrl(version, alternatePlatform)}
        target="_blank"
        rel="noreferrer"
      >
        下载 {alternateLabel} 版 <span>↓</span>
      </a>
    </div>
  );
}
