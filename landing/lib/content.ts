export type Tool = {
  id: "move" | "slingshot" | "punch" | "heart";
  number: string;
  name: string;
  tag: string;
  tone: "coral" | "butter" | "mint" | "lilac";
  cursor: string;
  copy: string;
};

export const TOOLS: Tool[] = [
  {
    id: "move",
    number: "01",
    name: "移动",
    tag: "按住拖动",
    tone: "coral",
    cursor: "/cursors/pet-grab.png",
    copy: "按住宠物就能拖着走，想放哪儿放哪儿。松手后它会自己站稳，再慢慢走回屏幕边缘，或者干脆贴在边上歇着。",
  },
  {
    id: "slingshot",
    number: "02",
    name: "弹弓",
    tag: "拉满松手",
    tone: "butter",
    cursor: "/cursors/pet-slingshot.png",
    copy: "按住宠物向后拉，松手发射。它会沿着弹道飞出去，撞到屏幕边缘还会反弹；等速度停下来，再自己走回出发的地方。",
  },
  {
    id: "punch",
    number: "03",
    name: "捶打",
    tag: "左键轻敲",
    tone: "mint",
    cursor: "/cursors/pet-punch.png",
    copy: "左键敲一下，把它水平锤开几步。短暂晕乎乎之后，它会晃晃脑袋，自己走回原来的位置。",
  },
  {
    id: "heart",
    number: "04",
    name: "爱心",
    tag: "左键送出",
    tone: "lilac",
    cursor: "/cursors/pet-heart.png",
    copy: "左键送出一颗爱心，它会用开心的动作回应你。房间里的朋友也一样收得到，远程宠物可以右键选择「送爱心」。",
  },
];

export type FlowStep = {
  number: string;
  title: string;
  copy: string;
};

export const FLOW_STEPS: FlowStep[] = [
  {
    number: "01",
    title: "创建房间",
    copy: "在应用的宠联网页点「创建房间」，需要的话给房间加个密码。",
  },
  {
    number: "02",
    title: "复制邀请链接",
    copy: "进入房间后复制邀请链接，把它发给想一起玩的朋友。",
  },
  {
    number: "03",
    title: "朋友打开链接",
    copy: "网页会尝试唤醒对方电脑上的 pethop；还没安装的话，页面上就能下载。",
  },
  {
    number: "04",
    title: "在应用里确认",
    copy: "确认后才会加入房间。密码房的密码由朋友另行告知，只在应用里输入。",
  },
];

export type Faq = {
  question: string;
  answer: string;
};

export const FAQS: Faq[] = [
  {
    question: "pethop 是什么？",
    answer:
      "一只住在桌面上的互动宠物。它运行在 Windows 10/11 与 macOS 上，待在透明的桌面层里：你可以拖动它、用弹弓把它弹出去、捶它一下或者送颗爱心；也能通过房间，让它去朋友的桌面上串门。",
  },
  {
    question: "怎么和朋友一起玩？",
    answer:
      "在应用里打开宠联网，创建房间（可以设置密码），再点「复制邀请链接」发给朋友。对方打开链接后，网页会尝试唤醒他电脑上的 pethop；还没安装的话，页面上就能下载。进入应用并确认后才会加入房间，应用不会替你自动加入。同一局域网内的设备也可以直接发现并连接。",
  },
  {
    question: "朋友会看到我的屏幕吗？",
    answer:
      "不会。联机只同步宠物素材、动作、位置和互动指令，不上传、也不共享你的桌面画面。",
  },
  {
    question: "需要注册账号吗？",
    answer:
      "不需要。当前版本使用本机生成的设备身份连接宠联网，打开就能用；它还不是正式的账号体系。",
  },
  {
    question: "可以换成自己的宠物吗？",
    answer:
      "可以。应用内置橘团、闪送和闪闪鼠；也可以从管理中心的「宠物包」页面导入 .pethop 宠物包，或者把包直接拖进窗口。安装后，在 HUD 的控制中心里就能随时切换。",
  },
  {
    question: "怎么更新？",
    answer:
      "Windows 和 macOS 安装版会在启动后以及持续运行期间定期检查新版本。发现更新后，本机宠物头顶会出现提示，由你确认后才开始下载；校验通过后自动静默安装并重启。也可以随时使用本页的下载按钮获取最新安装包。",
  },
  {
    question: "支持哪些系统？",
    answer:
      "Windows 10/11（x64）与 macOS，macOS 提供同时支持 Apple 芯片和 Intel 的通用安装包。暂不支持 Linux、手机或平板。",
  },
];
