import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(ROOT, "..");

const workerUrl = pathToFileURL(path.join(ROOT, "dist/server/index.js"));
workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
const { default: worker } = await import(workerUrl.href);

const ctx = { waitUntil() {}, passThroughOnException() {} };

function createEnv() {
  return {
    ASSETS: {
      fetch: async () => new Response("Not found", { status: 404 }),
    },
  };
}

async function request(pathname, init = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("accept")) headers.set("accept", "text/html");
  return worker.fetch(
    new Request(`http://localhost:3000${pathname}`, { ...init, headers }),
    createEnv(),
    ctx,
  );
}

async function render(pathname) {
  const response = await request(pathname);
  assert.equal(
    response.headers.get("x-pethop-deployment"),
    "cloudflare-worker-v1",
  );
  return response;
}

/** Markup a visitor can actually read: no scripts, styles or RSC payloads. */
function visibleMarkup(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");
}

function hrefs(html) {
  return [...html.matchAll(/\shref="([^"]*)"/gi)].map((match) => match[1].replaceAll("&amp;", "&"));
}

function robotsMetaTags(html) {
  return [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map((match) => match[0])
    .filter((tag) => /\bname="robots"/i.test(tag));
}

const roomId = "room_0123456789abcdefghij";

test("server-renders the pethop home page with current product capabilities", async () => {
  const response = await render("/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  const visible = visibleMarkup(html);

  assert.match(html, /<html lang="zh-CN">/i);
  assert.match(html, /<title>pethop \| 可以联机的桌面宠物<\/title>/i);

  // Hero and primary navigation
  assert.match(visible, /可以联机的桌面宠物/);
  assert.match(visible, /把桌面，/);
  assert.match(visible, /会串门/);
  assert.match(visible, /下载 Windows 版/);
  assert.match(visible, /其他系统/);
  for (const id of ["pets", "play", "visit", "faq", "download"]) {
    assert.match(visible, new RegExp(`id="${id}"`), `missing section #${id}`);
  }

  // Download entry points: stable same-origin routes, both platforms
  assert.ok(hrefs(html).includes("/download/windows"));
  assert.ok(hrefs(html).includes("/download/macos"));
  assert.match(visible, /Windows 10 \/ 11 · x64 安装包/);
  assert.match(visible, /Apple 芯片与 Intel 通用安装包/);

  // Built-in pets from the real packages
  for (const name of ["橘团", "闪闪鼠", "闪送"]) {
    assert.match(visible, new RegExp(name));
  }
  assert.match(visible, /实机帧动画/);
  assert.match(visible, /点上面的按钮逗逗它/);
  assert.match(html, /--pet-sheet:url\(\/pets\/orange-owl\/idle\.webp\)/);

  // Four desktop tools and their real cursor art
  for (const tool of ["移动", "弹弓", "捶打", "爱心"]) {
    assert.match(visible, new RegExp(tool));
  }
  for (const cursor of ["pet-grab", "pet-slingshot", "pet-punch", "pet-heart"]) {
    assert.ok(html.includes(`/cursors/${cursor}.png`), `missing cursor art ${cursor}`);
  }

  // HUD is presented as the bottom toolbar / control center, not a tray
  assert.match(visible, /HUD/);
  assert.match(visible, /所有开关，都在屏幕底部/);
  assert.match(visible, /切换当前宠物与显示器/);

  // Friend visit flow and privacy framing
  assert.match(visible, /发个链接，/);
  assert.match(visible, /把宠物送去串门/);
  assert.match(visible, /只串门，不串屏/);
  assert.match(visible, /不会上传或分享你的桌面画面/);
  assert.match(visible, /不会自动加入/);
  assert.match(visible, /创建房间/);
  assert.match(visible, /复制邀请链接/);
  assert.match(visible, /在应用里确认/);

  // Details and FAQ
  assert.match(visible, /\.pethop/);
  assert.match(visible, /拖拽、用弹弓弹射、捶打和送爱心/);
  assert.equal((visible.match(/<details class="faq-item"/g) ?? []).length, 7);
  assert.match(visible, /不需要。当前版本使用本机生成的设备身份/);
  assert.match(visible, /不会。联机只同步宠物素材/);

  // Removed features and stale artwork must not come back
  assert.doesNotMatch(visible, /小游戏|桌面跑酷|滑雪冒险|跳跃模式/);
  assert.doesNotMatch(visible, /系统托盘|托盘菜单/);
  assert.doesNotMatch(visible, /orange-owl-current|capybara|firework-rabbit|delivery-penguin\.webp/);
  assert.doesNotMatch(visible, /\/owl\.png|\/panda\.png|\/silver-cat\.png|\/round-ghost\.png/);
  assert.doesNotMatch(visible, /LATEST|PETHOP \/ FRIEND VISIT/);
  assert.doesNotMatch(visible, /\bundefined\b|\bNaN\b/);

  // No build-machine paths or external font hosts leak into the markup
  assert.doesNotMatch(html, /[A-Za-z]:\\[\\/]/);
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/);
});

test("home page exposes product social metadata, canonical URL and JSON-LD", async () => {
  const response = await render("/");
  const html = await response.text();

  assert.match(html, /property="og:title" content="pethop \| 可以联机的桌面宠物"/i);
  assert.match(html, /name="description" content="pethop 是一只住在桌面上的互动宠物/);
  assert.match(html, /rel="canonical" href="http:\/\/localhost:3000\/"/i);
  assert.match(html, /name="robots" content="index, follow"/i);
  assert.match(html, /application\/ld\+json/i);
  assert.match(html, /"@type":"WebSite"/);
  assert.match(html, /"name":"pethop"/);
  assert.match(html, /"alternateName":\["pet-hop","可以联机的桌面宠物"\]/);
  assert.match(html, /property="og:image" content="http:\/\/localhost:3000\/og\.png"/i);
  assert.match(html, /property="og:image:width" content="1200"/i);
  assert.match(html, /property="og:image:height" content="630"/i);
  assert.match(html, /name="twitter:card" content="summary_large_image"/i);
  assert.match(html, /rel="icon" href="http:\/\/localhost:3000\/favicon\.ico"/i);
  assert.match(html, /rel="apple-touch-icon" href="http:\/\/localhost:3000\/apple-touch-icon\.png"/i);
});

test("renders a validated room invitation with deep link, installer fallbacks and noindex", async () => {
  const response = await render(`/join/${roomId}?password=should-not-leak&ticket=secret-ticket`);
  assert.equal(response.status, 200);

  const html = await response.text();
  const visible = visibleMarkup(html);

  assert.match(html, /<title>加入 pethop 房间<\/title>/i);
  assert.match(html, /name="robots" content="noindex, nofollow"/i);
  assert.match(visible, /朋友邀请你来串门/);
  assert.match(visible, /正在尝试打开 pethop…/);
  assert.match(visible, /打开 pethop/);
  assert.ok(hrefs(html).includes(`pethop://join?roomId=${roomId}`));
  assert.ok(hrefs(html).includes("/download/windows"));
  assert.ok(hrefs(html).includes("/download/macos"));
  assert.match(visible, /不会分享桌面画面/);
  assert.match(visible, /密码也只在你的应用里输入/);

  // The invitation only carries the room id. Anything else in the URL is not echoed.
  const inviteLinks = hrefs(html).filter((href) => href.startsWith("pethop:"));
  assert.deepEqual([...new Set(inviteLinks)], [`pethop://join?roomId=${roomId}`]);
  assert.doesNotMatch(visible, /should-not-leak|secret-ticket|password=/i);
  for (const href of hrefs(html)) {
    if (href.startsWith("pethop:")) assert.equal(href, `pethop://join?roomId=${roomId}`);
    assert.doesNotMatch(href, /password|ticket/i);
  }

  // Real pet art instead of removed legacy artwork
  assert.match(visible, /\/pets\/orange-owl\/idle\.webp/);
  assert.match(visible, /\/pets\/delivery-penguin\/idle\.webp/);
  assert.doesNotMatch(visible, /orange-owl-current|\/panda\.png|\/silver-cat\.png/);
  assert.doesNotMatch(visible, /<code>/);
});

test("invalid or incomplete room invitations return the custom 404 page", async () => {
  // Vinext normalizes the trailing slash first; the canonical path then 404s.
  const slash = await render("/join/");
  assert.equal(slash.status, 308);
  assert.equal(new URL(slash.headers.get("location"), "http://localhost:3000").pathname, "/join");

  const invalidPaths = [
    "/join",
    "/join/room_short",
    "/join/room_0123456789abcdefghij!",
    `/join/${roomId}/extra`,
    `/join/${"room_" + "a".repeat(80)}`,
    "/join/room_%3Cscript%3E",
  ];

  for (const pathname of invalidPaths) {
    const response = await render(pathname);
    assert.equal(response.status, 404, `${pathname} should not render an invitation`);

    const html = await response.text();
    const visible = visibleMarkup(html);
    const robots = robotsMetaTags(html);
    assert.ok(robots.length >= 1, `${pathname} must be marked noindex`);
    for (const tag of robots) {
      assert.match(tag, /content="[^"]*noindex/i, pathname);
      assert.doesNotMatch(tag, /index, follow/i, pathname);
    }
    assert.match(visible, /这一页走丢了/);
    assert.doesNotMatch(visible, /朋友邀请你来串门/);
    assert.doesNotMatch(html, /pethop:\/\/join/);
    assert.ok(!hrefs(html).some((href) => href.startsWith("pethop:")));
  }
});

test("redirects stable download links to the latest immutable release", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), cache: init?.cache });
    return new Response(" v2.0.9\n", { status: 200 });
  };

  try {
    const windows = await render("/download/windows");
    assert.equal(windows.status, 307);
    assert.equal(
      windows.headers.get("location"),
      "https://assets.pet-hop.online/desktop/v2.0.9/pethop-2.0.9-setup.exe",
    );
    assert.equal(windows.headers.get("cache-control"), "no-store");

    const trailingSlash = await render("/download/windows/");
    assert.equal(trailingSlash.status, 307);
    assert.equal(
      trailingSlash.headers.get("location"),
      "https://assets.pet-hop.online/desktop/v2.0.9/pethop-2.0.9-setup.exe",
    );

    const mac = await render("/download/macos");
    assert.equal(mac.status, 307);
    assert.equal(
      mac.headers.get("location"),
      "https://assets.pet-hop.online/desktop/v2.0.9/pethop-2.0.9-universal.dmg",
    );

    assert.deepEqual(calls, [
      { url: "https://assets.pet-hop.online/desktop/latest.txt", cache: "no-store" },
      { url: "https://assets.pet-hop.online/desktop/latest.txt", cache: "no-store" },
      { url: "https://assets.pet-hop.online/desktop/latest.txt", cache: "no-store" },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("download links fail closed when the release marker is invalid or unavailable", async () => {
  const originalFetch = globalThis.fetch;

  try {
    for (const marker of ["", "latest", "2.0.9", "v2.0.9-rc.1", "v2.0.9\nv2.1.0", "v2.0.9/../../evil", "v2.0.9?x=1", "v2.0.9 script"]) {
      globalThis.fetch = async () => new Response(marker, { status: 200 });
      const response = await render("/download/windows");
      assert.equal(response.status, 503, `marker ${JSON.stringify(marker)} must not redirect`);
      assert.equal(response.headers.get("location"), null);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(response.headers.get("content-type") ?? "", /^text\/plain\b/i);
      assert.equal(await response.text(), "下载服务暂时不可用，请稍后重试。");
    }

    for (const status of [403, 404, 500]) {
      globalThis.fetch = async () => new Response("v2.0.9", { status });
      const response = await render("/download/macos");
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("location"), null);
    }

    globalThis.fetch = async () => {
      throw new TypeError("network down");
    };
    const failed = await render("/download/windows");
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get("location"), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("latest-release API reports the current tag and fails cleanly", async () => {
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () => new Response("v2.0.9\n", { status: 200 });
    const ok = await render("/api/latest-release");
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-type") ?? "", /^application\/json\b/i);
    assert.equal(ok.headers.get("cache-control"), "no-store, max-age=0");
    assert.deepEqual(await ok.json(), { version: "v2.0.9" });

    globalThis.fetch = async () => new Response("<html>not a tag</html>", { status: 200 });
    const invalid = await render("/api/latest-release");
    assert.equal(invalid.status, 502);
    assert.deepEqual(await invalid.json(), { error: "Latest release is unavailable." });

    globalThis.fetch = async () => new Response("v2.0.9", { status: 404 });
    const missing = await render("/api/latest-release");
    assert.equal(missing.status, 502);
    assert.deepEqual(await missing.json(), { error: "Latest release is unavailable." });

    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    const offline = await render("/api/latest-release");
    assert.equal(offline.status, 502);
    assert.deepEqual(await offline.json(), { error: "Latest release is unavailable." });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unknown pages render the branded 404 with a way home", async () => {
  const response = await render("/no-such-page");
  assert.equal(response.status, 404);
  const html = await response.text();
  const visible = visibleMarkup(html);

  // 404 responses are always noindex and never inherit the home page's
  // index/follow robots policy.
  const robots = robotsMetaTags(html);
  assert.ok(robots.length >= 1);
  for (const tag of robots) {
    assert.match(tag, /content="[^"]*noindex/i);
    assert.doesNotMatch(tag, /index, follow/i);
  }
  assert.match(visible, /这一页走丢了/);
  assert.ok(hrefs(html).includes("/"));
  assert.ok(hrefs(html).includes("/#download"));
});

test("every animation sheet in the manifest exists as a built static asset", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, "lib/pet-animations.json"), "utf8"),
  );
  assert.deepEqual(Object.keys(manifest).sort(), ["delivery-penguin", "orange-owl", "sparkle-mouse"]);

  for (const [petId, pet] of Object.entries(manifest)) {
    assert.ok(pet.actions.idle, `${petId} must expose an idle loop`);
    for (const [actionId, action] of Object.entries(pet.actions)) {
      for (const base of [path.join(ROOT, "public/pets"), path.join(ROOT, "dist/client/pets")]) {
        const file = path.join(base, petId, `${actionId}.webp`);
        assert.ok(fs.existsSync(file), `missing sprite sheet ${path.relative(ROOT, file)}`);
        assert.ok(fs.statSync(file).size > 1024, `sprite sheet ${file} is suspiciously small`);
      }
      assert.equal(action.frameWidth, 192);
      assert.equal(action.frameHeight, 208);
      assert.ok(Number.isInteger(action.frames) && action.frames >= 4);
      assert.ok(action.fps > 0);
      assert.ok(["loop", "once", "once-hold"].includes(action.playback));
    }
  }

  // Only the declared pets may appear under public/pets.
  const publicPets = fs
    .readdirSync(path.join(ROOT, "public/pets"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(publicPets, Object.keys(manifest).sort());
});

test("generated pet animation metadata stays in sync with the desktop pet packages", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, "lib/pet-animations.json"), "utf8"),
  );

  for (const [petId, pet] of Object.entries(manifest)) {
    const sourcePath = path.resolve(REPO_ROOT, pet.manifest);
    assert.ok(fs.existsSync(sourcePath), `missing desktop pet manifest ${pet.manifest}`);
    const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
    assert.equal(pet.name, source.name, `${petId} display name drifted`);

    for (const [actionId, action] of Object.entries(pet.actions)) {
      const animation = source.actions
        ? source.actions[action.sourceAction]?.directions?.right
        : source.states?.[action.sourceAction]?.animation;
      assert.ok(animation, `${petId}/${actionId} points at unknown source action ${action.sourceAction}`);
      assert.equal(action.frames, animation.frames.length, `${petId}/${actionId} frame count drifted`);
      assert.equal(action.fps, animation.fps, `${petId}/${actionId} fps drifted`);
      assert.equal(action.playback, animation.playback, `${petId}/${actionId} playback drifted`);
    }
  }
});

test("landing assets ship in the build: icons, social card, cursors and self-hosted fonts", () => {
  const required = [
    "public/app-icon.png",
    "public/apple-touch-icon.png",
    "public/icon-192.png",
    "public/favicon.ico",
    "public/favicon-32.png",
    "public/og.png",
    "public/fonts/geist-sans/Geist-Variable.woff2",
    "public/fonts/geist-mono/GeistMono-Variable.woff2",
    "public/fonts/LICENSE-Geist.txt",
    "public/cursors/pet-grab.png",
    "public/cursors/pet-slingshot.png",
    "public/cursors/pet-punch.png",
    "public/cursors/pet-heart.png",
  ];
  for (const relative of required) {
    const file = path.join(ROOT, relative);
    assert.ok(fs.existsSync(file), `missing ${relative}`);
    assert.ok(fs.statSync(file).size > 200, `${relative} is empty or truncated`);
    const built = path.join(ROOT, "dist/client", relative.replace(/^public\//, ""));
    assert.ok(fs.existsSync(built), `missing built asset dist/client/${relative.replace(/^public\//, "")}`);
  }

  // Every root-relative url() in the built stylesheet must resolve to a real file.
  const cssDir = path.join(ROOT, "dist/client/assets");
  const cssFiles = fs.readdirSync(cssDir).filter((name) => name.endsWith(".css"));
  assert.ok(cssFiles.length > 0, "no built stylesheet found");
  const css = cssFiles.map((name) => fs.readFileSync(path.join(cssDir, name), "utf8")).join("\n");

  for (const match of css.matchAll(/url\((["']?)(\/[^)"']+)\1\)/g)) {
    const assetPath = match[2].split(/[?#]/)[0];
    assert.ok(
      fs.existsSync(path.join(ROOT, "dist/client", assetPath)),
      `stylesheet references missing asset ${assetPath}`,
    );
  }
  assert.match(css, /@font-face\{font-family:Geist;src:url\(\/fonts\/geist-sans\//);
  assert.match(css, /@font-face\{font-family:Geist Mono;src:url\(\/fonts\/geist-mono\//);
  assert.doesNotMatch(css, /[A-Za-z]:\\[\\/]/);
  assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr/);
});

test("generated Worker config stays the independent pethop-landing deployment", () => {
  const configPath = path.join(ROOT, "dist/server/wrangler.json");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));

  assert.equal(config.name, "pethop-landing");
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.routes, [{ pattern: "pet-hop.online", custom_domain: true }]);
  assert.equal(config.assets.binding, "ASSETS");
  assert.equal(config.assets.directory, "../client");
  assert.ok(config.compatibility_flags.includes("nodejs_compat"));

  // The landing Worker owns no database, bucket, queue or other binding that
  // belongs to pethop-backend (api.pet-hop.online).
  assert.deepEqual(config.d1_databases, []);
  assert.deepEqual(config.r2_buckets, []);
  assert.deepEqual(config.kv_namespaces, []);
  assert.deepEqual(config.durable_objects.bindings, []);
  assert.deepEqual(config.queues.producers, []);
  assert.deepEqual(config.services, []);
  assert.equal(JSON.stringify(config).includes("api.pet-hop.online"), false);
  assert.equal(JSON.stringify(config).includes("pethop-backend"), false);
  assert.equal(config.observability.enabled, true);
});
