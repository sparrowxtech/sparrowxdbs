import React, { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  Check,
  Copy,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { DeployAppShell } from "@/services/deploy/components/DeployAppShell";
import { StatusBadge, useDeploySession } from "@/services/deploy/components/deploy-ui";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import { buildNoIndexHead } from "@/services/platform/lib/seo-profiles";
import { sanitizePublicUiError } from "@/services/platform/lib/sanitize-public-error";

export const Route = createFileRoute("/domains")({
  head: () =>
    buildNoIndexHead(
      "Domains & SSL — SparrowX Deploy",
      "Manage custom domains and automatic TLS certificates on SparrowX Deploy.",
      "/logos/sparrowx-network.png",
    ),
  component: GlobalDomainsPage,
});

interface DomainRow {
  id: string;
  projectId: string;
  projectName: string;
  domain: string;
  isDefault: boolean;
  verified: boolean;
  tlsStatus: string;
  verificationTarget: string;
}

function GlobalDomainsPage() {
  if (isServiceTemporarilyDisabled("deploy")) {
    return <ServiceDisabledNotice service="deploy" />;
  }
  return <GlobalDomainsPageContent />;
}

function GlobalDomainsPageContent() {
  const { user, checking } = useDeploySession(true);
  const [domains, setDomains] = useState<DomainRow[]>([]);
  const [cnameTarget, setCnameTarget] = useState("deploy.sparrowx.net");
  const [edgeIp, setEdgeIp] = useState("139.99.131.135");
  const [loading, setLoading] = useState(true);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [verifyFeedback, setVerifyFeedback] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  const loadDomains = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/deploy/domains", { credentials: "include" });
      const data = await res.json();
      if (data?.ok) {
        setDomains(Array.isArray(data.domains) ? data.domains : []);
        if (data.cnameTarget) setCnameTarget(data.cnameTarget);
        if (data.edgeIp) setEdgeIp(data.edgeIp);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) void loadDomains();
  }, [user]);

  const verifyDns = async (domainId: string) => {
    setCheckingId(domainId);
    try {
      const res = await fetch("/api/deploy/domains", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ domainId }),
      });
      const d = await res.json();
      if (d?.verified) {
        const msg = d.detail || "DNS verified & TLS active.";
        setVerifyFeedback((prev) => ({ ...prev, [domainId]: { ok: true, message: msg } }));
        toast.success(msg);
      } else {
        const msg = d?.detail || "DNS record not propagated yet. Retry in a few minutes.";
        setVerifyFeedback((prev) => ({ ...prev, [domainId]: { ok: false, message: msg } }));
        toast.warning(msg);
      }
      await loadDomains();
    } catch {
      const msg = "DNS check failed. Try again shortly.";
      setVerifyFeedback((prev) => ({ ...prev, [domainId]: { ok: false, message: msg } }));
      toast.error(msg);
    } finally {
      setCheckingId(null);
    }
  };

  const deleteDomain = async (domainId: string) => {
    try {
      const res = await fetch(`/api/deploy/domains?id=${encodeURIComponent(domainId)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        toast.error(sanitizePublicUiError(d?.error, "Could not remove domain."));
        return;
      }
      toast.success("Domain removed.");
      await loadDomains();
    } catch {
      toast.error("Network error while removing domain.");
    }
  };

  const copyVal = (k: string, val: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedKey(k);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopiedKey(null), 1500);
  };

  if (checking || !user) {
    return (
      <div className="min-h-screen bg-[#05060A] flex items-center justify-center text-xs spx-mono text-zinc-400">
        Verifying session...
      </div>
    );
  }

  return (
    <DeployAppShell user={user} activeNav="domains">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-white">
              Domains &amp; SSL
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Automatic TLS across *.deploy.sparrowx.net and custom domains.
            </p>
          </div>
          <a
            href="/deploy/new"
            className="h-9 rounded-lg spx-silver-btn inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
          >
            <Plus className="size-3.5" />
            <span>New Project</span>
          </a>
        </div>

        {/* 1-Click Copy DNS Record Reference Card (A / CNAME / TXT) */}
        <div className="rounded-2xl spx-obsidian-card p-4 sm:p-5 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-white/[0.06] bg-[#06080E] p-3.5 flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <div className="text-[10px] spx-mono text-zinc-500">A RECORD (APEX @)</div>
              <div className="spx-mono text-emerald-400 mt-0.5 truncate">{edgeIp}</div>
            </div>
            <button
              type="button"
              aria-label="Copy A record IP"
              onClick={() => copyVal("ip", edgeIp)}
              className="size-8 rounded-md spx-ghost-btn grid place-items-center shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              {copiedKey === "ip" ? (
                <Check className="size-3.5 text-emerald-400" />
              ) : (
                <Copy className="size-3.5" />
              )}
            </button>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#06080E] p-3.5 flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <div className="text-[10px] spx-mono text-zinc-500">CNAME (SUBDOMAIN)</div>
              <div className="spx-mono text-sky-400 mt-0.5 truncate">{cnameTarget}</div>
            </div>
            <button
              type="button"
              aria-label="Copy CNAME target"
              onClick={() => copyVal("cname", cnameTarget)}
              className="size-8 rounded-md spx-ghost-btn grid place-items-center shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              {copiedKey === "cname" ? (
                <Check className="size-3.5 text-emerald-400" />
              ) : (
                <Copy className="size-3.5" />
              )}
            </button>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#06080E] p-3.5 flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <div className="text-[10px] spx-mono text-zinc-500">TXT (_SPARROWX-VERIFY)</div>
              <div className="spx-mono text-zinc-200 mt-0.5 truncate">
                sparrowx-verify={cnameTarget}
              </div>
            </div>
            <button
              type="button"
              aria-label="Copy TXT verification record"
              onClick={() => copyVal("txt", `sparrowx-verify=${cnameTarget}`)}
              className="size-8 rounded-md spx-ghost-btn grid place-items-center shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              {copiedKey === "txt" ? (
                <Check className="size-3.5 text-emerald-400" />
              ) : (
                <Copy className="size-3.5" />
              )}
            </button>
          </div>
        </div>

        <div className="rounded-2xl spx-obsidian-card overflow-hidden">
          {loading ? (
            <div className="divide-y divide-white/[0.06] animate-pulse">
              {[1, 2, 3].map((n) => (
                <div key={n} className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <div className="h-4 w-56 rounded bg-white/[0.07]" />
                    <div className="h-3 w-40 rounded bg-white/[0.04]" />
                  </div>
                  <div className="h-8 w-24 rounded-md bg-white/[0.05]" />
                </div>
              ))}
            </div>
          ) : domains.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="mx-auto size-10 rounded-xl border border-white/10 bg-white/[0.03] grid place-items-center">
                <Globe className="size-5 text-zinc-400" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-white">No domains yet</div>
                <p className="text-xs text-zinc-400">
                  Deploy a project for an instant HTTPS subdomain.
                </p>
              </div>
              <a
                href="/deploy/new"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg spx-silver-btn px-4 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                <Plus className="size-3.5" />
                <span>Deploy First Project</span>
              </a>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {domains.map((dom) => {
                const feedback = verifyFeedback[dom.id];
                const tlsLower = dom.tlsStatus.toLowerCase();
                const tlsActive = tlsLower === "active" || tlsLower === "issued" || dom.verified;
                return (
                  <div key={dom.id} className="px-5 py-4 space-y-2.5 hover:bg-white/[0.015]">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm spx-mono font-semibold text-white truncate">
                            {dom.domain}
                          </span>
                          <StatusBadge status={dom.verified ? "Active" : "Pending"} />
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] spx-mono whitespace-nowrap ${
                              tlsActive
                                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                                : "border-amber-500/25 bg-amber-500/10 text-amber-300"
                            }`}
                          >
                            {tlsActive ? (
                              <Lock className="size-2.5" />
                            ) : (
                              <ShieldCheck className="size-2.5" />
                            )}
                            <span>SSL {dom.tlsStatus}</span>
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-2">
                          <a
                            href={`/projects/${dom.projectId}`}
                            className="hover:text-white underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                          >
                            {dom.projectName}
                          </a>
                          <span>·</span>
                          <span className="spx-mono text-zinc-500">
                            {dom.isDefault
                              ? "Default Edge Host"
                              : `Target: ${dom.verificationTarget || cnameTarget}`}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          aria-label={`Copy ${dom.domain}`}
                          onClick={() => copyVal(`dom-${dom.id}`, dom.domain)}
                          className="size-8 rounded-md spx-ghost-btn grid place-items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                        >
                          {copiedKey === `dom-${dom.id}` ? (
                            <Check className="size-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                        </button>
                        {!dom.isDefault && (
                          <>
                            <button
                              type="button"
                              disabled={checkingId === dom.id}
                              onClick={() => void verifyDns(dom.id)}
                              className="h-8 rounded-md spx-ghost-btn inline-flex items-center gap-1.5 px-3 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                            >
                              <RefreshCw
                                className={`size-3 ${checkingId === dom.id ? "animate-spin" : ""}`}
                              />
                              <span>{checkingId === dom.id ? "Verifying..." : "Verify DNS"}</span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${dom.domain}`}
                              onClick={() => void deleteDomain(dom.id)}
                              className="size-8 rounded-md spx-ghost-btn hover:text-red-400 grid place-items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/40"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {feedback && (
                      <div
                        className={`rounded-lg border px-3 py-2 text-[11px] flex items-center gap-2 ${
                          feedback.ok
                            ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
                            : "border-amber-500/25 bg-amber-500/10 text-amber-200"
                        }`}
                      >
                        {feedback.ok ? (
                          <Check className="size-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <AlertCircle className="size-3.5 shrink-0 text-amber-400" />
                        )}
                        <span>{feedback.message}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </DeployAppShell>
  );
}
