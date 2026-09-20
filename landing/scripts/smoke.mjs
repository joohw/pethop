const origin = new URL(process.argv[2] || "https://pet-hop.online");
if (origin.protocol !== "https:" || origin.pathname !== "/") {
  throw new Error("Smoke target must be an HTTPS origin");
}

const DEPLOYMENT_HEADER_VALUE = "cloudflare-worker-v1";
const RELEASE_BASE_URL = "https://assets.pet-hop.online/desktop/";
const FETCH_TIMEOUT_MS = 10_000;
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let lastError;

for (let attempt = 0; attempt < 30; attempt += 1) {
  try {
    const response = await fetch(origin, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.headers.get("x-pethop-deployment") !== DEPLOYMENT_HEADER_VALUE) {
      throw new Error("landing response is missing the Cloudflare deployment marker");
    }
    const body = await response.text();
    if (!response.ok || !/<html/i.test(body) || !/pethop/i.test(body)) {
      throw new Error(`landing returned HTTP ${response.status} or unexpected HTML`);
    }

    const downloadUrl = new URL("/download/windows", origin);
    const downloadResponse = await fetch(downloadUrl, {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (downloadResponse.headers.get("x-pethop-deployment") !== DEPLOYMENT_HEADER_VALUE) {
      throw new Error("download redirect is missing the Cloudflare deployment marker");
    }
    const location = downloadResponse.headers.get("location") || "";
    if (downloadResponse.status !== 307 || !location.startsWith(RELEASE_BASE_URL)) {
      throw new Error(
        `download redirect returned HTTP ${downloadResponse.status} or unexpected Location`,
      );
    }

    console.log(JSON.stringify({
      ok: true,
      origin: origin.origin,
      windowsDownload: location,
    }));
    process.exit(0);
  } catch (error) {
    lastError = error;
  }
  await delay(2000);
}

throw lastError || new Error("Landing Worker did not become ready");
