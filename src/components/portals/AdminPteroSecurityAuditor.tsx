import { useCallback, useEffect, useState } from "react";
import { Ban, Loader2, RefreshCw, Save, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface SecurityPolicy {
  enabled: boolean;
  scanIntervalMinutes: number;
  enforcementMode: "audit_only" | "auto_suspend" | "auto_ban";
  cpuAbuseThresholdPct: number;
  cpuAbuseStrikes: number;
  diskAbuseThresholdPct: number;
  blockDisallowedEggs: boolean;
  detectMinerSignatures: boolean;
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

export function AdminPteroSecurityAuditor() {
  const [policy, setPolicy] = useState<SecurityPolicy | null>(null);
  const [whitelistText, setWhitelistText] = useState("");
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [banned, setBanned] = useState<BannedClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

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
        error?: string;
      };
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to load security auditor.");
      if (json.policy) {
        setPolicy(json.policy);
        setWhitelistText(json.policy.whitelistedServerIds.join(", "));
      }
      setLogs(json.logs ?? []);
      setBanned(json.bannedClients ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load Ptero Security Audit.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const postAction = async (payload: Record<string, unknown>, label: string) => {
    setBusy(label);
    try {
      const res = await fetch("/api/admin/ptero-security", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        policy?: SecurityPolicy;
        logs?: AuditLog[];
        bannedClients?: BannedClient[];
        scannedServers?: number;
        findingsCount?: number;
        actionsTaken?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Security action failed.");
        return;
      }
      if (json.policy) {
        setPolicy(json.policy);
        setWhitelistText(json.policy.whitelistedServerIds.join(", "));
      }
      if (json.logs) setLogs(json.logs);
      if (json.bannedClients) setBanned(json.bannedClients);
      if (typeof json.scannedServers === "number") {
        toast.success(
          `Scanned ${json.scannedServers} servers · ${json.findingsCount ?? 0} findings · ${json.actionsTaken ?? 0} enforced.`,
        );
      } else {
        toast.success("Security policy updated.");
      }
    } finally {
      setBusy(null);
    }
  };

  if (loading && !policy) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-[#090B11] p-6 text-sm text-zinc-400">
        <Loader2 className="size-4 animate-spin text-sky-400" /> Loading Ptero Security Auditor…
      </div>
    );
  }

  return (
    <section className="space-y-5 rounded-2xl border border-white/10 bg-[#090B11] p-5 text-zinc-100">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="size-5 text-amber-400" />
          <div>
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
            disabled={busy === "dry-scan"}
            onClick={() => void postAction({ action: "scan_now", dryRun: true }, "dry-scan")}
          >
            Dry-Run Audit
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy === "live-scan"}
            className="bg-amber-500 text-zinc-950 font-semibold hover:bg-amber-400"
            onClick={() => void postAction({ action: "scan_now", dryRun: false }, "live-scan")}
          >
            {busy === "live-scan" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Run Live Panel Scan Now
          </Button>
        </div>
      </div>

      {policy && (
        <form
          className="space-y-4 rounded-xl border border-white/10 bg-[#05060A] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const whitelistedServerIds = whitelistText
              .split(/[,\s]+/)
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isInteger(n) && n > 0);
            void postAction({ action: "update_policy", ...policy, whitelistedServerIds }, "save-policy");
          }}
        >
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-[11px] text-zinc-400 space-y-1">
              Enforcement Mode
              <select
                value={policy.enforcementMode}
                onChange={(e) =>
                  setPolicy({ ...policy, enforcementMode: e.target.value as SecurityPolicy["enforcementMode"] })
                }
                className="w-full rounded-md border border-white/10 bg-[#090B11] px-2.5 py-2 text-xs text-white"
              >
                <option value="audit_only">Audit Only (Log &amp; Alert)</option>
                <option value="auto_suspend">Auto-Suspend Abusers</option>
                <option value="auto_ban">Auto-Ban &amp; Suspend All</option>
              </select>
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              CPU Abuse Threshold (%)
              <Input
                type="number"
                value={policy.cpuAbuseThresholdPct}
                onChange={(e) => setPolicy({ ...policy, cpuAbuseThresholdPct: Number(e.target.value) })}
                className="border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              CPU Strikes Before Action
              <Input
                type="number"
                value={policy.cpuAbuseStrikes}
                onChange={(e) => setPolicy({ ...policy, cpuAbuseStrikes: Number(e.target.value) })}
                className="border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Max Free Servers / IP
              <Input
                type="number"
                value={policy.maxFreePerIp}
                onChange={(e) => setPolicy({ ...policy, maxFreePerIp: Number(e.target.value) })}
                className="border-white/10 bg-[#090B11] text-xs"
              />
            </label>
          </div>

          <label className="block text-[11px] text-zinc-400 space-y-1">
            Whitelisted Pterodactyl Server IDs (comma-separated)
            <Input
              value={whitelistText}
              onChange={(e) => setWhitelistText(e.target.value)}
              placeholder="e.g. 1, 4, 12"
              className="border-white/10 bg-[#090B11] text-xs font-mono"
            />
          </label>

          <div className="flex flex-wrap gap-4 text-xs text-zinc-200">
            {(
              [
                ["enabled", "Auto-Scan Active"],
                ["blockDisallowedEggs", "Block Disallowed Eggs"],
                ["detectMinerSignatures", "Detect Miner / DDoS Signatures"],
                ["blockMultiAccountIp", "Block Multi-Account IP Farming"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy[k]}
                  onChange={(e) => setPolicy({ ...policy, [k]: e.target.checked })}
                  className="accent-amber-500"
                />
                {label}
              </label>
            ))}
          </div>

          <Button type="submit" disabled={busy === "save-policy"} className="bg-sky-500 text-zinc-950 font-semibold">
            <Save className="size-3.5" /> Save Security Policy
          </Button>
        </form>
      )}

      {/* Manual Ban */}
      <form
        className="grid gap-2.5 rounded-xl border border-rose-500/25 bg-rose-500/5 p-4 sm:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!banEmail.trim() || !banReason.trim()) return;
          void postAction(
            {
              action: "ban_client",
              email: banEmail.trim(),
              reason: banReason.trim(),
              suspendAllServers: true,
            },
            "ban-client",
          );
          setBanEmail("");
          setBanReason("");
        }}
      >
        <Input
          type="email"
          placeholder="Abuser email to ban"
          value={banEmail}
          onChange={(e) => setBanEmail(e.target.value)}
          className="border-white/10 bg-[#090B11] text-xs sm:col-span-2"
        />
        <Input
          placeholder="Ban reason (e.g. XMRig miner)"
          value={banReason}
          onChange={(e) => setBanReason(e.target.value)}
          className="border-white/10 bg-[#090B11] text-xs sm:col-span-2"
        />
        <Button type="submit" variant="destructive" size="sm" disabled={busy === "ban-client"}>
          <Ban className="size-3.5" /> Ban &amp; Suspend
        </Button>
      </form>

      {/* Banned Accounts */}
      {banned.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-300">
            Banned Accounts ({banned.length})
          </h3>
          <div className="space-y-2">
            {banned.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-[#05060A] px-4 py-2.5 text-xs"
              >
                <div>
                  <span className="font-semibold text-white">{b.email || b.discordUsername}</span>
                  <span className="ml-2 text-rose-300">{b.banReason || "Restricted"}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void postAction(
                      { action: "unban_client", clientId: b.id, unsuspendServers: true },
                      `unban-${b.id}`,
                    )
                  }
                >
                  <ShieldCheck className="size-3.5 text-emerald-400" /> Unban &amp; Restore
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Audit Log Feed */}
      <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#05060A]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-white/10 text-[10px] uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="px-4 py-3">Severity</th>
              <th className="px-4 py-3">Rule</th>
              <th className="px-4 py-3">Server / Owner</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Evidence</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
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
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
