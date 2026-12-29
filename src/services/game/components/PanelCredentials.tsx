import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { revealPanelPassword, resetPanelPassword } from "@/services/game/lib/portal.functions";
import type { DashboardData } from "@/services/game/lib/portal-types";
import { errorText } from "@/services/game/components/hooks";

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Couldn't access clipboard"),
  );
}

export function PanelCredentials({ panel }: { panel: DashboardData["panel"] }) {
  const qc = useQueryClient();
  const [liveUsername, setLiveUsername] = useState<string | null>(panel.username);
  const [liveEmail, setLiveEmail] = useState<string | null>(panel.email ?? null);
  const [password, setPassword] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showCustomReset, setShowCustomReset] = useState(false);
  const [customPassword, setCustomPassword] = useState("");
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (panel.username) setLiveUsername(panel.username);
    if (panel.email) setLiveEmail(panel.email);
  }, [panel.username, panel.email]);

  const reveal = useMutation({
    mutationFn: () => revealPanelPassword(),
    onSuccess: (pw) => {
      setPassword(pw);
      setShown(true);
      setStatusNotice(null);
    },
    onError: (e) => {
      const msg = errorText(e);
      setStatusNotice({ tone: "error", text: msg });
      toast.error(msg);
    },
  });

  const reset = useMutation({
    mutationFn: (newPassword?: string) =>
      resetPanelPassword({ data: newPassword ? { newPassword } : {} }),
    onMutate: () => {
      setStatusNotice(null);
    },
    onSuccess: (res) => {
      const nextPassword = typeof res === "string" ? res : res.password;
      const nextUsername = typeof res === "string" ? liveUsername : res.username;
      const nextEmail = typeof res === "string" ? liveEmail : res.email;
      setPassword(nextPassword);
      setShown(true);
      if (nextUsername) setLiveUsername(nextUsername);
      if (nextEmail) setLiveEmail(nextEmail);
      setCustomPassword("");
      setShowCustomReset(false);
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      const msg = `Password reset & synced live for ${nextUsername ?? nextEmail ?? "your panel account"}.`;
      setStatusNotice({ tone: "success", text: msg });
      toast.success("Panel password reset & synced", {
        description: `Synced live to ${panel.url.replace(/^https?:\/\//, "")}.`,
      });
    },
    onError: (e) => {
      const msg = errorText(e);
      setStatusNotice({ tone: "error", text: msg });
      toast.error(msg);
    },
  });

  const handleCopy = (key: string, value: string, label: string) => {
    copy(value, label);
    setCopiedField(key);
    setTimeout(() => setCopiedField((cur) => (cur === key ? null : cur)), 1600);
  };

  const toggle = () => {
    if (password) {
      setShown((s) => !s);
      return;
    }
    reveal.mutate();
  };

  const copyPw = async () => {
    if (password) return handleCopy("pw", password, "Password");
    try {
      const pw = await reveal.mutateAsync();
      handleCopy("pw", pw, "Password");
    } catch {
      /* handled in onError */
    }
  };

  const cleanPanelHost = panel.url.replace(/^https?:\/\//, "");
  const isLinked = Boolean(liveUsername || panel.hasPassword || password);

  return (
    <div
      id="settings"
      className="rounded-2xl border border-white/[0.08] bg-[#050505] flex flex-col justify-between p-5 sm:p-6 scroll-mt-24"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/[0.08] bg-[#0A0A0A] text-zinc-200">
              <KeyRound className="size-4" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-semibold text-white">Panel Credentials</h3>
              <p className="truncate font-mono text-[11px] text-zinc-500">{cleanPanelHost}</p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold shrink-0 ${
              isLinked
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            <ShieldCheck className="size-3" /> {isLinked ? "Synced" : "Pending"}
          </span>
        </div>

        <div className="mt-5 space-y-2.5">
          {/* Panel URL */}
          <div className="rounded-xl border border-white/[0.08] bg-black p-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">Panel URL</p>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="truncate font-mono text-xs text-zinc-200 select-all">{panel.url}</span>
              <button
                type="button"
                onClick={() => handleCopy("url", panel.url, "Panel URL")}
                className="text-zinc-400 hover:text-white shrink-0 transition-colors cursor-pointer"
                aria-label="Copy panel URL"
              >
                {copiedField === "url" ? <Check className="size-4 text-emerald-400" /> : <Copy className="size-4" />}
              </button>
            </div>
          </div>

          {/* Panel Username */}
          <div className="rounded-xl border border-white/[0.08] bg-black p-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">Panel Username</p>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="truncate font-mono text-sm text-white select-all">
                {liveUsername ?? "Syncing on next reset…"}
              </span>
              {liveUsername && (
                <button
                  type="button"
                  onClick={() => handleCopy("user", liveUsername, "Username")}
                  className="text-zinc-400 hover:text-white shrink-0 transition-colors cursor-pointer"
                  aria-label="Copy username"
                >
                  {copiedField === "user" ? <Check className="size-4 text-emerald-400" /> : <Copy className="size-4" />}
                </button>
              )}
            </div>
          </div>

          {/* Synced Email */}
          {liveEmail && (
            <div className="rounded-xl border border-white/[0.08] bg-black p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">Synced Panel Email</p>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs text-zinc-300 select-all">{liveEmail}</span>
                <button
                  type="button"
                  onClick={() => handleCopy("email", liveEmail, "Email")}
                  className="text-zinc-400 hover:text-white shrink-0 transition-colors cursor-pointer"
                  aria-label="Copy email"
                >
                  {copiedField === "email" ? <Check className="size-4 text-emerald-400" /> : <Copy className="size-4" />}
                </button>
              </div>
            </div>
          )}

          {/* Panel Password */}
          <div className="rounded-xl border border-white/[0.08] bg-black p-3">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">Panel Password</p>
              <button
                type="button"
                onClick={() => setShowCustomReset((v) => !v)}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
              >
                <Settings2 className="size-3" /> {showCustomReset ? "Cancel" : "Set Custom"}
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="font-mono text-sm text-white break-all select-all">
                {shown && password
                  ? password
                  : !panel.hasPassword && !password
                    ? "Not synced yet — click Reset Password"
                    : "••••••••••••••••"}
              </span>
              <span className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={toggle}
                  disabled={reveal.isPending}
                  className="text-zinc-400 hover:text-white transition-colors cursor-pointer"
                  aria-label={shown ? "Hide password" : "Reveal password"}
                >
                  {reveal.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : shown ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={copyPw}
                  disabled={reveal.isPending}
                  className="text-zinc-400 hover:text-white transition-colors cursor-pointer"
                  aria-label="Copy password"
                >
                  {copiedField === "pw" ? <Check className="size-4 text-emerald-400" /> : <Copy className="size-4" />}
                </button>
              </span>
            </div>

            {showCustomReset && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customPassword.trim().length >= 8) {
                    reset.mutate(customPassword.trim());
                  }
                }}
                className="mt-3 flex items-center gap-2 border-t border-white/[0.08] pt-2.5"
              >
                <div className="relative flex-1">
                  <Input
                    type={showCustomInput ? "text" : "password"}
                    placeholder="New password (min 8 chars)"
                    value={customPassword}
                    onChange={(e) => setCustomPassword(e.target.value)}
                    minLength={8}
                    maxLength={64}
                    className="h-8 border-white/[0.1] bg-[#0A0A0A] pr-8 font-mono text-xs text-white placeholder:text-zinc-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCustomInput((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                    aria-label={showCustomInput ? "Hide custom password" : "Show custom password"}
                  >
                    {showCustomInput ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                </div>
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-zinc-200"
                  disabled={reset.isPending || customPassword.trim().length < 8}
                >
                  {reset.isPending ? <Loader2 className="size-3.5 animate-spin" /> : "Save"}
                </Button>
              </form>
            )}
          </div>
        </div>

        {/* Inline Reset / Reveal Feedback */}
        {statusNotice && (
          <div
            role={statusNotice.tone === "error" ? "alert" : "status"}
            className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
              statusNotice.tone === "success"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/35 bg-[#0A0505] text-rose-200"
            }`}
          >
            {statusNotice.tone === "success" ? (
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-rose-400" />
            )}
            <span className="leading-relaxed">{statusNotice.text}</span>
          </div>
        )}
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="secondary"
          className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] text-zinc-200 hover:border-white/25 hover:bg-white/[0.06] hover:text-white"
          onClick={() => reset.mutate(undefined)}
          disabled={reset.isPending}
        >
          {reset.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          <span>{reset.isPending ? "Resetting…" : "Reset Password"}</span>
        </Button>
        <Button
          asChild
          className="rounded-xl bg-white text-black font-semibold hover:bg-zinc-200"
        >
          <a href="/api/game/panel-sso?next=%2F" target="_blank" rel="noreferrer">
            Open Panel <ExternalLink className="size-3.5" />
          </a>
        </Button>
      </div>
    </div>
  );
}
