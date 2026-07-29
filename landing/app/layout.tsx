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
    title: "怒鸟桌宠｜把你的宠物，弹进桌面里",
    description:
      "一款支持弹弓物理、自定义宠物、有限状态机和局域网互动的 Windows 与 macOS 桌面宠物。",
    icons: {
      icon: "/owl.png",
      shortcut: "/owl.png",
      apple: "/owl.png",
    },
    openGraph: {
      title: "怒鸟桌宠｜把你的宠物，弹进桌面里",
      description: "有真实物理、有脾气、还能去朋友桌面串门的桌面宠物。",
      type: "website",
      locale: "zh_CN",
      url: origin,
      images: [
        {
          url: `${origin}/og.png`,
          width: 1200,
          height: 630,
          alt: "怒鸟桌宠——把你的宠物，弹进桌面里。",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "怒鸟桌宠｜把你的宠物，弹进桌面里",
      description: "拖住它，拉开弹弓，然后松手。",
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
