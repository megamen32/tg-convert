import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "next-themes";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Telegram Session Converter — Telethon ⇄ Pyrogram ⇄ web.telegram.org",
  description:
    "Convert Telegram session files between Telethon StringSession, Pyrogram StringSession, .session SQLite files, and web.telegram.org localStorage JSON. 100% client-side.",
  keywords: [
    "Telegram",
    "Telethon",
    "Pyrogram",
    "session converter",
    "StringSession",
    "web.telegram.org",
    "OpenEle",
    "auth key",
  ],
  authors: [{ name: "tg-session-convert" }],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <Toaster richColors position="top-center" />
        </ThemeProvider>
      </body>
    </html>
  );
}
