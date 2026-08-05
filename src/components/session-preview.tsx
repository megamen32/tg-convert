"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { bytesToHex, type SessionData } from "@/lib/tg-session";
import { KeyRound, Server, User, Phone, AtSign, Crown, Bot } from "lucide-react";

/** Show a compact summary of the parsed session data. */
export function SessionPreview({ data }: { data: SessionData }) {
  const mainKey = data.authKeys[data.dcId]?.authKey;
  const keyHex = mainKey ? bytesToHex(mainKey.slice(0, 16)) : null;
  const dcList = Object.keys(data.authKeys).map(Number).sort((a, b) => a - b);

  return (
    <Card className="border-border/60 bg-muted/30">
      <CardContent className="p-3 space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-medium text-foreground flex items-center gap-1.5">
            <KeyRound className="h-3 w-3" /> Session info
          </span>
          <Badge variant="secondary" className="text-[10px]">DC {data.dcId}</Badge>
        </div>

        {keyHex && (
          <div className="font-mono text-[10px] text-muted-foreground break-all">
            {keyHex}<span className="opacity-50">…</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
          {data.serverAddress && (
            <InfoRow icon={<Server className="h-3 w-3" />} label="Server" value={`${data.serverAddress}:${data.port ?? 443}`} />
          )}
          {data.apiId !== undefined && (
            <InfoRow label="API ID" value={String(data.apiId)} />
          )}
          {data.testMode !== undefined && (
            <InfoRow label="Test mode" value={data.testMode ? "yes" : "no"} />
          )}
          {data.user?.userId != null && (
            <InfoRow icon={<User className="h-3 w-3" />} label="User ID" value={String(data.user.userId)} />
          )}
          {data.user?.phone && (
            <InfoRow icon={<Phone className="h-3 w-3" />} label="Phone" value={data.user.phone} />
          )}
          {data.user?.username && (
            <InfoRow icon={<AtSign className="h-3 w-3" />} label="Username" value={`@${data.user.username}`} />
          )}
        </div>

        {(data.user?.firstName || data.user?.lastName) && (
          <div className="text-muted-foreground">
            Name:{" "}
            <span className="text-foreground">
              {[data.user?.firstName, data.user?.lastName].filter(Boolean).join(" ")}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 pt-1">
          {data.user?.isPremium && (
            <Badge variant="outline" className="text-[10px] gap-1 text-amber-600 border-amber-500/40 bg-amber-500/10">
              <Crown className="h-2.5 w-2.5" /> Premium
            </Badge>
          )}
          {data.user?.isBot && (
            <Badge variant="outline" className="text-[10px] gap-1">
              <Bot className="h-2.5 w-2.5" /> Bot
            </Badge>
          )}
          {dcList.length > 1 && (
            <Badge variant="outline" className="text-[10px]">
              {dcList.length} DC keys: {dcList.map((d) => `DC${d}`).join(", ")}
            </Badge>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function InfoRow({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-1 text-muted-foreground min-w-0">
      {icon}
      <span>{label}:</span>
      <span className="text-foreground truncate font-mono">{value}</span>
    </div>
  );
}
