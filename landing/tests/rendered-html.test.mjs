import assert from "node:assert/strict";
import test from "node:test";

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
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
}

test("server-renders the pethop product landing page", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="zh-CN">/i);
  assert.match(html, /<title>pethop｜你的宠物，也想去朋友那里<\/title>/i);
  assert.match(html, /可以串门的/);
  assert.match(html, /自定义宠物角色/);
  assert.match(html, /自定义互动小游戏/);
  assert.match(html, /和朋友连线/);
  assert.match(html, /下载推荐版本/);
  assert.match(html, /Windows/);
  assert.match(html, /macOS/);
  assert.match(html, /desktop\/v2\.0\.9\/pethop-2\.0\.9-setup\.exe/);
  assert.doesNotMatch(html, /AngryOwlPet-2\.0\.2/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("renders product social metadata", async () => {
  const response = await render();
  const html = await response.text();
  assert.match(html, /property="og:title" content="pethop｜你的宠物，也想去朋友那里"/i);
  assert.match(html, /property="og:image" content="http:\/\/localhost:3000\/og\.png"/i);
  assert.match(html, /name="twitter:card" content="summary_large_image"/i);
});

test("renders a validated room invitation with app and installer fallbacks", async () => {
  const roomId = "room_0123456789abcdefghij";
  const response = await render(`/join/${roomId}`);
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /朋友邀请你来串门/);
  assert.match(html, new RegExp(roomId));
  assert.match(html, new RegExp(`pethop://join\\?roomId=${roomId}`));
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
      "https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/v2.0.9/pethop-2.0.9-setup.exe",
    );

    const macResponse = await render("/download/macos");
    assert.equal(macResponse.status, 307);
    assert.equal(
      macResponse.headers.get("location"),
      "https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/v2.0.9/pethop-2.0.9-universal.dmg",
    );
    assert.deepEqual(requestedUrls, [
      "https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/latest.txt",
      "https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/latest.txt",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
