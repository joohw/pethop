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
    title: ROOM_ID_PATTERN.test(roomId) ? "加入 pet-hop 房间" : "无效的房间邀请",
    description: "打开 pet-hop，和朋友的桌面宠物一起玩。",
    robots: { index: false, follow: false },
  };
}

export default async function RoomInvitePage({ params }: InvitePageProps) {
  const { roomId } = await params;
  if (!ROOM_ID_PATTERN.test(roomId)) notFound();

  return (
    <main className="invite-page">
      <Link className="brand invite-brand" href="/" aria-label="返回 pet-hop 首页">
        <span className="brand-mark">
          <img src="/app-icon.png" alt="" width={42} height={42} />
        </span>
        <span>pet-hop</span>
      </Link>

      <section className="invite-card">
        <div className="invite-pets" aria-hidden="true">
          <span>
            <img
              className="invite-pet-image invite-pet-image--owl"
              src="/owl.png"
              alt=""
              width={112}
              height={112}
            />
          </span>
          <i>···</i>
          <span>
            <img
              className="invite-pet-image"
              src="/delivery-penguin.webp"
              alt=""
              width={112}
              height={112}
            />
          </span>
        </div>
        <h1>朋友邀请你来串门</h1>
        <InviteActions roomId={roomId} />
        <p className="invite-privacy">pet-hop 只同步宠物素材与动作，不会分享桌面画面。</p>
      </section>

      <Link className="invite-home-link" href="/">先看看 pet-hop 是什么</Link>
    </main>
  );
}
