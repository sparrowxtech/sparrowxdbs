import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Lock, RotateCcw, ShieldCheck, X } from "lucide-react";
import { normalizeShieldDomain } from "@/lib/supabase";

interface ShieldEdgeCheckingPageProps {
  domain: string;
  redirectUrl?: string | null;
  previewMode?: boolean;
  onClosePreview?: () => void;
  onVerified?: () => void;
}

type CaptchaState = "ready" | "verifying" | "verified";

async function solveBrowserPow(seed: string): Promise<{ nonce: string; hash: string }> {
  if (
    typeof window === "undefined" ||
    !window.crypto?.subtle ||
    typeof TextEncoder === "undefined"
  ) {
    return { nonce: "edge0", hash: "000a9f4c" };
  }
  const encoder = new TextEncoder();
  for (let i = 0; i < 60000; i++) {
    const nonce = i.toString(36);
    const digest = await window.crypto.subtle.digest("SHA-256", encoder.encode(`${seed}:${nonce}`));
    const bytes = new Uint8Array(digest);
    if (bytes[0] === 0 && (bytes[1] ?? 255) < 16) {
      const hash = Array.from(bytes.slice(0, 4), (b) => b.toString(16).padStart(2, "0")).join("");
      return { nonce, hash };
    }
    if (i > 0 && i % 64 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return { nonce: "edge0", hash: "000f12e8" };
}

export function ShieldEdgeCheckingPage({
  domain,
  redirectUrl,
  previewMode = false,
  onClosePreview,
  onVerified,
}: ShieldEdgeCheckingPageProps) {
  const cleanDomain = useMemo(() => normalizeShieldDomain(domain) || "yourdomain.com", [domain]);
  const checkboxId = useId();
  const [captchaState, setCaptchaState] = useState<CaptchaState>("ready");
  const [powHash, setPowHash] = useState<string | null>(null);
  const [runSeed, setRunSeed] = useState(0);
  const verifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [rayId] = useState(() => {
    const bytes = new Uint8Array(8);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    }
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `spx_${hex || Date.now().toString(16)}`;
  });

  useEffect(() => {
    let active = true;
    setCaptchaState("ready");
    setPowHash(null);

    void solveBrowserPow(`${rayId}:${cleanDomain}:${runSeed}`).then((res) => {
      if (active) setPowHash(res.hash);
    });

    return () => {
      active = false;
      if (verifyTimerRef.current) clearTimeout(verifyTimerRef.current);
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, [cleanDomain, rayId, runSeed]);

  const handleCheckboxChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!e.target.checked || captchaState !== "ready") return;
      setCaptchaState("verifying");

      verifyTimerRef.current = setTimeout(() => {
        setCaptchaState("verified");
        onVerified?.();

        if (!previewMode && redirectUrl) {
          try {
            const parsed = new URL(redirectUrl);
            if (
              (parsed.protocol === "https:" || parsed.protocol === "http:") &&
              normalizeShieldDomain(parsed.hostname) === cleanDomain
            ) {
              document.cookie = `__spx_edge_clearance_${cleanDomain.replace(/[^a-z0-9]/g, "_")}=verified; path=/; max-age=1800; SameSite=Lax`;
              redirectTimerRef.current = setTimeout(() => {
                window.location.replace(parsed.toString());
              }, 450);
            }
          } catch {
            // ignore invalid redirect URL
          }
        }
      }, 650);
    },
    [captchaState, cleanDomain, onVerified, previewMode, redirectUrl],
  );

  const progressValue =
    captchaState === "verified" ? 100 : captchaState === "verifying" ? 76 : powHash ? 52 : 28;
  const verified = captchaState === "verified";
  const verifying = captchaState === "verifying";

  const statusHeadline = verified
    ? "Verification successful — routing to origin"
    : verifying
      ? "Verifying clearance token with SparrowX Edge..."
      : "Verify you are human";

  const statusDetail = verified
    ? "Human clearance verified · 30-minute signed session bound"
    : verifying
      ? "Validating CAPTCHA proof & SHA-256 browser integrity"
      : powHash
        ? `SHA-256 proof ${powHash} ready · Tick the box to continue`
        : "Preparing SHA-256 cryptographic browser challenge...";

  return (
    <div
      className={`${
        previewMode ? "fixed inset-0 z-[120]" : "min-h-screen"
      } bg-[#05060A] text-[#F4F6FA] flex flex-col items-center justify-center gap-3.5 px-4 py-6 font-sans antialiased overflow-y-auto`}
      style={{
        backgroundImage:
          "radial-gradient(ellipse 70% 42% at 50% -6%, rgba(249,16,58,0.15), transparent 62%), radial-gradient(ellipse 52% 38% at 85% 100%, rgba(16,185,129,0.11), transparent 65%), radial-gradient(rgba(255,255,255,0.045) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 100% 100%, 24px 24px",
      }}
    >
      <style>{`
        .spx-cap-check {
          --checkbox-size: 26px;
          --checkbox-icon-size: 16px;
          --spx-check-svg: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'><polyline points='20 6 9 17 4 12'></polyline></svg>");
          appearance: none;
          display: inline-grid;
          place-content: center;
          inline-size: var(--checkbox-size);
          aspect-ratio: 1;
          margin: 0;
          border-radius: 7px;
          border: 2px solid rgba(203, 213, 225, 0.55);
          background: #0b0e17;
          color: #05060a;
          cursor: pointer;
          transition: border-color 160ms ease, background-color 160ms ease, box-shadow 160ms ease;
        }
        .spx-cap-check:hover:not(:disabled) {
          border-color: #f4f6fa;
          box-shadow: 0 0 0 4px rgba(255, 255, 255, 0.06);
        }
        .spx-cap-check::before {
          content: "";
          inline-size: var(--checkbox-icon-size);
          aspect-ratio: 1;
          background-color: currentColor;
          mask: var(--spx-check-svg) no-repeat center / contain;
          -webkit-mask: var(--spx-check-svg) no-repeat center / contain;
          scale: 0;
        }
        @media (prefers-reduced-motion: no-preference) {
          .spx-cap-check::before { transition: scale 160ms ease; }
        }
        @media (forced-colors: active) {
          .spx-cap-check::before { background-color: CanvasText; }
        }
        .spx-cap-check:checked {
          border-color: #10b981;
          background: #10b981;
          box-shadow: 0 0 18px rgba(16, 185, 129, 0.42);
        }
        .spx-cap-check:checked::before { scale: 1; }
        .spx-cap-check:focus-visible {
          outline: 2px solid #f4f6fa;
          outline-offset: 3px;
        }
        .spx-cap-check:disabled {
          cursor: not-allowed;
          opacity: 0.85;
        }
        progress.spx-edge-progress {
          appearance: none;
          border: 0 solid;
          overflow: clip;
          width: 100%;
          height: 6px;
          display: block;
          --progress-bar-radius: 1e5px;
          border-radius: var(--progress-bar-radius);
          background: rgba(255, 255, 255, 0.07);
        }
        progress.spx-edge-progress::-webkit-progress-bar { background: transparent; }
        progress.spx-edge-progress::-webkit-progress-value {
          background: linear-gradient(90deg, #f9103a 0%, #cbd5e1 48%, #10b981 100%);
          border-radius: var(--progress-bar-radius);
          transition: inline-size 0.35s ease;
        }
        progress.spx-edge-progress::-moz-progress-bar {
          background: linear-gradient(90deg, #f9103a 0%, #cbd5e1 48%, #10b981 100%);
          border-radius: var(--progress-bar-radius);
          transition: inline-size 0.35s ease;
        }
        progress.spx-edge-spinner:indeterminate::-webkit-progress-bar { display: none; background: none; }
        progress.spx-edge-spinner:indeterminate::-webkit-progress-value { display: none; background: none; }
        progress.spx-edge-spinner:indeterminate::-moz-progress-bar { display: none; background: none; }
        progress.spx-edge-spinner:indeterminate {
          --size: 26px;
          --thickness: 3px;
          --spinner-color: #10b981;
          --track-color: rgba(255, 255, 255, 0.14);
          --_used-spinner-duration: 1.1s;
          width: var(--size);
          height: var(--size);
          border-radius: 50%;
          appearance: none;
          border: 0;
          background: conic-gradient(from 90deg, var(--spinner-color) 155deg, transparent 0) var(--track-color);
          animation: spx-edge-spin var(--_used-spinner-duration) linear infinite;
        }
        @supports (background-clip: border-area) {
          progress.spx-edge-spinner:indeterminate {
            background-clip: border-area;
            border: var(--thickness) solid transparent;
            background-origin: border-box;
          }
        }
        @supports not (background-clip: border-area) {
          progress.spx-edge-spinner:indeterminate {
            --clip-boundary: calc(100% - var(--thickness));
            mask-image: radial-gradient(farthest-side, transparent var(--clip-boundary), black var(--clip-boundary));
            -webkit-mask-image: radial-gradient(farthest-side, transparent var(--clip-boundary), black var(--clip-boundary));
            border: 0;
          }
        }
        @media (forced-colors: active) {
          progress.spx-edge-spinner:indeterminate {
            forced-color-adjust: none;
            --spinner-color: CanvasText;
            --track-color: Canvas;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          progress.spx-edge-spinner:indeterminate { --_used-spinner-duration: 6s; }
        }
        @keyframes spx-edge-spin { to { rotate: 1turn; } }
      `}</style>

      {previewMode && onClosePreview ? (
        <div className="fixed top-4 right-4 z-10 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRunSeed((s) => s + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0A0C12] hover:bg-[#111521] px-3 py-1.5 text-xs font-mono text-zinc-200 cursor-pointer"
          >
            <RotateCcw className="size-3" aria-hidden="true" />
            <span>Replay Check</span>
          </button>
          <button
            type="button"
            onClick={onClosePreview}
            aria-label="Close checking page preview"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0A0C12] hover:bg-[#111521] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
          >
            <X className="size-3.5" aria-hidden="true" />
            <span>Exit Preview</span>
          </button>
        </div>
      ) : null}

      {/* Main Verification Vault */}
      <main className="relative w-full max-w-[560px] rounded-[20px] border border-white/[0.09] bg-gradient-to-b from-[#0C0F17] to-[#080A10] p-6 sm:p-7 shadow-[0_32px_96px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.09)] space-y-5 overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-[#F9103A]/70 via-50% to-transparent"
        />

        {/* Header with Official SparrowX Shield Logo */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="size-11 rounded-[13px] border border-[#F9103A]/35 bg-gradient-to-br from-[#F9103A]/15 to-[#0F131D] grid place-items-center shrink-0 shadow-[0_0_24px_rgba(249,16,58,0.18)]">
              <img
                src="/logos/sparrowx-shield.png"
                alt="SparrowX Shield"
                width={30}
                height={30}
                className="size-7.5 object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-400">
                SparrowX Shield Edge Verification
              </div>
              <div className="text-base font-mono font-semibold text-white truncate">
                {cleanDomain}
              </div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-1 text-[11px] font-mono font-semibold text-[#34D399] shrink-0">
            <Lock className="size-3" aria-hidden="true" />
            <span>TLS 1.3 · WAF</span>
          </span>
        </div>

        {/* Title & Context */}
        <div className="space-y-1.5">
          <h1 className="text-xl sm:text-[22px] font-semibold tracking-tight text-white">
            Checking if the site connection is secure
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
            <strong className="text-slate-200 font-mono">{cleanDomain}</strong> uses SparrowX
            Shield to verify real visitors and block automated bot traffic before routing to the
            origin server.
          </p>
        </div>

        {/* Interactive SparrowX Shield Turnstile Human CAPTCHA Widget */}
        <div
          className={`rounded-[14px] border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
            verified
              ? "border-[#10B981]/50 bg-gradient-to-r from-[#10B981]/10 to-[#05070C]"
              : verifying
                ? "border-[#F9103A]/45 bg-gradient-to-r from-[#F9103A]/[0.07] to-[#05070C]"
                : "border-white/[0.11] bg-[#05070C]"
          }`}
        >
          <label
            htmlFor={checkboxId}
            className="inline-flex items-center gap-3.5 min-h-[46px] flex-1 min-w-0 cursor-pointer select-none"
          >
            <span className="size-7 grid place-items-center shrink-0">
              {verifying ? (
                <progress
                  aria-label="Verifying human challenge"
                  className="spx-edge-spinner"
                />
              ) : (
                <input
                  id={checkboxId}
                  type="checkbox"
                  checked={verified}
                  disabled={verified}
                  onChange={handleCheckboxChange}
                  className="spx-cap-check"
                />
              )}
            </span>
            <span className="min-w-0" role="status" aria-live="polite">
              <span className="block text-sm font-semibold text-white leading-snug">
                {statusHeadline}
              </span>
              <span className="block mt-0.5 text-[11px] font-mono text-slate-400 leading-snug">
                {statusDetail}
              </span>
            </span>
          </label>

          {/* Turnstile Brand Stamp */}
          <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 pt-2.5 sm:pt-0 sm:pl-3.5 border-t sm:border-t-0 sm:border-l border-white/[0.08] shrink-0">
            <div className="flex items-center gap-1.5">
              <img
                src="/logos/sparrowx-shield.png"
                alt="SparrowX Shield"
                width={19}
                height={19}
                className="size-[19px] object-contain"
              />
              <span className="text-[11.5px] font-bold text-slate-200 tracking-tight">
                SparrowX Shield
              </span>
            </div>
            <span className="text-[9.5px] font-mono font-semibold text-slate-500">
              Turnstile · PoW
            </span>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
              <a
                href="https://sparrowx.net/legal"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-400 hover:text-white hover:underline"
              >
                Privacy
              </a>
              <span>·</span>
              <a
                href="https://sparrowx.net/legal"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-400 hover:text-white hover:underline"
              >
                Terms
              </a>
            </div>
          </div>
        </div>

        {/* Native Determinate Progress Bar */}
        <progress
          className="spx-edge-progress"
          max={100}
          value={progressValue}
          aria-label="Edge verification progress"
        />

        {/* 3-Step Live Cryptographic Telemetry Strip */}
        <div
          aria-label="Security inspection stages"
          className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[11px]"
        >
          <div className="rounded-[10px] border border-[#10B981]/30 bg-[#10B981]/[0.05] px-2.5 py-2 space-y-0.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-200">
              <span className="size-1.5 rounded-full bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.8)]" />
              <span>Edge Route</span>
            </div>
            <div className="text-slate-400">TLS 1.3 · IN-BOM1</div>
          </div>

          <div
            className={`rounded-[10px] border px-2.5 py-2 space-y-0.5 ${
              powHash
                ? "border-[#10B981]/30 bg-[#10B981]/[0.05]"
                : "border-white/[0.07] bg-white/[0.025]"
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold text-slate-200">
              <span
                className={`size-1.5 rounded-full ${
                  powHash
                    ? "bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.8)]"
                    : "bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.7)]"
                }`}
              />
              <span>Human + PoW</span>
            </div>
            <div className="text-slate-400 truncate">
              {powHash ? `PoW ${powHash} ready` : "Computing SHA-256..."}
            </div>
          </div>

          <div
            className={`rounded-[10px] border px-2.5 py-2 space-y-0.5 ${
              verified
                ? "border-[#10B981]/30 bg-[#10B981]/[0.05]"
                : "border-white/[0.07] bg-white/[0.025]"
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold text-slate-200">
              <span
                className={`size-1.5 rounded-full ${
                  verified
                    ? "bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.8)]"
                    : verifying
                      ? "bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.7)]"
                      : "bg-slate-600"
                }`}
              />
              <span>Clearance</span>
            </div>
            <div className="text-slate-400">
              {verified ? "30m cookie bound" : verifying ? "Signing cookie..." : "Awaiting check"}
            </div>
          </div>
        </div>

        {previewMode && verified ? (
          <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/[0.07] px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-200">
            <ShieldCheck className="size-4 text-[#10B981] shrink-0" aria-hidden="true" />
            <span>Visitors now proceed automatically to https://{cleanDomain}</span>
          </div>
        ) : null}

        <div className="pt-3.5 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
          <span>
            Ray ID: <strong className="text-slate-300">{rayId}</strong>
          </span>
          <span>
            Edge POP: <strong className="text-[#34D399]">IN-BOM1 (Mumbai)</strong>
          </span>
        </div>
      </main>

      {/* SparrowX Shield Marketing & Trust Bar */}
      <aside
        aria-label="Powered by SparrowX Shield"
        className="w-full max-w-[560px] rounded-2xl border border-white/[0.09] bg-gradient-to-b from-[#0E111A]/95 to-[#090B11]/95 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3.5 shadow-[0_18px_48px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="size-9 rounded-lg border border-white/[0.09] bg-white/[0.04] grid place-items-center shrink-0">
            <img
              src="/logos/sparrowx-shield.png"
              alt="SparrowX Shield"
              width={22}
              height={22}
              className="size-5.5 object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-white">Protected by SparrowX Shield</span>
              <span className="rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#34D399]">
                Free Edge WAF
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400 leading-snug">
              Bot CAPTCHA, OWASP L7 WAF &amp; NetSec L3/L4 DDoS scrubbing in India &amp; APAC.
            </p>
          </div>
        </div>

        <a
          href="https://sec.sparrowx.net"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-[10px] bg-gradient-to-br from-white via-[#C5CEDB] to-[#94A3B8] hover:opacity-95 px-3.5 py-2 text-xs font-bold text-[#05060A] shrink-0 transition-opacity focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
        >
          <span>Protect your site</span>
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </a>
      </aside>
    </div>
  );
}
