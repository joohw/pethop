import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "localhost:3000";
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;

  return {
    title: "pethop｜你的宠物，也想去朋友那里",
    description:
      "让宠物在桌面生活、陪你玩，也顺着一张邀请去朋友那里串门。支持自定义角色、桌面物理与轻量小游戏。",
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
        { url: "/app-icon.png", type: "image/png", sizes: "1024x1024" },
      ],
      shortcut: "/favicon.ico",
      apple: {
        url: "/apple-touch-icon.png",
        type: "image/png",
        sizes: "180x180",
      },
    },
    openGraph: {
      title: "pethop｜你的宠物，也想去朋友那里",
      description: "在桌面生活，也去朋友那里串门。认识一只有动作、有脾气、还能一起玩的桌宠。",
      type: "website",
      locale: "zh_CN",
      url: origin,
      images: [
        {
          url: `${origin}/og.png`,
          width: 1200,
          height: 630,
          alt: "pethop——你的宠物，也想去朋友那里。",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "pethop｜你的宠物，也想去朋友那里",
      description: "在桌面生活，也去朋友那里串门。",
      images: [`${origin}/og.png`],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        {children}
      </body>
    </html>
  );
}
