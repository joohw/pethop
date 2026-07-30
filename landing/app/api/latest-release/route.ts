const latestReleaseUrl =
  "https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev/desktop/latest.txt";

export async function GET() {
  try {
    const response = await fetch(latestReleaseUrl, { cache: "no-store" });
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
  }
}
