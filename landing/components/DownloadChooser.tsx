"use client";

import { useSyncExternalStore } from "react";
import {
  ArrowDownIcon,
  DownloadIcon,
  LaptopIcon,
  WindowsIcon,
} from "./icons";

type Platform = "windows" | "macos";

function detectPlatform(): Platform {
  const userAgent = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(userAgent)) return "windows";
  return /macintosh|mac os x/.test(userAgent) ? "macos" : "windows";
}

function platformLabel(platform: Platform): string {
  return platform === "macos" ? "macOS" : "Windows";
}

/** A stable subscribe function: the detected platform never changes mid-visit. */
function subscribeToPlatform() {
  return () => {};
}

function useRecommendedPlatform(): Platform {
  return useSyncExternalStore(subscribeToPlatform, detectPlatform, () => "windows");
}

export function HeroDownloadActions() {
  const platform = useRecommendedPlatform();

  return (
    <div className="hero-actions">
      <a className="btn btn-primary btn-lg" href={`/download/${platform}`}>
        <DownloadIcon size={19} />
        下载 {platformLabel(platform)} 版
      </a>
      <a className="btn btn-ghost-light btn-lg" href="#download">
        其他系统
        <ArrowDownIcon size={17} />
      </a>
    </div>
  );
}

export function DownloadChooser() {
  const recommended = useRecommendedPlatform();

  return (
    <div className="download-grid" aria-label="选择下载版本">
      <a
        className={`download-card download-windows${recommended === "windows" ? " is-recommended" : ""}`}
        href="/download/windows"
      >
        {recommended === "windows" ? <span className="recommend-tag">推荐给这台设备</span> : null}
        <span className="download-icon">
          <WindowsIcon size={24} />
        </span>
        <span className="download-text">
          <strong>下载 Windows 版</strong>
          <small>Windows 10 / 11 · x64 安装包</small>
        </span>
        <span className="download-arrow">
          <ArrowDownIcon size={16} />
        </span>
      </a>

      <a
        className={`download-card download-macos${recommended === "macos" ? " is-recommended" : ""}`}
        href="/download/macos"
      >
        {recommended === "macos" ? <span className="recommend-tag">推荐给这台设备</span> : null}
        <span className="download-icon">
          <LaptopIcon size={24} />
        </span>
        <span className="download-text">
          <strong>下载 macOS 版</strong>
          <small>Apple 芯片与 Intel 通用安装包</small>
        </span>
        <span className="download-arrow">
          <ArrowDownIcon size={16} />
        </span>
      </a>
    </div>
  );
}
