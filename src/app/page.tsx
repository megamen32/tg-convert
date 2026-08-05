'use client';

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  FileText,
  HardDrive,
  Loader2,
  RefreshCw,
  Shield,
  Sparkles,
  Terminal,
  Upload,
  XCircle,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import {
  FORMATS,
  type SessionFormat,
  type SessionData,
  convert,
  describeSession,
  detectBinaryFormat,
  detectStringFormat,
  parseAnyInput,
} from "@/lib/tg-session";
import { formatIcon, FormatBadge } from "@/components/format-badge";
import { SessionPreview } from "@/components/session-preview";

interface ConversionResult {
  content: string | Uint8Array;
  extension: string;
  mimeType: string;
  detectedFromFormat: SessionFormat;
  data: SessionData;
}

export default function Home() {
  const [input, setInput] = useState<string>("");
  const [inputBytes, setInputBytes] = useState<Uint8Array | null>(null);
  const [inputFileName, setInputFileName] = useState<string>("");
  const [detectedFormat, setDetectedFormat] = useState<SessionFormat | null>(null);
  const [targetFormat, setTargetFormat] = useState<SessionFormat | null>(null);
  const [parsedData, setParsedData] = useState<SessionData | null>(null);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [converting, setConverting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Detect input format whenever input changes
  useEffect(() => {
    if (!input && !inputBytes) {
      setDetectedFormat(null);
      setParsedData(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        let detected: SessionFormat | null = null;
        let parsed: SessionData | null = null;
        if (input) {
          detected = detectStringFormat(input);
          if (detected) {
            const r = await parseAnyInput(input);
            parsed = r.data;
          }
        }
        if (!detected && inputBytes) {
          detected = await detectBinaryFormat(inputBytes);
          if (detected) {
            const r = await parseAnyInput(inputBytes);
            parsed = r.data;
          }
        }
        if (!cancelled) {
          setDetectedFormat(detected);
          setParsedData(parsed);
          // Reset target if it matches detected
          if (detected && targetFormat === detected) {
            setTargetFormat(null);
          }
        }
      } catch (e: any) {
        if (!cancelled) {
          setDetectedFormat(null);
          setParsedData(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [input, inputBytes]);

  const handleFile = useCallback(async (file: File) => {
    setInputFileName(file.name);
    setResult(null);
    // Try text first
    try {
      const text = await file.text();
      if (detectStringFormat(text)) {
        setInput(text);
        setInputBytes(null);
        return;
      }
    } catch {
      // not text
    }
    // Fall back to bytes
    const buf = new Uint8Array(await file.arrayBuffer());
    setInputBytes(buf);
    setInput("");
  }, []);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) void handleFile(file);
  }, [handleFile]);

  const onFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleFile(file);
  }, [handleFile]);

  const handleConvert = useCallback(async () => {
    if (!targetFormat) {
      toast.error("Please choose a target format");
      return;
    }
    const source = input || inputBytes;
    if (!source) {
      toast.error("Please provide an input session");
      return;
    }
    setConverting(true);
    setResult(null);
    try {
      const r = await convert(source, targetFormat);
      setResult(r as ConversionResult);
      toast.success(`Converted to ${targetFormat}`);
    } catch (e: any) {
      toast.error(`Conversion failed: ${e.message || e}`);
    } finally {
      setConverting(false);
    }
  }, [input, inputBytes, targetFormat]);

  const handleDownload = useCallback(() => {
    if (!result) return;
    let blob: Blob;
    const baseName = inputFileName
      ? inputFileName.replace(/\.[^.]+$/, "")
      : "session";
    const filename = `${baseName}-converted${result.extension}`;
    if (typeof result.content === "string") {
      blob = new Blob([result.content], { type: result.mimeType });
    } else {
      blob = new Blob([result.content], { type: result.mimeType });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Downloaded ${filename}`);
  }, [result, inputFileName]);

  const handleCopy = useCallback(async () => {
    if (!result || typeof result.content !== "string") return;
    try {
      await navigator.clipboard.writeText(result.content);
      toast.success("Copied to clipboard");
    } catch {
      toast.error("Failed to copy");
    }
  }, [result]);

  const handleReset = useCallback(() => {
    setInput("");
    setInputBytes(null);
    setInputFileName("");
    setDetectedFormat(null);
    setTargetFormat(null);
    setParsedData(null);
    setResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const availableTargets = FORMATS.filter((f) => f.id !== detectedFormat);

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-background to-muted/20">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-8 md:py-12 max-w-6xl">
        <HeroSection />

        <div className="mt-10 grid gap-6 lg:grid-cols-2">
          {/* Input panel */}
          <Card className="border-2 border-border/60 shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Upload className="h-4 w-4" />
                    Input session
                  </CardTitle>
                  <CardDescription className="mt-1">
                    Paste a string or drop a .session / .json file
                  </CardDescription>
                </div>
                {detectedFormat && <FormatBadge format={detectedFormat} variant="detected" />}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <Tabs defaultValue={inputFileName ? "file" : "text"} className="w-full">
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="text" className="text-xs">
                    <FileText className="h-3.5 w-3.5 mr-1.5" /> String
                  </TabsTrigger>
                  <TabsTrigger value="file" className="text-xs">
                    <HardDrive className="h-3.5 w-3.5 mr-1.5" /> File
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="text" className="mt-3 space-y-2">
                  <Label htmlFor="input-string" className="text-xs text-muted-foreground">
                    Telethon / Pyrogram StringSession, or web.telegram.org JSON
                  </Label>
                  <Textarea
                    id="input-string"
                    placeholder="Paste your session string or JSON here…"
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      setInputBytes(null);
                      setInputFileName("");
                    }}
                    className="font-mono text-xs min-h-[180px] resize-y"
                  />
                </TabsContent>
                <TabsContent value="file" className="mt-3">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
                      dragging
                        ? "border-primary bg-primary/5"
                        : "border-border hover:border-primary/50 hover:bg-muted/50"
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".session,.json,.txt,.str,.zip"
                      onChange={onFileChange}
                      className="hidden"
                    />
                    <Upload className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
                    <p className="text-sm font-medium mb-1">
                      {inputFileName || "Drop a file or click to browse"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Supports .session (SQLite), .json (web.telegram.org), .txt (string), .zip (tdata)
                    </p>
                  </div>
                </TabsContent>
              </Tabs>

              {parsedData && (
                <SessionPreview data={parsedData} />
              )}

              {(input || inputBytes) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleReset}
                  className="text-xs text-muted-foreground"
                >
                  <RefreshCw className="h-3 w-3 mr-1.5" /> Reset
                </Button>
              )}
            </CardContent>
          </Card>

          {/* Output panel */}
          <Card className="border-2 border-border/60 shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Download className="h-4 w-4" />
                    Output
                  </CardTitle>
                  <CardDescription className="mt-1">
                    Choose a target format and convert
                  </CardDescription>
                </div>
                {result && <FormatBadge format={result.detectedFromFormat} variant="source" />}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground">
                  Convert to
                </Label>
                <Select
                  value={targetFormat ?? undefined}
                  onValueChange={(v) => setTargetFormat(v as SessionFormat)}
                  disabled={!detectedFormat}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={detectedFormat ? "Choose target format…" : "Provide input first"} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableTargets.map((f) => (
                      <SelectItem key={f.id} value={f.id}>
                        <div className="flex items-center gap-2">
                          {formatIcon(f.id, "h-3.5 w-3.5")}
                          <span>{f.label}</span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Conversion arrow visual */}
              {detectedFormat && targetFormat && (
                <div className="flex items-center justify-center gap-3 py-2">
                  <FormatBadge format={detectedFormat} variant="source" />
                  <ArrowRight className="h-4 w-4 text-muted-foreground" />
                  <FormatBadge format={targetFormat} variant="target" />
                </div>
              )}

              <Button
                onClick={handleConvert}
                disabled={!detectedFormat || !targetFormat || converting}
                className="w-full"
                size="lg"
              >
                {converting ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Converting…
                  </>
                ) : (
                  <>
                    <Zap className="h-4 w-4 mr-2" /> Convert
                  </>
                )}
              </Button>

              {result && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Conversion successful</span>
                  </div>

                  {typeof result.content === "string" ? (
                    <div className="space-y-2">
                      <Textarea
                        readOnly
                        value={result.content}
                        className="font-mono text-xs min-h-[180px] resize-y"
                      />
                      <div className="flex gap-2">
                        <Button onClick={handleCopy} variant="outline" size="sm" className="flex-1">
                          <Copy className="h-3.5 w-3.5 mr-1.5" /> Copy
                        </Button>
                        <Button onClick={handleDownload} size="sm" className="flex-1">
                          <Download className="h-3.5 w-3.5 mr-1.5" /> Download
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button onClick={handleDownload} size="sm" className="w-full">
                      <Download className="h-3.5 w-3.5 mr-1.5" /> Download .session file ({result.content.length} bytes)
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <FormatMatrixSection />
        <CliSection />
        <PrivacySection />
      </main>

      <Footer />
    </div>
  );
}

function Header() {
  return (
    <header className="border-b border-border/60 backdrop-blur-sm sticky top-0 z-30 bg-background/80">
      <div className="container mx-auto px-4 h-14 flex items-center justify-between max-w-6xl">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-md bg-primary flex items-center justify-center">
            <Zap className="h-4 w-4 text-primary-foreground" />
          </div>
          <span className="font-semibold text-sm">tg-session-convert</span>
          <Badge variant="secondary" className="text-[10px] hidden sm:inline-flex">
            v1.0
          </Badge>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <a
            href="https://github.com/thedragonninja/opentele"
            target="_blank"
            rel="noreferrer"
            className="hover:text-foreground transition-colors hidden sm:inline"
          >
            OpenEle-inspired
          </a>
          <span className="hidden sm:inline">·</span>
          <span className="flex items-center gap-1">
            <Shield className="h-3 w-3" /> 100% client-side
          </span>
        </div>
      </div>
    </header>
  );
}

function HeroSection() {
  return (
    <div className="text-center max-w-3xl mx-auto">
      <Badge variant="outline" className="mb-4 gap-1.5">
        <Sparkles className="h-3 w-3" />
        Telethon · Pyrogram · web.telegram.org
      </Badge>
      <h1 className="text-3xl md:text-5xl font-bold tracking-tight">
        Telegram Session Converter
      </h1>
      <p className="mt-4 text-muted-foreground text-sm md:text-base max-w-2xl mx-auto">
        Convert between every Telegram session format in one place —
        StringSessions, SQLite <code className="font-mono text-xs bg-muted px-1 py-0.5 rounded">.session</code> files,
        and web.telegram.org localStorage dumps. Everything runs in your browser;
        your auth keys never leave your machine.
      </p>
    </div>
  );
}

function FormatMatrixSection() {
  return (
    <section className="mt-20">
      <h2 className="text-xl font-semibold text-center mb-2">Supported conversions</h2>
      <p className="text-center text-sm text-muted-foreground mb-8">
        Any format → any other format
      </p>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {FORMATS.map((f) => (
          <Card key={f.id} className="border-border/60">
            <CardContent className="p-4 flex flex-col items-center text-center gap-2">
              <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center">
                {formatIcon(f.id, "h-4 w-4")}
              </div>
              <span className="text-xs font-medium">{f.label}</span>
              <span className="text-[10px] text-muted-foreground leading-tight">
                {f.description}
              </span>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}

function CliSection() {
  return (
    <section className="mt-20 max-w-3xl mx-auto">
      <Card className="border-border/60 bg-muted/30">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Terminal className="h-4 w-4" />
            Prefer the terminal?
          </CardTitle>
          <CardDescription>
            The same engine ships as a CLI. Run it locally with Bun or Node.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="bg-zinc-950 text-zinc-100 rounded-md p-4 font-mono text-xs overflow-x-auto">
            <div className="text-zinc-500"># List supported formats</div>
            <div className="mt-1">
              <span className="text-emerald-400">bun</span> run tg-convert --list-formats
            </div>
            <div className="mt-3 text-zinc-500"># Auto-detect input, convert to Telethon StringSession</div>
            <div className="mt-1">
              <span className="text-emerald-400">bun</span> run tg-convert ./pyrogram.session --to telethon-string
            </div>
            <div className="mt-3 text-zinc-500"># Convert to web.telegram.org JSON and download</div>
            <div className="mt-1">
              <span className="text-emerald-400">bun</span> run tg-convert ./telethon.session --to web-telegram-org --out ./web.json
            </div>
            <div className="mt-3 text-zinc-500"># Interactive mode (prompt-driven)</div>
            <div className="mt-1">
              <span className="text-emerald-400">bun</span> run tg-convert:interactive
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function PrivacySection() {
  return (
    <section className="mt-12 max-w-3xl mx-auto">
      <Card className="border-emerald-500/30 bg-emerald-500/5">
        <CardContent className="p-5 flex items-start gap-4">
          <div className="h-10 w-10 rounded-full bg-emerald-500/15 flex items-center justify-center shrink-0">
            <Shield className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="space-y-1">
            <h3 className="font-medium text-sm">Your session never leaves this browser</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              All parsing and conversion happens in WebAssembly-compiled SQLite and JavaScript
              running locally in your browser. No upload, no server, no logging. Treat your
              session file like a password — anyone with the auth key can access your Telegram
              account.
            </p>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-border/60 mt-16 py-6 text-center text-xs text-muted-foreground">
      <p>
        Built on <span className="font-medium text-foreground">OpenEle</span> &{" "}
        <span className="font-medium text-foreground">web.telegram.org</span> source.
        Auth keys are 256-byte MTProto keys.
      </p>
    </footer>
  );
}
