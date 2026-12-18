/* eslint-disable @next/next/no-img-element */

import { FinalDownloadActions, HeroDownloadActions } from "./download-actions";

const games = [
  { number: "01", title: "弹弓互动", copy: "拉开、瞄准、松手。看它弹出去，再自己蹦回来。", mark: "↗", tone: "coral" },
  { number: "02", title: "桌面跑酷", copy: "和朋友一起跳过障碍，在桌面上来一场小冒险。", mark: "→", tone: "butter" },
  { number: "03", title: "滑雪冒险", copy: "换个场景，沿着雪坡出发，看看谁能滑得更远。", mark: "↘", tone: "lilac" },
];

export default function Home() {
  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="pet-hop 首页">
          <img src="/orange-owl-current.webp" alt="" width={38} height={38} />
          <span>pet-hop</span>
        </a>
        <nav aria-label="主要导航">
          <a href="#personality">它会做什么</a>
          <a href="#pets">认识伙伴</a>
          <a href="#games">一起玩</a>
          <a href="#network">朋友串门</a>
        </nav>
        <a className="header-cta" href="#download">下载体验 <span>↗</span></a>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <span className="eyebrow"><i /> 可以联机的桌面宠物</span>
          <h1>给桌面，<br />添个<span>小伙伴。</span></h1>
          <p>它会陪你发呆、到处乱跑，<br />还会顺着邀请，去朋友的桌面串门。</p>
          <HeroDownloadActions />
          <span className="hero-compat">支持 macOS 与 Windows · 免费下载</span>
        </div>
        <div className="hero-visual" aria-label="宠物在你和朋友的桌面间串门的场景示意">
          <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
          <div className="preview-window window-self">
            <div className="preview-bar"><span className="preview-dots"><i /><i /><i /></span><span>我的桌面</span></div>
            <div className="preview-body"><img src="/orange-owl-current.webp" alt="当前版本的橘团" width={260} height={260} /><span className="speech-bubble">今天也要一起玩！</span></div>
          </div>
          <div className="visit-path" aria-hidden="true">········ <span>↗</span></div>
          <div className="preview-window window-friend">
            <div className="preview-bar"><span className="preview-dots"><i /><i /><i /></span><span>朋友的桌面</span></div>
            <div className="preview-body"><div className="invite-symbol">↗</div><span className="friend-invite">邀请朋友来串门</span></div>
          </div>
          <div className="hero-sticker">✳<span>不止是桌面挂件</span></div>
        </div>
      </section>

      <div className="promise-strip" aria-label="pet-hop 产品愿景"><span>有个性</span><b>✦</b><span>能互动</span><b>✦</b><span>可串门</span><b>✦</b><span>一起玩</span></div>

      <section className="personality-section" id="personality">
        <div className="section-intro"><span className="section-index">01 / 认识它</span><h2>你的宠物，<br /><em>活在桌面上</em></h2><p>它不只会待在屏幕角落。好奇时靠近你，困了会自己睡觉；你伸手互动，它也会给你回应。</p></div>
        <div className="personality-stage" aria-label="宠物个性与状态示意"><span className="stage-note note-curious">好奇地靠近 ↗</span><span className="stage-note note-sleepy">偶尔打个盹 zZ</span><div className="personality-blob" /><div className="state-poster"><span>STATE / 01</span><strong>它有自己的<br />小情绪。</strong><i>☺</i></div><span className="stage-caption">好奇 / 玩耍 / 休息 / 回应</span></div>
        <div className="personality-facts"><div><strong>会观察</strong><span>好奇地靠近、探索桌面</span></div><div><strong>会回应</strong><span>爱心、喂食和互动都有反应</span></div><div><strong>会休息</strong><span>玩累了，就安心睡一会儿</span></div></div>
      </section>

      <section className="pets-section" id="pets"><div className="section-heading"><div><span className="section-index">02 / 认识伙伴</span><h2>先认识<br />橘团。</h2></div><p>当前版本的正式主角。它会在你的桌面上走动、停留、回应，也会跟着你进入游戏。</p></div><div className="pet-spotlight"><div className="spotlight-picture"><span>MEET ORANGE OWL</span><img src="/orange-owl-current.webp" alt="当前宠物包中的橘团" width={440} height={440} /></div><div className="spotlight-copy"><span className="spotlight-tag">OFFICIAL PET / 01</span><h3>橘团</h3><p>用当前宠物包里的真实动画素材展示。不是概念图，也不是另画的一只。</p><div><span>会走动</span><span>会休息</span><span>会互动</span></div></div></div></section>

      <section className="games-section" id="games"><div className="section-heading"><div><span className="section-index">03 / 一起玩</span><h2>桌面也是<br />游乐场。</h2></div><p>桌面也是宠物们的游乐场，和朋友们一起分个高下吧。</p></div><div className="game-grid">{games.map((game) => <article className={`game-card ${game.tone}`} key={game.number}><span className="game-number">{game.number} / PLAY</span><span className="game-mark" aria-hidden="true">{game.mark}</span><div><h3>{game.title}</h3><p>{game.copy}</p></div></article>)}</div></section>

      <section className="network-section" id="network"><div className="network-copy"><span className="section-index">04 / 朋友串门</span><h2>你的宠物，<br />也有自己的<br /><em>朋友圈。</em></h2><p>建个房间，发出邀请。宠物会带着自己的样子和动作出现在朋友桌面。你们可以打招呼、送爱心，也能一起玩小游戏。</p><div className="privacy-note"><span>✳</span><strong>只分享宠物，不分享桌面画面。</strong></div></div><div className="network-art" aria-label="本机与朋友的宠物联机示意"><div className="network-card local"><span>你的桌面</span><strong>01</strong><small>宠物已就位</small></div><div className="network-link">↔<small>CONNECTED</small></div><div className="network-card remote"><span>朋友的桌面</span><strong>02</strong><small>邀请已送达</small></div></div></section>

      <section className="final-cta" id="download"><div className="cta-art"><span>LET&apos;S PLAY.</span></div><div className="cta-copy"><span className="section-index">现在就开始</span><h2>领养你的<br />桌面宠物吧。</h2><FinalDownloadActions /></div></section>

      <footer><a className="brand" href="#top"><img src="/orange-owl-current.webp" alt="" width={36} height={36} /><span>pet-hop</span></a><p>让宠物在桌面生活，也去朋友那里串门。</p><div><a href="#download">下载 ↗</a><span>© 2026 pet-hop</span></div></footer>
    </main>
  );
}
