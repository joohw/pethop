import { RELEASE_BASE_URL } from "../../../lib/releases";

const latestReleaseUrl = `${RELEASE_BASE_URL}/latest.txt`;

export async function GET() {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), 5_000);
  try {
    const response = await fetch(latestReleaseUrl, {
      cache: "no-store",
      signal: abortController.signal,
    });
    const version = (await response.text()).trim();

    if (!response.ok || !/^v\d+\.\d+\.\d+$/.test(version)) {
      return Response.json({ error: "Latest release is unavailable." }, { status: 502 });
    }

    return Response.json(
      { version },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return Response.json({ error: "Latest release is unavailable." }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}
