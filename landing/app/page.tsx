import type { Metadata } from "next";
import { DownloadChooser } from "../components/DownloadChooser";
import PetTheatre from "../components/PetTheatre";
import { FAQS } from "../lib/content";
import { REPO_URL, LICENSE_NAME } from "../lib/site";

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

export default function Home() {
  return (
    <main className="home">
      <section className="intro" aria-labelledby="title">
        <div>
          <p className="wordmark">pethop</p>
          <h1 id="title">养一只会串门的桌宠</h1>
          <p className="lede">它会沿着屏幕边缘散步，困了就趴下来打个盹。发个邀请链接，还能让它去朋友的桌面玩。</p>
          <DownloadChooser />
        </div>
        <PetTheatre />
      </section>
      <section className="guide" aria-label="玩法">
        <article id="play">
          <h2>陪它玩一会儿</h2>
          <p>从屏幕底部的工具栏选一个道具。拖着它换个地方，拉开弹弓把它弹出去，或者送一颗爱心，看看它怎么回应。</p>
        </article>
        <article id="visit">
          <h2>邀请朋友来串门</h2>
          <p>打开「宠联网」，创建房间，复制邀请链接发给朋友。朋友在应用里确认加入后，两只宠物就能在同一张桌面上见面。</p>
        </article>
      </section>
      <section id="faq" className="questions">
        <h2>常见问题</h2>
        <div>
          {FAQS.map(({ question, answer }) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
      <footer><span>pethop</span><a href={REPO_URL}>GitHub</a><a href={REPO_URL + "/blob/main/LICENSE"}>{LICENSE_NAME}</a></footer>
    </main>
  );
}
