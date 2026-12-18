import SpritePet from "./SpritePet";
import { ArrowUpRightIcon, LinkIcon } from "./icons";

/**
 * Hero illustration. It is one labelled image for assistive tech; every piece
 * inside is decorative and uses the real built-in pet sprite sheets.
 */
export default function HeroStage() {
  return (
    <div
      className="hero-stage"
      role="img"
      aria-label="pethop 桌宠示意：橘团在你的桌面上发呆，底部有 HUD 工具栏；闪闪鼠正在朋友的桌面上奔跑，一张房间邀请已经送达，闪送显示已送达。"
    >
      <span className="stage-ring ring-one" aria-hidden="true" />
      <span className="stage-ring ring-two" aria-hidden="true" />

      <div className="window window-main" aria-hidden="true">
        <div className="window-bar">
          <span className="window-dots">
            <i />
            <i />
            <i />
          </span>
          <span>你的桌面</span>
        </div>
        <div className="window-body">
          <SpritePet petId="orange-owl" actionId="idle" decorative />
          <span className="speech-bubble">我在这儿。</span>
          <div className="hud-mock">
            <span className="hud-tool is-active">移动</span>
            <span className="hud-tool">弹弓</span>
            <span className="hud-tool">捶打</span>
            <span className="hud-tool">爱心</span>
            <span className="hud-divider" />
            <span className="hud-name">橘团</span>
            <span className="hud-cc">
              <i />
              <i />
              <i />
            </span>
          </div>
        </div>
      </div>

      <div className="window window-friend" aria-hidden="true">
        <div className="window-bar">
          <span className="window-dots">
            <i />
            <i />
            <i />
          </span>
          <span>朋友的桌面</span>
        </div>
        <div className="window-body">
          <SpritePet petId="sparkle-mouse" actionId="run" decorative />
          <span className="friend-tag">正在冲刺</span>
        </div>
      </div>

      <div className="float-card invite-toast" aria-hidden="true">
        <span className="toast-icon">
          <LinkIcon size={20} />
        </span>
        <span className="toast-copy">
          <small>房间邀请</small>
          <strong>来我的桌面串门</strong>
        </span>
        <span className="toast-go">
          <ArrowUpRightIcon size={17} />
        </span>
      </div>

      <div className="float-card pet-chip" aria-hidden="true">
        <span className="chip-pet-box">
          <SpritePet petId="delivery-penguin" actionId="idle" decorative />
        </span>
        <span className="chip-copy">
          <strong>闪送</strong>
          <small>
            <i />
            已送达
          </small>
        </span>
      </div>

      <span className="hero-spark spark-a" aria-hidden="true">
        ✦
      </span>
      <span className="hero-spark spark-b" aria-hidden="true">
        ✦
      </span>
      <span className="hero-spark spark-c" aria-hidden="true">
        +
      </span>
    </div>
  );
}
