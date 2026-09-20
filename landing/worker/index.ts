/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import {
  RELEASE_BASE_URL,
  RELEASE_FILES,
  RELEASE_TAG_PATTERN,
} from "../lib/releases";

const DEPLOYMENT_HEADER_NAME = "x-pethop-deployment";
const DEPLOYMENT_HEADER_VALUE = "cloudflare-worker-v1";

interface Env {
  ASSETS?: Fetcher;
  DB: D1Database;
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

function withDeploymentHeader(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set(DEPLOYMENT_HEADER_NAME, DEPLOYMENT_HEADER_VALUE);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function latestReleaseRedirect(pathname: string): Promise<Response> {
  const releaseFile = RELEASE_FILES[pathname as keyof typeof RELEASE_FILES];
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), 5_000);

  try {
    const response = await fetch(`${RELEASE_BASE_URL}/latest.txt`, {
      cache: "no-store",
      signal: abortController.signal,
    });
    if (!response.ok) {
      throw new Error(`latest marker returned HTTP ${response.status}`);
    }

    const tag = (await response.text()).trim();
    const match = RELEASE_TAG_PATTERN.exec(tag);
    if (!match) {
      throw new Error("latest marker contains an invalid release tag");
    }

    const version = match[1];
    return Response.redirect(
      `${RELEASE_BASE_URL}/${tag}/${releaseFile(version)}`,
      307,
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "Failed to resolve the latest desktop release",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return new Response("下载服务暂时不可用，请稍后重试。", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  } finally {
    clearTimeout(timeout);
  }
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname in RELEASE_FILES) {
      return withDeploymentHeader(await latestReleaseRedirect(url.pathname));
    }

    if (url.pathname === "/_vinext/image") {
      const transformImage = env.IMAGES
        ? async (body: ReadableStream, { width, format, quality }: { width: number; format: string; quality: number }) => {
            const result = await env.IMAGES!
              .input(body)
              .transform(width > 0 ? { width } : {})
              .output({ format, quality });
            return result.response();
          }
        : undefined;

      return withDeploymentHeader(await handleImageOptimization(request, {
        fetchAsset: (path) => {
          const assetRequest = new Request(new URL(path, request.url));
          return env.ASSETS?.fetch(assetRequest) ?? fetch(assetRequest);
        },
        transformImage,
      }));
    }

    return withDeploymentHeader(await handler.fetch(request, env, ctx));
  },
};

export default worker;
