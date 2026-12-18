"use client";

import { useSyncExternalStore } from "react";
import { LaptopIcon, WindowsIcon } from "./icons";

type Platform = "windows" | "macos";

function detectPlatform(): Platform {
  const userAgent = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(userAgent)) return "windows";
  return /macintosh|mac os x/.test(userAgent) ? "macos" : "windows";
}

/** A stable subscribe function: the detected platform never changes mid-visit. */
function subscribeToPlatform() {
  return () => {};
}

function useRecommendedPlatform(): Platform {
  return useSyncExternalStore(subscribeToPlatform, detectPlatform, () => "windows");
}

export function DownloadChooser() {
  const platform = useRecommendedPlatform();
  return (
    <div className="downloads" id="download">
      <a href="/download/windows" data-primary={platform === "windows"}>
        <WindowsIcon size={18} /> 下载 Windows 版
      </a>
      <a href="/download/macos" data-primary={platform === "macos"}>
        <LaptopIcon size={18} /> 下载 macOS 版
      </a>
    </div>
  );
}
