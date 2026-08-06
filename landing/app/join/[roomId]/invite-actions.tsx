"use client";

import { useEffect, useMemo, useState } from "react";

type OpenState = "opening" | "waiting" | "opened";

export function InviteActions({ roomId }: { roomId: string }) {
  const [openState, setOpenState] = useState<OpenState>("opening");
  const deepLink = useMemo(
    () => `pethop://join?roomId=${encodeURIComponent(roomId)}`,
    [roomId],
  );

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) setOpenState("opened");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    const fallbackTimer = window.setTimeout(() => {
      setOpenState((current) => current === "opening" ? "waiting" : current);
    }, 1600);
    window.location.href = deepLink;

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearTimeout(fallbackTimer);
    };
  }, [deepLink]);

  return (
    <div className="invite-actions">
      <p className="invite-open-status" aria-live="polite">
        {openState === "opening" && "正在尝试打开 pet-hop…"}
        {openState === "waiting" && "没有自动打开？请再次尝试，或先安装 pet-hop。"}
        {openState === "opened" && "已向 pet-hop 发送房间邀请。"}
      </p>
      <a className="button primary large" href={deepLink}>
        打开 pet-hop <span>→</span>
      </a>
      <div className="invite-downloads" aria-label="下载 pet-hop">
        <a className="button dark-outline" href="/download/windows">
          下载 Windows 版 <span>↓</span>
        </a>
        <a className="button dark-outline" href="/download/macos">
          下载 macOS 版 <span>↓</span>
        </a>
      </div>
    </div>
  );
}
