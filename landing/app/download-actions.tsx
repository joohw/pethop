"use client";

import { useSyncExternalStore } from "react";

type Platform = "windows" | "macos";

function detectPlatform(): Platform {
  const userAgent = navigator.userAgent.toLowerCase();
  return /macintosh|mac os x/.test(userAgent) ? "macos" : "windows";
}

function downloadUrl(platform: Platform) {
  return `/download/${platform}`;
}

function platformLabel(platform: Platform) {
  return platform === "macos" ? "macOS" : "Windows";
}

function subscribeToPlatform() {
  return () => {};
}

function useDownloadInfo() {
  const recommendedPlatform = useSyncExternalStore(
    subscribeToPlatform,
    detectPlatform,
    () => "windows" as Platform,
  );

  const alternatePlatform: Platform = recommendedPlatform === "macos" ? "windows" : "macos";
  return { recommendedPlatform, alternatePlatform };
}

export function HeroDownloadActions() {
  const { recommendedPlatform } = useDownloadInfo();
  const label = platformLabel(recommendedPlatform);

  return (
    <div className="hero-actions">
      <a
        className="button primary"
        href={downloadUrl(recommendedPlatform)}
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
  const { recommendedPlatform, alternatePlatform } = useDownloadInfo();
  const recommendedLabel = platformLabel(recommendedPlatform);
  const alternateLabel = platformLabel(alternatePlatform);

  return (
    <div className="final-actions">
      <a
        className="button primary large"
        href={downloadUrl(recommendedPlatform)}
      >
        下载推荐版本（{recommendedLabel}） <span>↓</span>
      </a>
      <a
        className="button dark-outline large"
        href={downloadUrl(alternatePlatform)}
      >
        下载 {alternateLabel} 版 <span>↓</span>
      </a>
    </div>
  );
}
