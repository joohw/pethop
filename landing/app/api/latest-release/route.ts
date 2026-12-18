import { RELEASE_BASE_URL, parseLatestTag } from "../../../lib/releases";

const LATEST_TIMEOUT_MS = 5000;

function unavailable(): Response {
  return Response.json(
    { error: "Latest release is unavailable." },
    {
      status: 502,
      headers: { "Cache-Control": "no-store, max-age=0" },
    },
  );
}

export async function GET(): Promise<Response> {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), LATEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${RELEASE_BASE_URL}/latest.txt`, {
      cache: "no-store",
      signal: abortController.signal,
    });
    if (!response.ok) return unavailable();

    const tag = parseLatestTag(await response.text());
    if (!tag) return unavailable();

    return Response.json(
      { version: tag },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timeout);
  }
}
