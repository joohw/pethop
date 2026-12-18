import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import InviteActions from "../../../components/InviteActions";
import SpritePet from "../../../components/SpritePet";
import { ArrowRightIcon, LinkIcon, ShieldIcon } from "../../../components/icons";
import { isValidRoomId } from "../../../lib/rooms";

type InvitePageProps = {
  params: Promise<{ roomId: string }>;
};

export async function generateMetadata({ params }: InvitePageProps): Promise<Metadata> {
  const { roomId } = await params;
  return {
    title: isValidRoomId(roomId) ? "加入 pethop 房间" : "无效的房间邀请",
    description: "打开 pethop，和朋友的桌面宠物待在一起。",
    robots: { index: false, follow: false },
  };
}

export default async function RoomInvitePage({ params }: InvitePageProps) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) notFound();

  return (
    <div className="invite-page">
      <div className="invite-shell">
        <header className="invite-header">
          <Link className="brand" href="/" aria-label="返回 pethop 首页">
            <img src="/app-icon.png" alt="" width={38} height={38} />
            <span>pethop</span>
          </Link>
          <Link className="invite-back" href="/">
            什么是 pethop <ArrowRightIcon size={14} />
          </Link>
        </header>

        <main className="invite-main">
          <section className="invite-card" aria-labelledby="invite-title">
            <div className="invite-pets" aria-hidden="true">
              <div className="invite-pet-stage invite-stage-owl">
                <SpritePet petId="orange-owl" actionId="idle" decorative />
              </div>
              <div className="invite-hop">
                <i />
                <i />
                <i />
                <span className="invite-hop-badge">
                  <LinkIcon size={22} />
                </span>
              </div>
              <div className="invite-pet-stage invite-stage-penguin">
                <SpritePet petId="delivery-penguin" actionId="idle" decorative />
              </div>
            </div>

            <span className="invite-kicker">ROOM INVITE · 房间邀请</span>
            <h1 id="invite-title">朋友邀请你来串门</h1>
            <p className="invite-lede">
              打开 pethop，在应用里确认后，就能和朋友的桌面宠物待在一起。
            </p>

            <InviteActions roomId={roomId} />

            <p className="invite-privacy">
              <ShieldIcon size={16} />
              <span>只同步宠物素材、动作和位置，不会分享桌面画面；密码也只在你的应用里输入。</span>
            </p>
          </section>

          <p className="invite-footnote">
            第一次听说 pethop？{" "}
            <Link className="invite-home-link" href="/">
              先看看它能做什么
            </Link>
          </p>
        </main>
      </div>
    </div>
  );
}
