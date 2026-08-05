"use client";

import {
  Database,
  FileJson,
  FileText,
  FolderArchive,
  Braces,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { FORMATS, type SessionFormat } from "@/lib/tg-session";

/** Get a Lucide icon component for a session format. */
export function formatIcon(format: SessionFormat, className?: string) {
  const Icon: LucideIcon = (() => {
    switch (format) {
      case "telethon-string":
      case "pyrogram-string":
        return FileText;
      case "telethon-session":
      case "pyrogram-session":
        return Database;
      case "web-telegram-org":
        return FileJson;
      case "tdata":
        return FolderArchive;
      default:
        return Braces;
    }
  })();
  return <Icon className={className} />;
}

const VARIANT_STYLES: Record<string, string> = {
  detected: "border-primary/40 bg-primary/10 text-primary",
  source: "border-muted-foreground/30 bg-muted text-foreground",
  target: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
};

export function FormatBadge({
  format,
  variant = "source",
}: {
  format: SessionFormat;
  variant?: "detected" | "source" | "target";
}) {
  const f = FORMATS.find((x) => x.id === format);
  if (!f) return null;
  return (
    <Badge
      variant="outline"
      className={`gap-1.5 font-medium ${VARIANT_STYLES[variant]}`}
    >
      {formatIcon(format, "h-3 w-3")}
      <span className="text-xs">{f.label}</span>
    </Badge>
  );
}
