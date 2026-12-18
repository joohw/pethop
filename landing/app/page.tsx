import type { Metadata } from "next";
import { DownloadChooser, HeroDownloadActions } from "../components/DownloadChooser";
import HeroStage from "../components/HeroStage";
import PetTheatre from "../components/PetTheatre";
import SiteHeader from "../components/SiteHeader";
import SpritePet from "../components/SpritePet";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  LinkIcon,
  PackageIcon,
  PointerIcon,
  RefreshIcon,
  ShieldIcon,
  SparkleIcon,
} from "../components/icons";
import { FAQS, FLOW_STEPS, TOOLS } from "../lib/content";
import { LICENSE_NAME, REPO_URL } from "../lib/site";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
};

const TICKER_ITEMS = [
  "拖一拖",
  "弹出去",
  "锤一下",
  "送颗爱心",
  "叫朋友来串门",
  "换一只宠物",
  "还有一只在屏幕边上",
];

function TickerGroup() {
  return (
    <div className="ticker-group">
      {TICKER_ITEMS.map((item) => (
        <span className="ticker-item" key={item}>
          {item}
        </span>
      ))}
    </div>
  );
}

export default function Home() {
  return (
    <div className="site-page" id="top">
      <div className="hero-shell">
        <SiteHeader />

        <section className="hero" aria-labelledby="hero-title">
          <div className="container hero-grid">
            <div className="hero-copy">
              <p className="eyebrow">
                <span className="eyebrow-dot" aria-hidden="true" />
                可以联机的桌面宠物
              </p>
              <h1 id="hero-title">
                把桌面，
                <br />
                借给一只
                <br />
                <span className="hero-hl">
                  会串门
                  <svg
                    className="hl-squiggle"
                    viewBox="0 0 220 14"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M3 9c26-8 52 3 78-1s52-9 78-2 44 4 58-1"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="5"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
                的小家伙。
              </h1>
              <p className="hero-lede">
                它会趴在屏幕边缘发呆，被你拎起来、弹出去；也会顺着一条邀请链接，跑到朋友的桌面上打个招呼。
              </p>

              <HeroDownloadActions />

              <ul className="hero-points" aria-label="下载说明">
                <li>Windows 10 / 11 与 macOS</li>
                <li>免费下载</li>
                <li>无需注册</li>
              </ul>
            </div>

            <HeroStage />
          </div>
        </section>
      </div>

      <div className="ticker" aria-hidden="true">
        <div className="ticker-track">
          <TickerGroup />
          <TickerGroup />
        </div>
      </div>

      <main>
        <section className="section pets-section" id="pets" aria-labelledby="pets-title">
          <div className="container">
            <div className="section-head">
              <div>
                <span className="kicker">01 / 认识伙伴</span>
                <h2 id="pets-title">
                  三只住客，
                  <br />
                  <em>今天翻谁的牌？</em>
                </h2>
              </div>
              <p>
                橘团、闪送和闪闪鼠都住在安装包里。下面每一帧都来自应用里真正在跑的宠物包——不是概念图，也不是另画的。
              </p>
            </div>

            <PetTheatre />

            <p className="section-footnote">
              <SparkleIcon size={16} />
              <span>在应用里展开 HUD 控制中心，随时切换内置宠物，或者换上一只自己导入的。</span>
            </p>
          </div>
        </section>

        <section className="section play-section" id="play" aria-labelledby="play-title">
          <div className="container">
            <div className="section-head section-head-dark">
              <div>
                <span className="kicker kicker-light">02 / 桌面互动</span>
                <h2 id="play-title">
                  别客气，
                  <br />
                  <em>上手玩它。</em>
                </h2>
              </div>
              <p>
                鼠标停在宠物身上，滚动滚轮就能换工具；屏幕底部的 HUD 也随你点。四种互动，各有各的脾气。
              </p>
            </div>

            <div className="tool-grid">
              {TOOLS.map((tool) => (
                <article className={`tool-card tone-${tool.tone}`} key={tool.id}>
                  <div className="tool-top">
                    <span className="tool-num">{tool.number}</span>
                    <span className="tool-icon">
                      <img
                        src={tool.cursor}
                        alt=""
                        width={48}
                        height={48}
                        loading="lazy"
                        decoding="async"
                      />
                    </span>
                  </div>
                  <div className="tool-body">
                    <h3>{tool.name}</h3>
                    <p>{tool.copy}</p>
                  </div>
                  <span className="tool-tag">{tool.tag}</span>
                </article>
              ))}
            </div>

            <div className="hud-showcase">
              <div className="hud-copy">
                <span className="kicker kicker-light">HUD / 桌面遥控器</span>
                <h3>所有开关，都在屏幕底部。</h3>
                <p>
                  不用翻托盘，也不用记快捷键。点一下宠物名字或右侧的控制按钮，就能切换宠物与显示器、打开管理中心，或者退出房间和应用。
                </p>
                <ul>
                  <li>切换当前宠物与显示器</li>
                  <li>直达管理中心、设置与宠物包</li>
                  <li>查看版本、安装更新、退出房间或应用</li>
                </ul>
              </div>

              <div className="hud-demo" role="img" aria-label="HUD 示意图：屏幕底部居中的工具栏包含移动、弹弓、捶打、爱心四个工具，以及当前宠物橘团和控制中心按钮。">
                <div className="hud-demo-window" aria-hidden="true">
                  <div className="hud-demo-top">
                    <span className="window-dots">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>桌面底部</span>
                  </div>

                  <div className="hud-menu">
                    <div className="hud-menu-head">
                      <span>控制中心</span>
                      <small>橘团 · 在线</small>
                    </div>
                    <div className="hud-menu-row">
                      <span>当前宠物</span>
                      <strong>橘团</strong>
                    </div>
                    <div className="hud-menu-row">
                      <span>显示器</span>
                      <strong>1 号屏幕</strong>
                    </div>
                    <div className="hud-menu-grid">
                      <span>管理中心</span>
                      <span>设置</span>
                      <span>切换宠物</span>
                      <span>退出应用</span>
                    </div>
                  </div>

                  <div className="hud-bar hud-bar-demo">
                    <span className="hud-tools">
                      <span className="hud-btn is-active">
                        <img src="/cursors/pet-grab.png" alt="" width={16} height={16} />
                        移动
                      </span>
                      <span className="hud-btn">
                        <img src="/cursors/pet-slingshot.png" alt="" width={16} height={16} />
                        弹弓
                      </span>
                      <span className="hud-btn">
                        <img src="/cursors/pet-punch.png" alt="" width={16} height={16} />
                        捶打
                      </span>
                      <span className="hud-btn">
                        <img src="/cursors/pet-heart.png" alt="" width={16} height={16} />
                        爱心
                      </span>
                    </span>
                    <span className="hud-divider" />
                    <span className="hud-pet-name">
                      橘团 <i />
                    </span>
                    <span className="hud-cc">
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section visit-section" id="visit" aria-labelledby="visit-title">
          <div className="container visit-grid">
            <div className="visit-copy">
              <span className="kicker">03 / 朋友串门</span>
              <h2 id="visit-title">
                发个链接，
                <br />
                <em>把宠物送去串门。</em>
              </h2>
              <p>
                在应用里建个房间，把邀请链接发给朋友。对方点开链接，在 pethop 里确认加入——两只宠物就会出现在彼此的桌面上。不用配置端口，也不用人人都会折腾网络。
              </p>

              <ol className="flow-list">
                {FLOW_STEPS.map((step) => (
                  <li className="flow-step" key={step.number}>
                    <span className="flow-num">{step.number}</span>
                    <div>
                      <strong>{step.title}</strong>
                      <p>{step.copy}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <div className="visit-privacy">
                <span className="privacy-icon">
                  <ShieldIcon size={22} />
                </span>
                <div>
                  <strong>只串门，不串屏。</strong>
                  <p>
                    联机只同步宠物素材、动作、位置和互动指令，不会上传或分享你的桌面画面。密码房的密码由房主另行告知，只在应用里输入，不会写进邀请链接。
                  </p>
                </div>
              </div>

              <a className="text-link" href="#download">
                还没有安装？先下载 pethop <ArrowRightIcon size={15} />
              </a>
            </div>

            <div
              className="visit-board"
              role="img"
              aria-label="邀请页示意：一张写着“朋友邀请你来串门”的邀请卡片，链接指向 pet-hop.online/join 的房间地址；橘团在你的桌面，闪送在朋友的桌面，中间用路线相连。打开 pethop 后仍需手动确认，不会自动加入。"
            >
              <div className="visit-halo" aria-hidden="true" />
              <div className="invite-demo" aria-hidden="true">
                <div className="invite-demo-top">
                  <span className="invite-label">INVITE / 邀请链接</span>
                  <span className="invite-online">
                    <i />
                    可加入
                  </span>
                </div>
                <strong className="invite-heading">朋友邀请你来串门</strong>

                <div className="invite-url">
                  <span className="invite-url-icon">
                    <LinkIcon size={18} />
                  </span>
                  <span className="invite-url-text">
                    <small>pet-hop.online</small>
                    <strong>/join/room_••••••••</strong>
                  </span>
                </div>

                <div className="invite-demo-pets">
                  <div className="invite-pet">
                    <div className="mini-stage mini-stage-owl">
                      <SpritePet petId="orange-owl" actionId="idle" decorative />
                    </div>
                    <span>你的桌面</span>
                  </div>

                  <div className="invite-route">
                    <i />
                    <i />
                    <i />
                    <ArrowRightIcon size={19} />
                  </div>

                  <div className="invite-pet">
                    <div className="mini-stage mini-stage-penguin">
                      <SpritePet petId="delivery-penguin" actionId="walk" decorative />
                    </div>
                    <span>朋友的桌面</span>
                  </div>
                </div>

                <div className="invite-demo-foot">
                  <span>打开 pethop → 确认加入</span>
                  <small>不会自动加入</small>
                </div>
              </div>

              <div className="visit-note" aria-hidden="true">
                <ShieldIcon size={18} />
                <span>
                  只同步宠物素材
                  <br />
                  不传屏幕画面
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="section details-section" id="details" aria-labelledby="details-title">
          <div className="container">
            <div className="section-head">
              <div>
                <span className="kicker">04 / 小细节</span>
                <h2 id="details-title">
                  桌角虽小，
                  <br />
                  <em>讲究不少。</em>
                </h2>
              </div>
              <p>
                透明覆盖、多显示器、宠物包和自动更新——那些用起来顺手的地方，都藏在下面这些细节里。
              </p>
            </div>

            <div className="bento">
              <article className="bento-card bento-pets">
                <div className="bento-copy">
                  <span className="bento-label">自定义宠物 / .pethop</span>
                  <h3>
                    自带三只，
                    <br />
                    也能再领养更多。
                  </h3>
                  <p>
                    把 <code>.pethop</code>{" "}
                    宠物包拖进管理中心就能安装；拖到桌面上的宠物身上，它会当场换上。动作帧、方向和碰撞都跟着包走，旧版宠物包也继续兼容。
                  </p>
                </div>
                <div className="bento-pets-art" aria-hidden="true">
                  <span className="pack-chip">
                    <PackageIcon size={15} /> 拖入 .pethop
                  </span>
                  <div className="pet-slot slot-penguin">
                    <SpritePet petId="delivery-penguin" actionId="idle" decorative />
                  </div>
                  <div className="pet-slot slot-owl">
                    <SpritePet petId="orange-owl" actionId="idle" decorative />
                  </div>
                  <div className="pet-slot slot-mouse">
                    <SpritePet petId="sparkle-mouse" actionId="run" decorative />
                  </div>
                </div>
              </article>

              <article className="bento-card bento-clear">
                <span className="bento-icon">
                  <PointerIcon size={23} />
                </span>
                <h3>透明覆盖，不挡鼠标</h3>
                <p>
                  除了宠物本身，整层桌面都继续透传点击；鼠标移到宠物上才会接管。支持多显示器和系统缩放，每块屏幕都找得到自己的位置。
                </p>
              </article>

              <article className="bento-card bento-mood">
                <span className="bento-icon">
                  <SparkleIcon size={23} />
                </span>
                <h3>它有自己的小情绪</h3>
                <p>
                  发呆、散步、贴边、打盹、被弹飞、晕乎乎……状态和动画会自己切换。鼠标划过时，它还会切到开心的回应姿势，但不打断正在做的事。
                </p>
              </article>

              <article className="bento-card bento-update">
                <span className="bento-icon">
                  <RefreshIcon size={23} />
                </span>
                <h3>更新这件事，交给我们</h3>
                <p>
                  安装版会在启动后和运行期间定期检查更新。发现新版本时，本机宠物头顶会出现提示，由你确认后才开始下载；SHA-256 校验通过后自动静默安装并重启。
                </p>
              </article>

              <article className="bento-card bento-rooms">
                <span className="bento-icon">
                  <LinkIcon size={23} />
                </span>
                <h3>住得近？局域网也能串门</h3>
                <p>
                  同一局域网会自动发现附近设备，也可以手动输入地址连接；异地朋友就建个房间，发一条邀请链接。重连和退出房间都不用自己折腾。
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="section faq-section" id="faq" aria-labelledby="faq-title">
          <div className="container faq-grid">
            <div className="faq-intro">
              <span className="kicker">05 / 常见问题</span>
              <h2 id="faq-title">
                还有几个
                <br />
                <em>小问题？</em>
              </h2>
              <p>没找到答案的话，可以去 GitHub 仓库看看文档或提 Issue。</p>
              <a className="text-link" href={REPO_URL} target="_blank" rel="noreferrer">
                GitHub 仓库 <ArrowUpRightIcon size={15} />
              </a>
            </div>

            <div className="faq-list">
              {FAQS.map((faq, index) => (
                <details className="faq-item" key={faq.question} open={index === 0}>
                  <summary>
                    <span>{faq.question}</span>
                    <span className="faq-plus" aria-hidden="true">
                      <i />
                    </span>
                  </summary>
                  <div className="faq-answer">
                    <p>{faq.answer}</p>
                  </div>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="download-section" id="download" aria-labelledby="download-title">
          <div className="container">
            <div className="download-panel">
              <div className="download-copy">
                <span className="kicker">现在就开始</span>
                <h2 id="download-title">
                  桌面还空着一角，
                  <br />
                  <em>留给谁？</em>
                </h2>
                <p className="download-lede">免费下载 pethop，挑一只住进你的桌面。想要热闹，就再叫上朋友。</p>

                <DownloadChooser />

                <p className="download-foot">
                  下载链接会自动跳转到最新正式版本；安装包托管于 assets.pet-hop.online。
                </p>
              </div>

              <div className="download-art" aria-hidden="true">
                <span className="download-art-circle" />
                <SpritePet petId="orange-owl" actionId="idle" decorative />
                <span className="art-bubble bubble-heart">
                  <img src="/cursors/pet-heart.png" alt="" width={28} height={28} />
                </span>
                <span className="art-bubble bubble-sling">
                  <img src="/cursors/pet-slingshot.png" alt="" width={28} height={28} />
                </span>
                <span className="art-bubble bubble-punch">
                  <img src="/cursors/pet-punch.png" alt="" width={28} height={28} />
                </span>
                <span className="art-spark art-spark-a">✦</span>
                <span className="art-spark art-spark-b">✦</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-brand">
            <img src="/app-icon.png" alt="" width={40} height={40} loading="lazy" />
            <div>
              <strong>pethop</strong>
              <p>让宠物在桌面生活，也去朋友那里串门。</p>
            </div>
          </div>

          <nav className="footer-nav" aria-label="页脚导航">
            <a href="#pets">认识伙伴</a>
            <a href="#play">桌面互动</a>
            <a href="#visit">朋友串门</a>
            <a href="#faq">常见问题</a>
            <a href="#download">下载</a>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub ↗
            </a>
          </nav>

          <div className="footer-meta">
            <span>© 2026 pethop</span>
            <span>软件代码以 {LICENSE_NAME} 开源</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
