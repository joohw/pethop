/* eslint-disable @next/next/no-img-element */

import { FinalDownloadActions, HeroDownloadActions } from "./download-actions";

const games = [
  {
    number: "01",
    title: "弹弓互动",
    copy: "拖拽宠物、调整方向，再松手发射。角色的动作、碰撞和落地反应都会进入玩法。",
    visual: "physics",
  },
  {
    number: "02",
    title: "桌面跑酷",
    copy: "让自己的宠物跳过障碍、收集物品。小游戏沿用同一套角色形象与动画状态。",
    visual: "states",
  },
  {
    number: "03",
    title: "滑雪冒险",
    copy: "把桌面变成雪坡，也可以继续扩展新的场景、规则和互动方式。",
    visual: "games",
  },
];

const states = [
  "好奇时主动靠近",
  "兴奋时跑来跑去",
  "困了会自己睡觉",
  "被抓起来会挣扎",
  "撞到边缘会闹脾气",
  "收到爱心会回应",
  "不同互动有不同反应",
  "记住自己的当前状态",
];

const pets = [
  {
    name: "橘团",
    image: "/owl.png",
    tone: "owl",
  },
  {
    name: "卡皮巴拉",
    image: "/capybara.webp",
    tone: "capybara",
  },
  {
    name: "闪送",
    image: "/delivery-penguin.webp",
    tone: "penguin",
  },
  {
    name: "烟花兔",
    image: "/firework-rabbit.webp",
    tone: "rabbit",
  },
];

export default function Home() {
  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="pet-hop 首页">
          <span className="brand-mark">
            <img src="/app-icon.png" alt="" width={42} height={42} />
          </span>
          <span>pet-hop</span>
        </a>
        <nav aria-label="主要导航">
          <a href="#personality">个性脾气</a>
          <a href="#pets">内置宠物</a>
          <a href="#games">互动小游戏</a>
          <a href="#network">朋友连线</a>
        </nav>
        <a className="header-cta" href="#download">
          下载体验 <span>↓</span>
        </a>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <h1>
            可以联机的
            <br />
            <em>桌面宠物</em>
          </h1>
          <p>
            它会在桌面生活、陪你玩，
            <br />
            也会顺着一张邀请，跑去朋友那里串门。
          </p>
          <HeroDownloadActions />
        </div>

        <div className="hero-stage" aria-label="pet-hop 宠物去朋友桌面串门的场景示意">
          <div className="stage-glow" />
          <div className="desktop-window">
            <div className="window-bar">
              <div className="window-dots">
                <i />
                <i />
                <i />
              </div>
              <span className="window-status">● CONNECTED</span>
            </div>
            <div className="desktop-surface visit-surface">
              <div className="grid-lines" />
              <div className="visit-screen visit-screen-home">
                <span className="screen-owner">你的桌面</span>
                <img src="/owl.png" alt="你的 pet-hop 宠物" width={150} height={150} />
              </div>
              <div className="visit-screen visit-screen-friend">
                <span className="screen-owner">朋友的桌面</span>
                <img src="/delivery-penguin.webp" alt="朋友的内置宠物闪送" width={150} height={150} />
              </div>
            </div>
          </div>
          <div className="floating-note note-one">
            <span>✓</span>
            分享你的宠物
          </div>
          <div className="floating-note note-two">
            <span>✦</span>
            和朋友一起玩
          </div>
        </div>
      </section>

      <div className="release-strip" aria-label="pet-hop 产品愿景">
        <span className="release-label">PET-HOP VISION</span>
        <strong>LIVE · VISIT · PLAY</strong>
        <span>在桌面生活</span>
        <span className="release-divider" />
        <span>去朋友那里串门</span>
      </div>

      <section className="section machine-section" id="personality">
        <div className="machine-copy">
          <h2>
            你的宠物，
            <br />
            活在桌面上
          </h2>
          <p>
            一只有个性、有脾气的桌面宠物。
            好奇时靠近你，兴奋时到处跑，困了自己睡觉，被抓起来还会挣扎。
          </p>
          <div className="state-list">
            {states.map((state, index) => (
              <span key={state}>
                <i>{String(index + 1).padStart(2, "0")}</i>
                {state}
              </span>
            ))}
          </div>
        </div>
        <div className="machine-visual" aria-label="pet-hop 宠物个性与状态示意">
          <div className="machine-grid" />
          <div className="machine-node node-main">
            <img src="/owl.png" alt="" width={118} height={118} />
            <span>此刻心情</span>
            <strong>READY TO PLAY</strong>
          </div>
          <div className="machine-node node-a">
            <span>01</span><strong>CURIOUS</strong>
          </div>
          <div className="machine-node node-b">
            <span>02</span><strong>EXCITED</strong>
          </div>
          <div className="machine-node node-c">
            <span>03</span><strong>SLEEPY</strong>
          </div>
          <div className="machine-node node-d">
            <span>04</span><strong>PLAYFUL</strong>
          </div>
          <div className="connector connector-a" />
          <div className="connector connector-b" />
          <div className="connector connector-c" />
          <div className="connector connector-d" />
        </div>
      </section>

      <section className="section pets-section" id="pets">
        <div className="pets-intro">
          <h2>内置宠物角色</h2>
          <p>
            从橘团、卡皮巴拉、闪送到烟花兔，选择喜欢的伙伴在你的桌面玩耍吧。
          </p>
        </div>
        <div className="pet-gallery">
          {pets.map((pet, index) => (
            <article className={`pet-card ${pet.tone}`} key={pet.name}>
              <div className="pet-card-meta">
                <span>0{index + 1}</span>
              </div>
              <div className="pet-image-wrap">
                <div className="pet-halo" />
                <img
                  src={pet.image}
                  alt={pet.name}
                  width={360}
                  height={360}
                />
              </div>
              <h3>{pet.name}</h3>
            </article>
          ))}
        </div>
      </section>

      <section className="section features-section" id="games">
        <div className="section-heading">哦高
          <h2>互动小游戏</h2>
          <p>
            桌面也是宠物们的游乐场，和朋友们一起分个高下吧。
          </p>
        </div>
        <div className="feature-grid">
          {games.map((game) => (
            <article className="feature-card" key={game.number}>
              <div className={`feature-visual visual-${game.number}`}>
                {game.visual === "physics" && (
                  <>
                    <div className="mini-orbit" />
                    <img src="/owl.png" alt="" width={112} height={112} />
                    <span className="speed-line line-a" />
                    <span className="speed-line line-b" />
                    <span className="speed-line line-c" />
                  </>
                )}
                {game.visual === "states" && (
                  <div className="state-orbit">
                    <strong>RUN</strong>
                    <span>JUMP</span>
                    <span>HIT</span>
                    <span>SCORE</span>
                  </div>
                )}
                {game.visual === "games" && (
                  <div className="game-stack" aria-hidden="true">
                    <span>TURN</span>
                    <span>BOOST</span>
                    <span>FINISH</span>
                  </div>
                )}
              </div>
              <h3>{game.title}</h3>
              <p>{game.copy}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section network-section" id="network">
        <div className="network-visual">
          <div className="radar">
            <div className="radar-ring ring-one" />
            <div className="radar-ring ring-two" />
            <div className="radar-ring ring-three" />
            <div className="radar-line" />
            <div className="radar-pet pet-local">
              <img src="/owl.png" alt="" width={82} height={82} />
              <span>本机</span>
            </div>
            <div className="radar-pet pet-remote">
              <img src="/firework-rabbit.webp" alt="" width={74} height={74} />
              <span>朋友</span>
            </div>
            <i className="signal signal-a" />
            <i className="signal signal-b" />
          </div>
        </div>
        <div className="network-copy">
          <h2>和朋友连线</h2>
          <p>
            建一个房间、发出邀请，你的宠物就能带着自己的形象和动作出现在朋友桌面。
            只分享宠物，不分享你的桌面画面。
          </p>
          <ul>
            <li><span>01</span>碰个头、送爱心，或一起进入小游戏</li>
            <li><span>02</span>只传递宠物素材与动作，不会看到你的桌面内容</li>
            <li><span>03</span>宠物始终属于主人，别人不能擅自拖走它</li>
          </ul>
        </div>
      </section>

      <section className="final-cta" id="download">
        <h2>领养你的桌面宠物吧</h2>
        <FinalDownloadActions />
      </section>

      <footer>
        <a className="brand footer-brand" href="#top">
          <span className="brand-mark">
            <img src="/app-icon.png" alt="" width={36} height={36} />
          </span>
          <span>pet-hop</span>
        </a>
        <p>让宠物在桌面生活，也去朋友那里串门。</p>
        <div>
          <a href="#download">下载</a>
          <span>© 2026</span>
        </div>
      </footer>
    </main>
  );
}
