import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css?update=2510201843";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "요즘사람 주식회사",
  description: "요즘사람, 22세기의 오늘기술을 만듭니다.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <head>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light" />
        <meta name="theme-color" content="#F3F3F2" />
        <style>{`:root { color-scheme: light; background: #F3F3F2; color: #000; }`}</style>
      </head>


      <body>
        {children}
      </body>
    </html >
  );
}
