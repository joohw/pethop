import assert from "node:assert/strict";
import test from "node:test";

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request(`http://localhost${pathname}`, {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(
    response.headers.get("x-pethop-deployment"),
    "cloudflare-worker-v1",
  );
  return response;
}

test("server-renders the pethop product landing page", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="zh-CN">/i);
  assert.match(html, /<title>pet-hop \| 可以联机的桌面宠物<\/title>/i);
  assert.match(html, />pet-hop<\/span>/i);
  assert.doesNotMatch(html, />LATEST<\/span>/i);
  assert.match(html, /可以联机的/);
  assert.match(html, /你的宠物，/);
  assert.match(html, /活在桌面上/);
  assert.doesNotMatch(html, /class="section-index/);
  assert.doesNotMatch(html, /PETHOP \/ FRIEND VISIT/);
  assert.doesNotMatch(html, /(?:4 BUILT-IN PETS|9 ANIMATIONS|READY OFFLINE|ONE-CLICK SWITCH)/);
  assert.doesNotMatch(html, /四只内置伙伴，安装后即可领养/);
  assert.doesNotMatch(html, /下方四只都是当前安装包内置的正式角色/);
  assert.doesNotMatch(html, /内置宠物 \/ (?:ORANGE OWL|AURORA OWL|DELIVERY PENGUIN|FIREWORK RABBIT)/);
  assert.match(html, /内置宠物角色/);
  assert.match(html, /橘团/);
  assert.match(html, /卡皮巴拉/);
  assert.match(html, /闪送/);
  assert.match(html, /烟花兔/);
  assert.match(html, /\/capybara\.webp/);
  assert.match(html, /\/delivery-penguin\.webp/);
  assert.match(html, /\/firework-rabbit\.webp/);
  assert.doesNotMatch(html, /\/(?:panda|silver-cat|round-ghost)\.png/);
  assert.match(html, /互动小游戏/);
  assert.match(html, /互动小游戏<\/h2>\s*<p>\s*桌面也是宠物们的游乐场/);
  assert.doesNotMatch(html, /class="feature-top/);
  assert.match(html, /和朋友连线/);
  assert.doesNotMatch(html, /公网房间与一键邀请链接/);
  assert.match(html, /下载推荐版本/);
  assert.match(html, /Windows/);
  assert.match(html, /macOS/);
  assert.match(html, /href="\/download\/windows"/);
  assert.match(html, /href="\/download\/macos"/);
  assert.doesNotMatch(html, /src:\s*url\([A-Za-z]:[\\/]/i);
  assert.doesNotMatch(html, /AngryOwlPet-2\.0\.2/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("renders product social metadata", async () => {
  const response = await render();
  const html = await response.text();
  assert.match(html, /property="og:title" content="pet-hop \| 可以联机的桌面宠物"/i);
  assert.match(html, /name="description" content="pet-hop（又名 pethop）是一款支持朋友联机/);
  assert.match(html, /rel="canonical" href="http:\/\/localhost:3000"/i);
  assert.match(html, /name="robots" content="index, follow"/i);
  assert.match(html, /application\/ld\+json/i);
  assert.match(html, /"name":"pet-hop"/);
  assert.match(html, /"alternateName":\["pethop","可以联机的桌面宠物"\]/);
  assert.match(html, /property="og:image" content="http:\/\/localhost:3000\/og\.png"/i);
  assert.match(html, /name="twitter:card" content="summary_large_image"/i);
});

test("renders a validated room invitation with app and installer fallbacks", async () => {
  const roomId = "room_0123456789abcdefghij";
  const response = await render(`/join/${roomId}`);
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /朋友邀请你来串门/);
  assert.doesNotMatch(html, /ROOM INVITATION/);
  assert.doesNotMatch(html, /这里只包含房间 ID/);
  assert.doesNotMatch(html, /<code>/);
  assert.match(html, new RegExp(roomId));
  assert.match(html, new RegExp(`pethop://join\\?roomId=${roomId}`));
  assert.match(html, /class="invite-pet-image invite-pet-image--owl"/);
  assert.match(html, /class="invite-pet-image"[^>]*src="\/delivery-penguin\.webp"/);
  assert.match(html, /\/delivery-penguin\.webp/);
  assert.doesNotMatch(html, /\/(?:panda|silver-cat|round-ghost)\.png/);
  assert.match(html, /href="\/download\/windows"/);
  assert.match(html, /href="\/download\/macos"/);
  assert.match(html, /name="robots" content="noindex, nofollow"/i);
});

test("redirects stable download links to the latest immutable release", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];
  globalThis.fetch = async (input) => {
    requestedUrls.push(String(input));
    return new Response("v2.0.9\n", { status: 200 });
  };

  try {
    const windowsResponse = await render("/download/windows");
    assert.equal(windowsResponse.status, 307);
    assert.equal(
      windowsResponse.headers.get("location"),
      "https://assets.pet-hop.online/desktop/v2.0.9/pethop-2.0.9-setup.exe",
    );

    const macResponse = await render("/download/macos");
    assert.equal(macResponse.status, 307);
    assert.equal(
      macResponse.headers.get("location"),
      "https://assets.pet-hop.online/desktop/v2.0.9/pethop-2.0.9-universal.dmg",
    );
    assert.deepEqual(requestedUrls, [
      "https://assets.pet-hop.online/desktop/latest.txt",
      "https://assets.pet-hop.online/desktop/latest.txt",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
