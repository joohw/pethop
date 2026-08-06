/* eslint-disable @next/next/no-img-element */

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InviteActions } from "./invite-actions";

const ROOM_ID_PATTERN = /^room_[A-Za-z0-9_-]{20,64}$/;

type InvitePageProps = {
  params: Promise<{ roomId: string }>;
};

export async function generateMetadata({ params }: InvitePageProps): Promise<Metadata> {
  const { roomId } = await params;
  return {
    title: ROOM_ID_PATTERN.test(roomId) ? "加入 pethop 房间" : "无效的房间邀请",
    description: "打开 pethop，和朋友的桌面宠物一起玩。",
    robots: { index: false, follow: false },
  };
}

export default async function RoomInvitePage({ params }: InvitePageProps) {
  const { roomId } = await params;
  if (!ROOM_ID_PATTERN.test(roomId)) notFound();

  return (
    <main className="invite-page">
      <Link className="brand invite-brand" href="/" aria-label="返回 pethop 首页">
        <span className="brand-mark">
          <img src="/app-icon.png" alt="" width={42} height={42} />
        </span>
        <span>pethop</span>
      </Link>

      <section className="invite-card">
        <div className="invite-pets" aria-hidden="true">
          <span><img src="/owl.png" alt="" width={112} height={112} /></span>
          <i>···</i>
          <span><img src="/panda.png" alt="" width={112} height={112} /></span>
        </div>
        <span className="section-index">ROOM INVITATION</span>
        <h1>朋友邀请你来串门</h1>
        <p className="invite-copy">
          打开 pethop，确认后加入同一个房间。这里只包含房间 ID，密码需要由朋友另行告诉你。
        </p>
        <code>{roomId}</code>
        <InviteActions roomId={roomId} />
        <p className="invite-privacy">pethop 只同步宠物素材与动作，不会分享桌面画面。</p>
      </section>

      <Link className="invite-home-link" href="/">先看看 pethop 是什么</Link>
    </main>
  );
}
