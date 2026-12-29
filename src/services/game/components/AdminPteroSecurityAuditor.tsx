import { useCallback, useEffect, useState } from "react";
import { Ban, CheckCircle2, Loader2, RefreshCw, Save, ShieldAlert, ShieldCheck, Trash2, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface SecurityPolicy {
  enabled: boolean;
  scanIntervalMinutes: number;
  enforcementMode: "audit_only" | "auto_suspend" | "auto_ban" | "auto_purge";
  cpuAbuseThresholdPct: number;
  cpuAbuseStrikes: number;
  diskAbuseThresholdPct: number;
  blockDisallowedEggs: boolean;
  detectMinerSignatures: boolean;
  detectGhostRunners: boolean;
  autoPurgeGhostRunners: boolean;
  antiAltAutoBan: boolean;
  blockDisposableEmails: boolean;
  blockDeviceFingerprintAlts: boolean;
  minDiscordAccountAgeDays: number;
  maxFreePerSubnet: number;
  blockVpnProxy: boolean;
  blockMultiAccountIp: boolean;
  maxFreePerIp: number;
  whitelistedServerIds: number[];
}

interface AuditLog {
  id: string;
  pteroServerId: number | null;
  serverIdent: string | null;
  clientEmail: string | null;
  ruleCode: string;
  severity: "low" | "medium" | "high" | "critical";
  actionTaken: string;
  evidence: Record<string, unknown>;
  createdAt: string;
}

interface BannedClient {
  id: string;
  email: string | null;
  discordUsername: string;
  banReason: string | null;
  bannedAt: string | null;
}

interface UnbannedClient {
  id: string;
  clientId: string | null;
  email: string | null;
  actor: string;
  restoredCount: number;
  unbannedAt: string;
}

export function AdminPteroSecurityAuditor() {
  const [policy, setPolicy] = useState<SecurityPolicy | null>(null);
  const [whitelistText, setWhitelistText] = useState("");
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [banned, setBanned] = useState<BannedClient[]>([]);
  const [unbannedHistory, setUnbannedHistory] = useState<UnbannedClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const isBusy = busy !== null;

  const [banEmail, setBanEmail] = useState("");
  const [banReason, setBanReason] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/ptero-security", {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        policy?: SecurityPolicy;
        logs?: AuditLog[];
        bannedClients?: BannedClient[];
        unbannedHistory?: UnbannedClient[];
        error?: string;
      };
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to load security auditor.");
      if (json.policy) {
        setPolicy(json.policy);
        setWhitelistText(json.policy.whitelistedServerIds.join(", "));
      }
      setLogs(json.logs ?? []);
      setBanned(json.bannedClients ?? []);
      setUnbannedHistory(json.unbannedHistory ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load Ptero Security Audit.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const postAction = async (payload: Record<string, unknown>, label: string): Promise<boolean> => {
    setBusy(label);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/ptero-security", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const rawText = await res.text();
      let json: {
        ok?: boolean;
        policy?: SecurityPolicy;
        logs?: AuditLog[];
        bannedClients?: BannedClient[];
        unbannedHistory?: UnbannedClient[];
        scannedServers?: number;
        findingsCount?: number;
        actionsTaken?: number;
        purgedCount?: number;
        error?: string;
        message?: string;
        backendNote?: string;
      } = {};
      try {
        json = rawText ? (JSON.parse(rawText) as typeof json) : {};
      } catch {
        throw new Error(`Unexpected server response (${res.status})`);
      }
      if (!res.ok || !json.ok) {
        const errText = json.error || `Security action failed (${res.status}).`;
        setNotice({ tone: "err", text: errText });
        toast.error(errText);
        return false;
      }
      if (json.policy) {
        setPolicy(json.policy);
        setWhitelistText(json.policy.whitelistedServerIds.join(", "));
      }
      if (json.logs) setLogs(json.logs);
      if (json.bannedClients) setBanned(json.bannedClients);
      if (json.unbannedHistory) setUnbannedHistory(json.unbannedHistory);

      const extra = json.backendNote || json.message;
      let okText = extra || "Security policy updated.";
      if (typeof json.scannedServers === "number") {
        okText = `Scanned ${json.scannedServers} servers · ${json.findingsCount ?? 0} findings · ${json.actionsTaken ?? 0} enforced (${json.purgedCount ?? 0} purged).`;
      } else if (payload.operation === "purge") {
        okText = extra || `Server #${String(payload.pteroServerId)} terminated & permanently purged.`;
      } else if (payload.action === "ban_client") {
        okText = extra || `Banned ${String(payload.email || payload.clientId)} & suspended linked servers.`;
      } else if (payload.action === "unban_client") {
        okText = extra || "Account unbanned & servers restored.";
      }
      setNotice({ tone: "ok", text: okText });
      toast.success(okText);
      return true;
    } catch (err) {
      const errText = err instanceof Error ? err.message : "Security request failed.";
      setNotice({ tone: "err", text: errText });
      toast.error(errText);
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (loading && !policy) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#050505] p-6 text-sm text-zinc-400">
        <Loader2 className="size-4 animate-spin text-zinc-400" /> Loading Ptero Security Auditor…
      </div>
    );
  }

  return (
    <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-5 text-zinc-100 min-w-0 max-w-full overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <ShieldAlert className="size-5 text-amber-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-white">
              Pterodactyl Real-Time Security Audit &amp; Auto-Ban
            </h2>
            <p className="text-xs text-zinc-400">
              Automatically detects blocked eggs, crypto-miners, DDoS/tunnel tools, CPU pegging, and multi-account IP farming.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="min-h-[44px] sm:min-h-0"
            disabled={loading}
            onClick={() => void loadAll()}
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="min-h-[44px] sm:min-h-0"
            disabled={isBusy}
            onClick={() => void postAction({ action: "scan_now", dryRun: true }, "dry-scan")}
          >
            {busy === "dry-scan" && <Loader2 className="size-3.5 animate-spin" />}
            Dry-Run Audit
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isBusy}
            className="min-h-[44px] sm:min-h-0 bg-amber-500 text-zinc-950 font-semibold hover:bg-amber-400"
            onClick={() => void postAction({ action: "scan_now", dryRun: false }, "live-scan")}
          >
            {busy === "live-scan" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Run Live Panel Scan Now
          </Button>
        </div>
      </div>

      {notice && (
        <div
          role={notice.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
            notice.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <span className="flex items-center gap-2 min-w-0 break-words">
            {notice.tone === "ok" ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="size-4 shrink-0 text-rose-400" />
            )}
            <span>{notice.text}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setNotice(null)}
            className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {policy && (
        <form
          className="space-y-4 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const whitelistedServerIds = whitelistText
              .split(/[,\s]+/)
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isInteger(n) && n > 0);
            void postAction({ action: "update_policy", ...policy, whitelistedServerIds }, "save-policy");
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-[11px] text-zinc-400 space-y-1">
              Enforcement Mode
              <select
                value={policy.enforcementMode}
                onChange={(e) =>
                  setPolicy({ ...policy, enforcementMode: e.target.value as SecurityPolicy["enforcementMode"] })
                }
                className="h-11 sm:h-9 w-full rounded-md border border-white/[0.08] bg-[#000000] px-2.5 py-2 text-xs text-white"
              >
                <option value="audit_only">Audit Only (Log &amp; Alert)</option>
                <option value="auto_suspend">Auto-Suspend Abusers</option>
                <option value="auto_ban">Auto-Ban &amp; Suspend All</option>
                <option value="auto_purge">Auto-Purge (Kill + Permanently Delete + Ban)</option>
              </select>
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              CPU Abuse Threshold (%)
              <Input
                type="number"
                value={policy.cpuAbuseThresholdPct}
                onChange={(e) => setPolicy({ ...policy, cpuAbuseThresholdPct: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              CPU Strikes Before Action
              <Input
                type="number"
                value={policy.cpuAbuseStrikes}
                onChange={(e) => setPolicy({ ...policy, cpuAbuseStrikes: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Max Free Servers / IP
              <Input
                type="number"
                value={policy.maxFreePerIp}
                onChange={(e) => setPolicy({ ...policy, maxFreePerIp: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Max Free Servers / Subnet (/24)
              <Input
                type="number"
                value={policy.maxFreePerSubnet}
                onChange={(e) => setPolicy({ ...policy, maxFreePerSubnet: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Min Discord Account Age (Days)
              <Input
                type="number"
                value={policy.minDiscordAccountAgeDays}
                onChange={(e) =>
                  setPolicy({ ...policy, minDiscordAccountAgeDays: Number(e.target.value) })
                }
                className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs"
              />
            </label>
          </div>

          <label className="block text-[11px] text-zinc-400 space-y-1">
            Whitelisted Pterodactyl Server IDs (comma-separated)
            <Input
              value={whitelistText}
              onChange={(e) => setWhitelistText(e.target.value)}
              placeholder="e.g. 1, 4, 12"
              className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs font-mono"
            />
          </label>

          <div className="flex flex-wrap gap-3 sm:gap-4 text-xs text-zinc-200">
            {(
              [
                ["enabled", "Auto-Scan Active"],
                ["blockDisallowedEggs", "Block Disallowed Eggs"],
                ["detectMinerSignatures", "Detect Miner / DDoS Signatures"],
                ["detectGhostRunners", "Detect Ghost Runners (Orphans, CI Runners, Hidden Daemons)"],
                ["autoPurgeGhostRunners", "Auto-Terminate & Purge Ghost Runners"],
                ["blockMultiAccountIp", "Block Multi-Account IP Farming"],
                ["antiAltAutoBan", "Auto-Ban Confirmed Alt Accounts"],
                ["blockDeviceFingerprintAlts", "Block Same-Device / Cookie Alts"],
                ["blockDisposableEmails", "Block Disposable / Temp Emails"],
                ["blockVpnProxy", "Block Tor / Proxy Headers"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="min-h-[36px] sm:min-h-0 inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy[k]}
                  onChange={(e) => setPolicy({ ...policy, [k]: e.target.checked })}
                  className="accent-amber-500 shrink-0"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <Button type="submit" disabled={isBusy} className="w-full sm:w-auto min-h-[44px] sm:min-h-0 bg-white text-black font-semibold hover:bg-zinc-200">
            {busy === "save-policy" ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save Security Policy
          </Button>
        </form>
      )}

      {/* Manual Ban */}
      <form
        className="grid grid-cols-1 gap-2.5 rounded-xl border border-rose-500/25 bg-[#0A0505] p-4 sm:grid-cols-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!banEmail.trim() || !banReason.trim()) return;
          if (
            !window.confirm(
              `Ban ${banEmail.trim()} and suspend ALL their Pterodactyl game servers?\n\nReason: ${banReason.trim()}`,
            )
          ) {
            return;
          }
          const ok = await postAction(
            {
              action: "ban_client",
              email: banEmail.trim(),
              reason: banReason.trim(),
              suspendAllServers: true,
            },
            "ban-client",
          );
          if (ok) {
            setBanEmail("");
            setBanReason("");
          }
        }}
      >
        <Input
          type="email"
          placeholder="Abuser email to ban"
          value={banEmail}
          onChange={(e) => setBanEmail(e.target.value)}
          className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs sm:col-span-2"
        />
        <Input
          placeholder="Ban reason (e.g. XMRig miner)"
          value={banReason}
          onChange={(e) => setBanReason(e.target.value)}
          className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs sm:col-span-2"
        />
        <Button type="submit" variant="destructive" size="sm" className="min-h-[44px] sm:min-h-0" disabled={isBusy}>
          {busy === "ban-client" ? <Loader2 className="size-3.5 animate-spin" /> : <Ban className="size-3.5" />} Ban &amp; Suspend
        </Button>
      </form>

      {/* Active Ban List & Unban History */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-2 rounded-xl border border-rose-500/25 bg-[#0A0A0A] p-4">
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-300">
            <Ban className="size-3.5" /> Active Ban List ({banned.length})
          </h3>
          {banned.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">No accounts are currently banned.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {banned.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white truncate">
                      {b.email || b.discordUsername}
                    </p>
                    <p className="text-[11px] text-rose-300">
                      {b.banReason || "Restricted"}
                      {b.bannedAt ? ` · ${new Date(b.bannedAt).toLocaleDateString("en-IN")}` : ""}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={isBusy}
                    onClick={() =>
                      void postAction(
                        { action: "unban_client", clientId: b.id, unsuspendServers: true },
                        `unban-${b.id}`,
                      )
                    }
                  >
                    {busy === `unban-${b.id}` ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="size-3.5 text-emerald-400" />
                    )}
                    Unban &amp; Restore
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-2 rounded-xl border border-emerald-500/25 bg-[#0A0A0A] p-4">
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
            <ShieldCheck className="size-3.5" /> Unban List / History ({unbannedHistory.length})
          </h3>
          {unbannedHistory.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">No accounts have been unbanned yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {unbannedHistory.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white truncate">{u.email || u.clientId || "Account"}</p>
                    <p className="text-[11px] text-emerald-300">
                      Unbanned by {u.actor} · {u.restoredCount} server(s) restored
                    </p>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-400">
                    {new Date(u.unbannedAt).toLocaleDateString("en-IN")}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Audit Log Feed */}
      <div className="overflow-x-auto max-w-full rounded-xl border border-white/[0.08] bg-[#0A0A0A]">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="border-b border-white/10 text-[10px] uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="px-4 py-3">Severity</th>
              <th className="px-4 py-3">Rule</th>
              <th className="px-4 py-3">Server / Owner</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Evidence</th>
              <th className="px-4 py-3 text-right">Moderation</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                  No abuse incidents logged. Run a scan above to verify live Panel servers.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase ${
                        l.severity === "critical"
                          ? "bg-rose-500/20 text-rose-300"
                          : l.severity === "high"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-sky-500/20 text-sky-300"
                      }`}
                    >
                      {l.severity}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-white">{l.ruleCode}</td>
                  <td className="px-4 py-2.5 text-zinc-300">
                    {l.pteroServerId ? `#${l.pteroServerId}` : "Global"} · {l.clientEmail || "—"}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-emerald-300">{l.actionTaken}</td>
                  <td className="px-4 py-2.5 font-mono text-[10px] text-zinc-400 max-w-xs truncate">
                    {JSON.stringify(l.evidence)}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {l.pteroServerId && !l.actionTaken.includes("purged") ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={isBusy}
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Kill and PERMANENTLY PURGE Pterodactyl Server #${l.pteroServerId} and its volumes? This cannot be undone.`,
                            )
                          ) {
                            return;
                          }
                          void postAction(
                            {
                              action: "moderate_server",
                              pteroServerId: l.pteroServerId,
                              serverIdent: l.serverIdent || undefined,
                              operation: "purge",
                              reason: `Manual purge from audit finding (${l.ruleCode})`,
                              banOwner: true,
                            },
                            `purge-${l.pteroServerId}`,
                          );
                        }}
                      >
                        {busy === `purge-${l.pteroServerId}` ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="size-3.5" />
                        )}
                        Purge
                      </Button>
                    ) : (
                      <span className="text-[10px] text-zinc-500">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
