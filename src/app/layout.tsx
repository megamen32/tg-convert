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


const siteId = "27";
// Only known campaign labels are sent; arbitrary query parameters stay in the browser.
const CAMPAIGN_SNIPPET = `
window.addEventListener("load",function(){var q=new URLSearchParams(window.location.search);var ok={source:["github","telegram","newsletter","search","google","bing","youtube","reddit","twitter","x","vk","habr","AI_Battle","Codex-Chrome-Extension","LastHumanCommit","SmartNotesNotify","WhisperServer","abyss-frontiers-octobox-prototype","agent-herder","ai-race","autopost_telegram_vk_max","babel-ru-github-pages","bookstream","car-vs-taxi","chatgpt-multi","contribution-ledger","docbench","fluentity","focus-group","fpg-grants-analytics","gender_simulation","git-private2public","glm53","gptadmin_opensource","noticeplace","peewee-sqlite-jsonfield","tg-convert","tg-format-bot-vercel","topology-of-the-space-of-all-texts","universal-userio"],medium:["oss","social","referral","email","organic"],campaign:["install","release","docs"]};var v={source:ok.source.indexOf(q.get("utm_source"))>=0?q.get("utm_source"):null,medium:ok.medium.indexOf(q.get("utm_medium"))>=0?q.get("utm_medium"):null,campaign:ok.campaign.indexOf(q.get("utm_campaign"))>=0?q.get("utm_campaign"):null};if(v.source&&v.medium&&v.campaign)window.rybbit&&window.rybbit.event("campaign",v)});
`.trim();

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Aggregate-only analytics: no session replay, no IP, no forms, no URL strings. */}
        <script defer src="https://rybbit.bezrabotnyi.com/api/script.js?siteId={siteId}" />
        <script dangerouslySetInnerHTML={{ __html: CAMPAIGN_SNIPPET }} />
      </head>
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
