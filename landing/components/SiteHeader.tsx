import { ArrowUpRightIcon } from "./icons";

export default function SiteHeader() {
  return (
    <header className="site-header">
      <a className="brand" href="#top" aria-label="pethop 首页">
        <img src="/app-icon.png" alt="" width={40} height={40} />
        <span>pethop</span>
      </a>

      <nav className="site-nav" aria-label="主要导航">
        <a href="#pets">认识伙伴</a>
        <a href="#play">桌面互动</a>
        <a href="#visit">朋友串门</a>
        <a href="#faq">常见问题</a>
      </nav>

      <a className="header-cta" href="#download">
        下载体验 <ArrowUpRightIcon size={16} />
      </a>
    </header>
  );
}
