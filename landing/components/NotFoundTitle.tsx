"use client";

import { useEffect } from "react";

/**
 * Next.js does not support metadata exports in `not-found.tsx`, and the 404
 * fallback keeps the root layout title. Set a specific tab title in the
 * browser; the server response is already `noindex`.
 */
export default function NotFoundTitle() {
  useEffect(() => {
    document.title = "这一页走丢了 | pethop";
  }, []);

  return null;
}
