import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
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
