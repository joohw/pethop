"use client";

import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { buildRoomDeepLink } from "../lib/rooms";
import { ArrowRightIcon, LaptopIcon, WindowsIcon } from "./icons";

type OpenState = "opening" | "waiting" | "opened";

const FALLBACK_DELAY_MS = 1600;

export default function InviteActions({ roomId }: { roomId: string }) {
  const deepLink = useMemo(() => buildRoomDeepLink(roomId), [roomId]);
  const [openState, setOpenState] = useState<OpenState>("opening");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) setOpenState("opened");
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const fallbackTimer = window.setTimeout(() => {
      setOpenState((current) => (current === "opening" ? "waiting" : current));
    }, FALLBACK_DELAY_MS);

    // The first visit tries the deep link automatically. Manual clicks
    // navigate directly inside the user gesture and only reset these timers.
    if (attempt === 0) window.location.href = deepLink;

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.clearTimeout(fallbackTimer);
    };
  }, [attempt, deepLink]);

  function retry(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    setOpenState("opening");
    window.location.href = deepLink;
    setAttempt((value) => value + 1);
  }

  return (
    <div className="invite-actions">
      <p className="invite-status" data-state={openState} aria-live="polite">
        <span className="invite-status-dot" aria-hidden="true" />
        {openState === "opening" && "正在尝试打开 pethop…"}
        {openState === "waiting" && "没有自动打开？点一下“打开 pethop”再试一次，或者先安装应用。"}
        {openState === "opened" && "已向 pethop 发送房间邀请，请在应用里确认加入。"}
      </p>

      <a className="btn btn-primary btn-lg invite-open" href={deepLink} onClick={retry}>
        打开 pethop <ArrowRightIcon size={18} />
      </a>

      <div className="invite-downloads">
        <p>还没安装 pethop？先下载一个：</p>
        <div className="invite-download-buttons">
          <a className="btn btn-outline" href="/download/windows">
            <WindowsIcon size={17} /> Windows 版
          </a>
          <a className="btn btn-outline" href="/download/macos">
            <LaptopIcon size={17} /> macOS 版
          </a>
        </div>
      </div>
    </div>
  );
}
