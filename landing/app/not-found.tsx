import Link from "next/link";
import NotFoundTitle from "../components/NotFoundTitle";
import SpritePet from "../components/SpritePet";
import { ArrowRightIcon } from "../components/icons";

export default function NotFound() {
  return (
    <div className="not-found-page">
      <NotFoundTitle />
      <div className="not-found-inner">
        <Link className="brand" href="/" aria-label="返回 pethop 首页">
          <img src="/app-icon.png" alt="" width={38} height={38} />
          <span>pethop</span>
        </Link>

        <main className="not-found-main">
          <div className="not-found-stage" aria-hidden="true">
            <SpritePet petId="orange-owl" actionId="sleep" decorative />
          </div>
          <span className="not-found-code">404 / LOST</span>
          <h1>这一页走丢了。</h1>
          <p>它可能换了条路，也可能邀请链接并不完整。回到首页，橘团还在桌角等你。</p>
          <div className="not-found-actions">
            <Link className="btn btn-primary btn-lg" href="/">
              回到首页 <ArrowRightIcon size={18} />
            </Link>
            <Link className="btn btn-outline btn-lg" href="/#download">
              下载 pethop
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}
