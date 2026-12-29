import React, { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { OAuthSignInButtons } from "@/services/auth/components/GoogleSignInButton";
import {
  clearSessionToken,
  issueSignedSessionToken,
  verifySessionToken,
} from "@/services/platform/lib/advanced-features";
import {
  checkMasterSsoStatus,
  clearMasterSsoSession,
} from "@/services/gateway/lib/developer-connection";

export function SubdomainAuthChip({ nextPath }: { nextPath: string }) {
  const [user, setUser] = useState<{ email: string; fullName: string } | null>(null);

  useEffect(() => {
    const local = verifySessionToken();
    if (local?.email) {
      setUser({
        email: local.email,
        fullName: local.fullName || local.email.split("@")[0] || "Operator",
      });
    }
    let active = true;
    void checkMasterSsoStatus().then((status) => {
      if (!active) return;
      if (status.status === "authenticated") {
        const sso = status.user;
        issueSignedSessionToken({
          id: sso.id,
          email: sso.email,
          fullName: sso.fullName,
          role: sso.role,
          tenantId: sso.tenantId,
        });
        setUser({
          email: sso.email,
          fullName: sso.fullName || sso.email.split("@")[0] || "Operator",
        });
      } else if (status.status === "unauthenticated") {
        clearSessionToken();
        setUser(null);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  if (user) {
    return (
      <div className="inline-flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-mono text-emerald-200">
        <span className="size-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline max-w-[140px] truncate">{user.email}</span>
        <button
          type="button"
          onClick={async () => {
            clearSessionToken();
            setUser(null);
            await clearMasterSsoSession();
          }}
          title={`Sign out (${user.email})`}
          aria-label="Sign out"
          className="text-zinc-300 hover:text-white cursor-pointer"
        >
          <LogOut className="size-3.5" />
        </button>
      </div>
    );
  }

  return (
    <OAuthSignInButtons
      nextPath={nextPath}
      layout="row"
      compact
      googleLabel="Google"
      githubLabel="GitHub"
      className="flex"
    />
  );
}
