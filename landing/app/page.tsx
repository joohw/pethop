import Image from "next/image";

const states = [
  "等待装填",
  "向上瞄准",
  "左侧上升",
  "右侧下落",
  "碰撞反弹",
  "落地缓冲",
  "原地待机",
  "左右爬行",
];

const features = [
  {
    number: "01",
    label: "弹射物理",
    title: "拖住，瞄准，松手。",
    copy: "一只弹弓，一条预测轨迹，再加一点随机技能。火箭冲刺、超级弹跳、低重力和混沌旋风，每次出发都不一样。",
  },
  {
    number: "02",
    label: "有限状态机",
    title: "不是贴纸，是会生活的角色。",
    copy: "从装填、瞄准到飞行、碰撞、落地和爬行，清晰的状态让宠物对每一次拖拽和撞击都有自然回应。",
  },
  {
    number: "03",
    label: "跨屏移动",
    title: "桌面边界就是游乐场。",
    copy: "支持 Windows 与 macOS，宠物和发射器都能跨显示器移动。它会撞向屏幕边缘，也会在停下后自己散步。",
  },
];

const pets = [
  {
    name: "熊猫团子",
    type: "透明 PNG",
    image: "/panda.png",
    tone: "panda",
  },
  {
    name: "仰头银渐层",
    type: "照片宠物包",
    image: "/silver-cat.png",
    tone: "cat",
  },
  {
    name: "圆灵团团",
    type: "自定义角色",
    image: "/round-ghost.png",
    tone: "ghost",
  },
];

export default function Home() {
  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="怒鸟桌宠首页">
          <span className="brand-mark">
            <Image src="/owl.png" alt="" width={34} height={34} priority />
          </span>
          <span>怒鸟桌宠</span>
          <span className="version">2.0</span>
        </a>
        <nav aria-label="主要导航">
          <a href="#features">玩法</a>
          <a href="#pets">宠物包</a>
          <a href="#network">桌宠网络</a>
        </nav>
        <a
          className="header-cta"
          href="https://github.com/joohw/pethop"
          target="_blank"
          rel="noreferrer"
        >
          GitHub <span>↗</span>
        </a>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="live-dot" />
            Windows · macOS · 多显示器
          </div>
          <h1>
            把你的宠物，
            <br />
            <em>弹进桌面里。</em>
          </h1>
          <p>
            一款有真实物理、有脾气、还能串门的桌面宠物。
            <br />
            拖住它，拉开弹弓，然后松手。
          </p>
          <div className="hero-actions">
            <a
              className="button primary"
              href="https://github.com/joohw/pethop"
              target="_blank"
              rel="noreferrer"
            >
              获取桌宠 <span>↗</span>
            </a>
            <a className="button text-button" href="#how">
              看它怎么玩 <span>↓</span>
            </a>
          </div>
          <div className="mini-proof">
            <span>开源</span>
            <span>本地运行</span>
            <span>无需账号</span>
          </div>
        </div>

        <div className="hero-stage" aria-label="桌宠弹射玩法示意">
          <div className="stage-glow" />
          <div className="desktop-window">
            <div className="window-bar">
              <div className="window-dots">
                <i />
                <i />
                <i />
              </div>
              <span>MY DESKTOP / PET MODE</span>
              <span className="window-status">● ACTIVE</span>
            </div>
            <div className="desktop-surface">
              <div className="grid-lines" />
              <div className="hint-card">
                <span>当前技能</span>
                <strong>超级弹跳</strong>
              </div>
              <div className="state-chip">瞄准右侧</div>
              <div className="trajectory" aria-hidden="true">
                {Array.from({ length: 8 }).map((_, index) => (
                  <i key={index} />
                ))}
              </div>
              <div className="slingshot" aria-hidden="true">
                <i className="fork left" />
                <i className="fork right" />
                <i className="stem" />
                <i className="band" />
              </div>
              <div className="hero-pet">
                <div className="pet-ring" />
                <Image
                  src="/owl.png"
                  alt="愤怒小橙鸟桌宠"
                  width={240}
                  height={240}
                  priority
                />
              </div>
              <div className="cursor-hand">☝</div>
              <div className="surface-caption">
                <span>按住拖拽</span>
                <i />
                <span>松开发射</span>
              </div>
            </div>
          </div>
          <div className="floating-note note-one">
            <span>↗</span>
            跨屏飞行
          </div>
          <div className="floating-note note-two">
            <span>✦</span>
            随机技能
          </div>
        </div>
      </section>

      <div className="ticker" aria-hidden="true">
        <div>
          <span>DRAG</span><i>✦</i><span>AIM</span><i>✦</i>
          <span>LAUNCH</span><i>✦</i><span>BOUNCE</span><i>✦</i>
          <span>WALK</span><i>✦</i><span>DRAG</span><i>✦</i>
          <span>AIM</span><i>✦</i><span>LAUNCH</span>
        </div>
      </div>

      <section className="section features-section" id="features">
        <div className="section-heading split-heading">
          <div>
            <span className="section-index">01 / PLAY</span>
            <h2>桌面，从此有点失控。</h2>
          </div>
          <p>
            它不是永远贴在屏幕角落的小挂件。每次移动都有速度，每次落地都有重量。
          </p>
        </div>
        <div className="feature-grid">
          {features.map((feature) => (
            <article className="feature-card" key={feature.number}>
              <div className="feature-top">
                <span>{feature.number}</span>
                <span>{feature.label}</span>
              </div>
              <div className={`feature-visual visual-${feature.number}`}>
                {feature.number === "01" && (
                  <>
                    <div className="mini-orbit" />
                    <Image src="/owl.png" alt="" width={112} height={112} />
                    <span className="speed-line line-a" />
                    <span className="speed-line line-b" />
                    <span className="speed-line line-c" />
                  </>
                )}
                {feature.number === "02" && (
                  <div className="state-orbit">
                    <strong>IDLE</strong>
                    <span>FLY</span>
                    <span>WALK</span>
                    <span>HIT</span>
                  </div>
                )}
                {feature.number === "03" && (
                  <div className="screens">
                    <div><Image src="/owl.png" alt="" width={56} height={56} /></div>
                    <div><Image src="/owl.png" alt="" width={56} height={56} /></div>
                    <i>→</i>
                  </div>
                )}
              </div>
              <h3>{feature.title}</h3>
              <p>{feature.copy}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section pets-section" id="pets">
        <div className="pets-intro">
          <span className="section-index light">02 / YOUR PET</span>
          <h2>
            不止一只鸟。
            <br />
            <em>谁都能住进来。</em>
          </h2>
          <p>
            选择一张透明图片，或者创建一个 `.pet.json` 宠物包。
            名字、形象和状态都由你决定。
          </p>
          <div className="format-row">
            <span>PNG</span>
            <span>JPEG</span>
            <span>WEBP</span>
            <span>.PET.JSON</span>
          </div>
        </div>
        <div className="pet-gallery">
          {pets.map((pet, index) => (
            <article className={`pet-card ${pet.tone}`} key={pet.name}>
              <div className="pet-card-meta">
                <span>0{index + 1}</span>
                <span>{pet.type}</span>
              </div>
              <div className="pet-image-wrap">
                <div className="pet-halo" />
                <Image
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

      <section className="section machine-section">
        <div className="machine-copy">
          <span className="section-index">03 / ALIVE</span>
          <h2>每个动作，都有来由。</h2>
          <p>
            显式有限状态机驱动角色的方向、翻转、旋转、挤压和弹跳姿态。
            从被抓住到重新落地，每一步都清楚、可预测，也方便扩展。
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
        <div className="machine-visual" aria-label="宠物状态流转示意">
          <div className="machine-grid" />
          <div className="machine-node node-main">
            <Image src="/owl.png" alt="" width={118} height={118} />
            <span>当前状态</span>
            <strong>FLY_RISE_RIGHT</strong>
          </div>
          <div className="machine-node node-a">
            <span>01</span><strong>AIM</strong>
          </div>
          <div className="machine-node node-b">
            <span>02</span><strong>IMPACT</strong>
          </div>
          <div className="machine-node node-c">
            <span>03</span><strong>LANDING</strong>
          </div>
          <div className="machine-node node-d">
            <span>04</span><strong>WALK</strong>
          </div>
          <div className="connector connector-a" />
          <div className="connector connector-b" />
          <div className="connector connector-c" />
          <div className="connector connector-d" />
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
              <Image src="/owl.png" alt="" width={82} height={82} />
              <span>你</span>
            </div>
            <div className="radar-pet pet-remote">
              <Image src="/panda.png" alt="" width={74} height={74} />
              <span>朋友</span>
            </div>
            <i className="signal signal-a" />
            <i className="signal signal-b" />
          </div>
        </div>
        <div className="network-copy">
          <span className="section-index light">04 / PET NETWORK</span>
          <h2>让宠物去朋友桌面串门。</h2>
          <p>
            在同一局域网内连接另一台电脑。宠物会带着自己的形象和状态出现，
            还能碰撞、被锤一下，或者收到一颗爱心。
          </p>
          <ul>
            <li><span>01</span>只同步宠物素材与动作状态</li>
            <li><span>02</span>不会传输桌面画面或窗口内容</li>
            <li><span>03</span>自己的宠物，只有自己能拖动</li>
          </ul>
        </div>
      </section>

      <section className="section how-section" id="how">
        <div className="section-heading centered">
          <span className="section-index">05 / START</span>
          <h2>三步，放它出来。</h2>
        </div>
        <div className="steps">
          <article>
            <span>01</span>
            <div className="step-icon">↓</div>
            <h3>下载并运行</h3>
            <p>获取适用于 Windows 或 macOS 的桌面版本。</p>
          </article>
          <article>
            <span>02</span>
            <div className="step-icon">◎</div>
            <h3>挑选宠物</h3>
            <p>使用默认小橙鸟，或从托盘菜单导入自己的图片。</p>
          </article>
          <article>
            <span>03</span>
            <div className="step-icon">↗</div>
            <h3>拉开弹弓</h3>
            <p>拖住宠物向后拉，选择方向，松手发射。</p>
          </article>
        </div>
      </section>

      <section className="final-cta">
        <div className="cta-orbit orbit-one" />
        <div className="cta-orbit orbit-two" />
        <Image src="/owl.png" alt="" width={170} height={170} />
        <span className="section-index light">READY TO LAUNCH?</span>
        <h2>你的桌面，缺一只会飞的宠物。</h2>
        <p>开源、本地运行。现在就把它弹出去。</p>
        <a
          className="button primary large"
          href="https://github.com/joohw/pethop"
          target="_blank"
          rel="noreferrer"
        >
          在 GitHub 获取 <span>↗</span>
        </a>
      </section>

      <footer>
        <a className="brand footer-brand" href="#top">
          <span className="brand-mark">
            <Image src="/owl.png" alt="" width={30} height={30} />
          </span>
          <span>怒鸟桌宠</span>
        </a>
        <p>把一点失控，留在桌面上。</p>
        <div>
          <a
            href="https://github.com/joohw/pethop"
            target="_blank"
            rel="noreferrer"
          >
            GitHub
          </a>
          <span>© 2026</span>
        </div>
      </footer>
    </main>
  );
}
