import React, { useState } from "react";
import { Download, Shield, Copy, Check, FileCode, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { exportFirewallBlocklist, type FirewallFormat } from "@/services/platform/lib/advanced-features";

export function FirewallRuleExporter({
  indicators,
  showToast,
}: {
  indicators: Array<{ indicator: string; type: string; blocked: boolean; actor?: string }>;
  showToast: (msg: string) => void;
}) {
  const [selectedFormat, setSelectedFormat] = useState<FirewallFormat>("cloudflare");
  const [copied, setCopied] = useState(false);
  const [copyStatusMsg, setCopyStatusMsg] = useState("");

  const activeBlocked = indicators.filter((i) => i.blocked);
  const exported = exportFirewallBlocklist(indicators, selectedFormat);

  const handleDownload = () => {
    const blob = new Blob([exported.content], { type: exported.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exported.filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${activeBlocked.length} rules to ${exported.filename}`);
  };

  const handleCopy = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(exported.content);
      setCopied(true);
      setCopyStatusMsg(`Copied ${selectedFormat.toUpperCase()} firewall rules`);
      showToast(`Copied ${selectedFormat.toUpperCase()} firewall rules to clipboard`);
      setTimeout(() => {
        setCopied(false);
        setCopyStatusMsg("");
      }, 2000);
    } catch {
      setCopyStatusMsg("Copy failed");
      showToast("Unable to access clipboard; copy or download the rule config instead.");
    }
  };

  return (
    <section className="min-w-0 overflow-hidden border border-border bg-card p-3.5 sm:p-5">
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-info/10 text-info">
              <Shield className="size-3.5" />
            </span>
            <h2 className="text-sm sm:text-base font-semibold">Perimeter WAF &amp; Firewall Exporter</h2>
          </div>
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
            Synchronize {activeBlocked.length} actively blocked threat IOCs with your external edge
            firewalls, XDP/eBPF L4 DDoS kernel filters, and load balancers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <Button
            type="button"
            onClick={handleCopy}
            size="sm"
            variant="outline"
            className="min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none gap-1.5 text-xs"
          >
            {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            Copy Rules
          </Button>
          <span className="sr-only" role="status" aria-live="polite">
            {copyStatusMsg}
          </span>
          <Button
            type="button"
            onClick={handleDownload}
            size="sm"
            className="min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none gap-1.5 text-xs"
          >
            <Download className="size-3.5" />
            Download Rule Config
          </Button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-xs font-medium text-muted-foreground mr-1">Target Engine:</span>
          {(
            [
              { id: "cloudflare", label: "Cloudflare WAF (JSON)" },
              { id: "aws_waf", label: "AWS WAF IPSet" },
              { id: "nginx", label: "NGINX conf" },
              { id: "iptables", label: "Linux iptables" },
              { id: "xdp_ebpf", label: "Linux XDP / eBPF (L4 DDoS)" },
              { id: "csv", label: "SIEM CSV" },
            ] as const
          ).map((fmt) => (
            <Button
              key={fmt.id}
              onClick={() => setSelectedFormat(fmt.id)}
              size="sm"
              variant={selectedFormat === fmt.id ? "secondary" : "outline"}
              className="min-h-[44px] sm:min-h-0 sm:h-7 px-3 sm:px-2.5 text-[11px]"
            >
              {fmt.label}
            </Button>
          ))}
        </div>
        <span className="font-mono text-xs text-muted-foreground break-all">{exported.filename}</span>
      </div>

      <div className="mt-3 min-w-0 overflow-hidden rounded-md border border-border bg-background">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/40 px-3 py-1.5 text-[11px] text-muted-foreground font-mono">
          <span>Format: {selectedFormat.toUpperCase()}</span>
          <span>{activeBlocked.length} Active Drops</span>
        </div>
        <pre className="spx-terminal-dark max-h-48 overflow-x-auto overflow-y-auto bg-[#070a10] p-3 font-mono text-[11px] text-slate-100 leading-relaxed">
          {exported.content}
        </pre>
      </div>
    </section>
  );
}
