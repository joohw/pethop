// Post-deployment smoke check for the public landing Worker.
// Usage: node scripts/smoke.mjs [https://pet-hop.online]

const origin = new URL(process.argv[2] || "https://pet-hop.online");
if (origin.protocol !== "https:" || origin.pathname !== "/" || origin.search || origin.hash) {
  throw new Error("Smoke target must be a bare HTTPS origin");
}

const DEPLOYMENT_HEADER_NAME = "x-pethop-deployment";
const DEPLOYMENT_HEADER_VALUE = "cloudflare-worker-v1";
const RELEASE_BASE_URL = "https://assets.pet-hop.online/desktop";
const RELEASE_TAG_PATTERN = /^v(\d+)\.(\d+)\.(\d+)$/;
const SAMPLE_ROOM_ID = "room_0123456789abcdefghij";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 30;
const RETRY_DELAY_MS = 2_000;

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function expectDeploymentMarker(response, label) {
  const marker = response.headers.get(DEPLOYMENT_HEADER_NAME);
  if (marker !== DEPLOYMENT_HEADER_VALUE) {
    throw new Error(`${label} is missing the Cloudflare deployment marker (got ${marker})`);
  }
}

async function fetchFrom(originUrl, pathname, init = {}) {
  return fetch(new URL(pathname, originUrl), {
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    ...init,
  });
}

async function checkHome(pageOrigin) {
  const response = await fetchFrom(pageOrigin, "/", {
    redirect: "error",
    headers: { accept: "text/html" },
  });
  expectDeploymentMarker(response, "landing page");
  if (!response.ok) throw new Error(`landing page returned HTTP ${response.status}`);

  const html = await response.text();
  if (!/<html/i.test(html) || !/可以联机的桌面宠物/.test(html) || !/把桌面/.test(html)) {
    throw new Error("landing page returned unexpected HTML");
  }
  for (const downloadPath of ["/download/windows", "/download/macos"]) {
    if (!html.includes(`href="${downloadPath}"`)) {
      throw new Error(`landing page is missing the ${downloadPath} entry`);
    }
  }
}

async function checkInvitation(pageOrigin) {
  const invite = await fetchFrom(pageOrigin, `/join/${SAMPLE_ROOM_ID}`, {
    headers: { accept: "text/html" },
  });
  expectDeploymentMarker(invite, "invitation page");
  const html = await invite.text();
  if (
    !invite.ok ||
    !html.includes("朋友邀请你来串门") ||
    !html.includes(`pethop://join?roomId=${SAMPLE_ROOM_ID}`) ||
    !/name="robots"/i.test(html) ||
    !/noindex/i.test(html)
  ) {
    throw new Error(`invitation page returned HTTP ${invite.status} or unexpected HTML`);
  }
  if (/password=|ticket=/i.test(html)) {
    throw new Error("invitation page unexpectedly contains credential parameters");
  }

  const invalid = await fetchFrom(pageOrigin, "/join/room_test", {
    redirect: "error",
    headers: { accept: "text/html" },
  });
  expectDeploymentMarker(invalid, "invalid invitation page");
  const invalidHtml = await invalid.text();
  if (invalid.status !== 404 || invalidHtml.includes("朋友邀请你来串门") || /pethop:\/\/join/.test(invalidHtml)) {
    throw new Error(`invalid invitation should be a plain 404, got HTTP ${invalid.status}`);
  }
}

async function checkLatestRelease(pageOrigin) {
  const response = await fetchFrom(pageOrigin, "/api/latest-release", {
    headers: { accept: "application/json" },
  });
  expectDeploymentMarker(response, "latest-release API");
  if (!response.ok) throw new Error(`latest-release API returned HTTP ${response.status}`);

  const data = await response.json();
  const tag = data?.version;
  if (typeof tag !== "string" || !RELEASE_TAG_PATTERN.test(tag)) {
    throw new Error(`latest-release API returned an unexpected payload: ${JSON.stringify(data)}`);
  }
  return tag;
}

async function checkDownload(pageOrigin, pathname, tag) {
  const response = await fetchFrom(pageOrigin, pathname, { redirect: "manual" });
  expectDeploymentMarker(response, `${pathname} redirect`);
  const location = response.headers.get("location") || "";
  const version = RELEASE_TAG_PATTERN.exec(tag)?.[1];
  const expectedFile =
    pathname === "/download/windows"
      ? `pethop-${version}-setup.exe`
      : `pethop-${version}-universal.dmg`;
  const expectedLocation = `${RELEASE_BASE_URL}/${tag}/${expectedFile}`;

  if (response.status !== 307 || location !== expectedLocation) {
    throw new Error(
      `${pathname} returned HTTP ${response.status} with Location ${location}; expected 307 to ${expectedLocation}`,
    );
  }
  return location;
}

let lastError;
for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
  try {
    await checkHome(origin);
    await checkInvitation(origin);
    const tag = await checkLatestRelease(origin);
    const windowsDownload = await checkDownload(origin, "/download/windows", tag);
    const macosDownload = await checkDownload(origin, "/download/macos", tag);

    console.log(
      JSON.stringify({
        ok: true,
        origin: origin.origin,
        version: tag,
        windowsDownload,
        macosDownload,
      }),
    );
    process.exit(0);
  } catch (error) {
    lastError = error;
    if (attempt < MAX_ATTEMPTS) await delay(RETRY_DELAY_MS);
  }
}

throw lastError || new Error("Landing Worker did not become ready");
