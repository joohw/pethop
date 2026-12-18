/** Cloudflare Worker entry point for the pethop landing site (Vinext app). */
import { handleImageOptimization } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import {
  RELEASE_BASE_URL,
  isDownloadPath,
  parseLatestTag,
  releaseDownloadUrl,
  type DownloadPath,
} from "../lib/releases";

const DEPLOYMENT_HEADER_NAME = "x-pethop-deployment";
const DEPLOYMENT_HEADER_VALUE = "cloudflare-worker-v1";
const LATEST_TIMEOUT_MS = 5000;

interface AssetFetcher {
  fetch(input: RequestInfo | URL): Promise<Response>;
}

interface Env {
  ASSETS?: AssetFetcher;
  DB?: unknown;
  IMAGES?: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

/** Tag every Worker response so deployments and the smoke test can identify it. */
function withDeploymentHeader(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set(DEPLOYMENT_HEADER_NAME, DEPLOYMENT_HEADER_VALUE);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** `/download/windows/` and `/download/windows` are the same stable link. */
function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.replace(/\/+$/, "") || "/";
  }
  return pathname;
}

function downloadUnavailable(): Response {
  return new Response("下载服务暂时不可用，请稍后重试。", {
    status: 503,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Resolve the stable `/download/...` path against the immutable release marker
 * in R2. The marker is tiny and read on every request so a new desktop release
 * does not require redeploying the landing page.
 */
async function latestReleaseRedirect(pathname: DownloadPath): Promise<Response> {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), LATEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${RELEASE_BASE_URL}/latest.txt`, {
      cache: "no-store",
      signal: abortController.signal,
    });
    if (!response.ok) {
      throw new Error(`latest marker returned HTTP ${response.status}`);
    }

    const tag = parseLatestTag(await response.text());
    if (!tag) {
      throw new Error("latest marker contains an invalid release tag");
    }

    return new Response(null, {
      status: 307,
      headers: {
        Location: releaseDownloadUrl(pathname, tag),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "Failed to resolve the latest desktop release",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return downloadUnavailable();
  } finally {
    clearTimeout(timeout);
  }
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = normalizePathname(url.pathname);

    if (isDownloadPath(pathname)) {
      return withDeploymentHeader(await latestReleaseRedirect(pathname));
    }

    if (pathname === "/_vinext/image") {
      const transformImage = env.IMAGES
        ? async (
            body: ReadableStream,
            { width, format, quality }: { width: number; format: string; quality: number },
          ) => {
            const result = await env
              .IMAGES!.input(body)
              .transform(width > 0 ? { width } : {})
              .output({ format, quality });
            return result.response();
          }
        : undefined;

      return withDeploymentHeader(
        await handleImageOptimization(request, {
          fetchAsset: (path) => {
            const assetRequest = new Request(new URL(path, request.url));
            return env.ASSETS?.fetch(assetRequest) ?? fetch(assetRequest);
          },
          transformImage,
        }),
      );
    }

    return withDeploymentHeader(await handler.fetch(request, env, ctx));
  },
};

export default worker;
