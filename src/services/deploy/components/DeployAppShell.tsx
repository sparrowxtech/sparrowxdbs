import React, { useEffect, useState } from "react";
import { Command } from "cmdk";
import {
  Activity,
  BarChart3,
  BookOpen,
  ChevronDown,
  ExternalLink,
  GitBranch,
  Globe,
  LayoutGrid,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Server,
  Terminal,
  User,
  X,
} from "lucide-react";
import { Toaster } from "sonner";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { clearSessionToken } from "@/services/platform/lib/advanced-features";
import { clearMasterSsoSession } from "@/services/gateway/lib/developer-connection";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { buildGithubLoginHref } from "@/services/auth/components/GoogleSignInButton";
import { ServiceConfigGuard } from "@/components/ui/NotConfiguredNotice";
import type { DeploySessionUser } from "@/services/deploy/components/deploy-ui";
import { SparrowxWalletPill } from "@/services/billing/components/SparrowxWalletPill";
import {
  PaymenterSidebarBillingLinks,
  ServiceBillingDrawer,
  type BillingDrawerMode,
} from "@/services/billing/components/ServiceBillingDrawer";

export interface CommandPaletteProject {
  id: string;
  name: string;
  slug: string;
  status: string;
}

export interface DeployAppShellProps {
  user: DeploySessionUser;
  activeNav: "overview" | "deployments" | "domains" | "usage";
  breadcrumbProject?: string;
  projects?: CommandPaletteProject[];
  onQuickRedeploy?: (projectId: string) => void;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { id: "overview", label: "Overview", href: "/deploy", icon: LayoutGrid },
  { id: "deployments", label: "Deployments", href: "/deployments", icon: Rocket },
  { id: "domains", label: "Domains & SSL", href: "/domains", icon: Globe },
  { id: "usage", label: "Usage & Quotas", href: "/usage", icon: BarChart3 },
] as const;

export function DeployAppShell({
  user,
  activeNav,
  breadcrumbProject,
  projects = [],
  onQuickRedeploy,
  children,
}: DeployAppShellProps) {
  const [cmdOpen, setCmdOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [billingDrawer, setBillingDrawer] = useState<BillingDrawerMode>({ open: false });
  const { resolvedTheme: dashTheme } = useDashboardTheme(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((open) => !open);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
        setUserMenuOpen(false);
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleSignOut = async () => {
    clearSessionToken();
    await clearMasterSsoSession();
    window.location.replace("/login?next=/deploy");
  };

  const initials = (user.fullName || user.email)
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div
      className="spx-dash-root min-h-[100dvh] bg-[#05060A] text-[#E2E8F0] font-sans antialiased flex flex-col overflow-x-clip"
      data-dash-theme={dashTheme}
    >
      <Toaster theme={dashTheme} position="bottom-right" richColors />

      {/* 56px Glassmorphic Top Bar */}
      <header className="sticky top-0 z-40 h-14 border-b border-white/[0.07] bg-[#05060A]/80 backdrop-blur-md">
        <div className="h-full px-3 sm:px-4 lg:px-5 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left: Mobile Drawer Trigger + SparrowX Mark + Workspace Breadcrumb */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden size-11 sm:size-9 rounded-md spx-ghost-btn grid place-items-center cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <Menu className="size-4" />
            </button>

            <a
              href="/deploy"
              aria-label="SparrowX Deploy Home"
              className="flex items-center gap-2 shrink-0 hover:opacity-90 transition-opacity rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Deploy"
                width={28}
                height={28}
                fetchPriority="high"
                decoding="async"
                className="size-7 object-contain shrink-0 drop-shadow-[0_2px_10px_rgba(255,255,255,0.2)]"
              />
              <span className="text-sm font-semibold tracking-tight text-white">SparrowX</span>
              <span className="hidden sm:inline-flex items-center rounded border border-white/15 bg-white/[0.05] px-1.5 py-0.5 text-[10px] spx-mono uppercase tracking-wider text-zinc-200">
                Deploy
              </span>
            </a>

            <span className="hidden md:inline text-zinc-600 select-none">/</span>
            <div className="hidden md:flex items-center gap-1.5 text-xs text-zinc-300 min-w-0">
              <span className="truncate max-w-[120px] font-medium text-zinc-300">Personal</span>
              {breadcrumbProject && (
                <>
                  <span className="text-zinc-600">/</span>
                  <span className="truncate max-w-[180px] font-semibold text-white">
                    {breadcrumbProject}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Center: Cmd + K Global Command Palette Trigger */}
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            aria-label="Open command palette"
            className="hidden sm:flex items-center justify-between gap-4 w-full max-w-sm h-8 rounded-lg spx-obsidian-input px-3 text-xs text-zinc-400 hover:border-white/20 hover:text-zinc-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="size-3.5 shrink-0 text-zinc-500" />
              <span className="truncate">Search projects, domains, commits...</span>
            </span>
            <kbd className="hidden md:inline-flex items-center gap-0.5 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] spx-mono text-zinc-400">
              ⌘K
            </kbd>
          </button>

          {/* Right: Search (mobile) + Wallet + Theme + Docs + User Avatar Menu */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command palette"
              className="sm:hidden size-11 rounded-lg spx-ghost-btn grid place-items-center cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <Search className="size-4 text-zinc-300" />
            </button>
            <div className="hidden sm:block">
              <SparrowxWalletPill compact customerEmail={user.email} />
            </div>
            <DashboardThemeToggle compact />
            <a
              href={buildMasterHref("/docs")}
              className="hidden sm:inline-flex h-8 items-center gap-1.5 rounded-lg spx-ghost-btn px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <BookOpen className="size-3.5 text-zinc-400" />
              <span>Docs</span>
            </a>

            {/* User Avatar Menu */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
                aria-label="Account menu"
                onClick={() => {
                  setUserMenuOpen((v) => !v);
                }}
                className="inline-flex h-11 sm:h-8 items-center gap-1.5 sm:gap-2 rounded-lg spx-ghost-btn pl-1.5 pr-2 sm:pr-2.5 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <span className="size-6 sm:size-5 rounded-md bg-gradient-to-b from-[#E2E8F0] to-[#94A3B8] text-[#05060A] text-[10px] font-bold grid place-items-center">
                  {initials || "SX"}
                </span>
                <span className="hidden lg:inline max-w-[130px] truncate text-zinc-200">
                  {user.email}
                </span>
                <ChevronDown className="size-3 text-zinc-400" />
              </button>

              {userMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    aria-hidden="true"
                    onClick={() => setUserMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-60 rounded-xl spx-obsidian-card p-1.5 shadow-2xl z-50"
                  >
                  <div className="px-2.5 py-2 border-b border-white/[0.07]">
                    <div className="text-xs font-semibold text-white truncate">{user.fullName}</div>
                    <div className="text-[11px] spx-mono text-zinc-400 truncate">{user.email}</div>
                  </div>
                  <div className="py-1 space-y-0.5 text-xs">
                    <a
                      href="/deploy"
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                    >
                      <User className="size-3.5 text-zinc-400" />
                      <span>Workspace Overview</span>
                    </a>
                    <a
                      href={buildGithubLoginHref("/deploy/new", { scope: "repo" })}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                    >
                      <GitBranch className="size-3.5 text-zinc-400" />
                      <span>Connect GitHub Account</span>
                    </a>
                    <a
                      href="/usage"
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                    >
                      <BarChart3 className="size-3.5 text-zinc-400" />
                      <span>Usage &amp; INR Plans</span>
                    </a>
                  </div>
                  <div className="pt-1 border-t border-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-red-400 hover:bg-red-500/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/40"
                    >
                      <LogOut className="size-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Shell Body: 240px Left Navigation Rail + Content Canvas */}
      <div className="flex-1 flex min-h-0">
        {/* Desktop Rail */}
        <aside className="hidden lg:flex w-60 shrink-0 border-r border-white/[0.07] bg-[#07090F] flex-col justify-between p-4">
          <div className="space-y-5">
            <a
              href="/deploy/new"
              className="w-full h-9 rounded-lg spx-silver-btn inline-flex items-center justify-center gap-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
            >
              <Plus className="size-3.5" />
              <span>New Project</span>
            </a>

            <nav aria-label="Deploy Navigation" className="space-y-1.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeNav === item.id;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                      isActive
                        ? "bg-white/[0.08] text-white border border-white/[0.1]"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span>{item.label}</span>
                  </a>
                );
              })}
            </nav>
          </div>

          {/* Paymenter Account, Billing & Support Links */}
          <div className="pt-4 border-t border-white/[0.07]">
            <PaymenterSidebarBillingLinks
              isAdmin={user.role === "admin"}
              onOpen={(target) => setBillingDrawer({ open: true, ...target })}
            />
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/75 backdrop-blur-sm"
              onClick={() => setMobileNavOpen(false)}
            />
            <div className="relative w-72 max-w-[85vw] h-[100dvh] overflow-y-auto bg-[#07090F] border-r border-white/10 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col justify-between gap-6 z-10">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <a
                    href="/deploy"
                    onClick={() => setMobileNavOpen(false)}
                    className="flex items-center gap-2 min-w-0"
                  >
                    <img
                      src="/sparrowx-logo.png"
                      alt="SparrowX Deploy"
                      width={24}
                      height={24}
                      decoding="async"
                      className="size-6 object-contain shrink-0 drop-shadow-[0_2px_8px_rgba(255,255,255,0.2)]"
                    />
                    <span className="text-sm font-semibold text-white truncate">SparrowX Deploy</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    aria-label="Close navigation"
                    className="size-11 rounded-md spx-ghost-btn grid place-items-center shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                  >
                    <X className="size-4" />
                  </button>
                </div>
                <div className="sm:hidden">
                  <SparrowxWalletPill compact customerEmail={user.email} />
                </div>
                <a
                  href="/deploy/new"
                  onClick={() => setMobileNavOpen(false)}
                  className="w-full min-h-[44px] rounded-lg spx-silver-btn inline-flex items-center justify-center gap-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                >
                  <Plus className="size-3.5" />
                  <span>New Project</span>
                </a>
                <nav aria-label="Mobile Deploy Navigation" className="space-y-1">
                  {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeNav === item.id;
                    return (
                      <a
                        key={item.id}
                        href={item.href}
                        onClick={() => setMobileNavOpen(false)}
                        aria-current={isActive ? "page" : undefined}
                        className={`flex items-center gap-2.5 rounded-lg px-3 min-h-[44px] text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                          isActive
                            ? "bg-white/[0.08] text-white border border-white/[0.1]"
                            : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                        }`}
                      >
                        <Icon className="size-4 shrink-0" />
                        <span>{item.label}</span>
                      </a>
                    );
                  })}
                  <a
                    href={buildMasterHref("/docs")}
                    onClick={() => setMobileNavOpen(false)}
                    className="flex items-center gap-2.5 rounded-lg px-3 min-h-[44px] text-xs font-medium text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                  >
                    <BookOpen className="size-4 shrink-0" />
                    <span>Docs</span>
                  </a>
                </nav>
                <div className="pt-3 border-t border-white/[0.07]">
                  <PaymenterSidebarBillingLinks
                    isAdmin={user.role === "admin"}
                    onOpen={(target) => {
                      setMobileNavOpen(false);
                      setBillingDrawer({ open: true, ...target });
                    }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="flex items-center gap-2 rounded-lg px-3 min-h-[44px] text-xs text-red-400 hover:bg-red-500/10 cursor-pointer"
              >
                <LogOut className="size-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        )}

        <ServiceBillingDrawer
          state={billingDrawer}
          onClose={() => setBillingDrawer({ open: false })}
          serviceFilter="deploy"
          customerEmail={user.email}
        />

        {/* Main Workspace Canvas (Free Starter tier allows immediate dashboard access) */}
        <main className="flex-1 min-w-0 px-4 sm:px-8 lg:px-10 py-6 sm:py-8 max-w-[1400px] mx-auto w-full">
          <ServiceConfigGuard required={["githubOAuth", "redis"]} compact className="mb-6" />
          {children}
        </main>
      </div>

      {/* Cmd/Ctrl + K Command Palette */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center pt-[8vh] sm:pt-[14vh] px-3 sm:px-4"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[82dvh] rounded-2xl spx-obsidian-card shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <Command label="SparrowX Command Palette" className="bg-transparent">
              <div className="flex items-center gap-2.5 border-b border-white/[0.07] px-4 py-3">
                <Search className="size-4 text-zinc-500" />
                <Command.Input
                  autoFocus
                  placeholder="Jump to project, trigger redeploy, open logs..."
                  className="w-full bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
                />
                <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] spx-mono text-zinc-400">
                  ESC
                </kbd>
              </div>
              <Command.List className="max-h-80 overflow-y-auto p-2 space-y-1 text-xs">
                <Command.Empty className="py-8 text-center text-zinc-500">
                  No matching projects or commands.
                </Command.Empty>

                <Command.Group
                  heading="Quick Actions"
                  className="text-[10px] spx-mono uppercase tracking-wider text-zinc-500 px-2 py-1"
                >
                  <Command.Item
                    onSelect={() => {
                      setCmdOpen(false);
                      window.location.href = "/deploy/new";
                    }}
                    className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-zinc-200 aria-selected:bg-white/[0.08] aria-selected:text-white cursor-pointer"
                  >
                    <Plus className="size-3.5 text-zinc-400" />
                    <span>Create New Project</span>
                  </Command.Item>
                  <Command.Item
                    onSelect={() => {
                      setCmdOpen(false);
                      window.location.href = "/deployments";
                    }}
                    className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-zinc-200 aria-selected:bg-white/[0.08] aria-selected:text-white cursor-pointer"
                  >
                    <Activity className="size-3.5 text-zinc-400" />
                    <span>View Global Deployments</span>
                  </Command.Item>
                  <Command.Item
                    onSelect={() => {
                      setCmdOpen(false);
                      window.location.href = "/domains";
                    }}
                    className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-zinc-200 aria-selected:bg-white/[0.08] aria-selected:text-white cursor-pointer"
                  >
                    <Globe className="size-3.5 text-zinc-400" />
                    <span>Manage Domains &amp; SSL</span>
                  </Command.Item>
                  <Command.Item
                    onSelect={() => {
                      setCmdOpen(false);
                      window.location.href = "/usage";
                    }}
                    className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-zinc-200 aria-selected:bg-white/[0.08] aria-selected:text-white cursor-pointer"
                  >
                    <Server className="size-3.5 text-zinc-400" />
                    <span>Inspect Usage &amp; Bandwidth Quotas</span>
                  </Command.Item>
                </Command.Group>

                {projects.length > 0 && (
                  <Command.Group
                    heading="Projects"
                    className="text-[10px] spx-mono uppercase tracking-wider text-zinc-500 px-2 py-1"
                  >
                    {projects.map((p) => (
                      <React.Fragment key={p.id}>
                        <Command.Item
                          value={`${p.name} ${p.slug}`}
                          onSelect={() => {
                            setCmdOpen(false);
                            window.location.href = `/projects/${p.id}`;
                          }}
                          className="flex items-center justify-between rounded-lg px-2.5 py-2 text-zinc-200 aria-selected:bg-white/[0.08] aria-selected:text-white cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <Rocket className="size-3.5 text-zinc-400" />
                            <span>{p.name}</span>
                            <span className="spx-mono text-[11px] text-zinc-500">{p.slug}</span>
                          </span>
                          <ExternalLink className="size-3 text-zinc-500" />
                        </Command.Item>
                        <Command.Item
                          value={`logs ${p.name}`}
                          onSelect={() => {
                            setCmdOpen(false);
                            window.location.href = `/projects/${p.id}?tab=logs`;
                          }}
                          className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-zinc-300 aria-selected:bg-white/[0.08] aria-selected:text-white cursor-pointer"
                        >
                          <Terminal className="size-3.5 text-sky-400" />
                          <span>Open Live Logs: {p.name}</span>
                        </Command.Item>
                        {onQuickRedeploy && (
                          <Command.Item
                            value={`redeploy ${p.name}`}
                            onSelect={() => {
                              setCmdOpen(false);
                              onQuickRedeploy(p.id);
                            }}
                            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-zinc-300 aria-selected:bg-white/[0.08] aria-selected:text-white cursor-pointer"
                          >
                            <RefreshCw className="size-3.5 text-emerald-400" />
                            <span>Redeploy: {p.name}</span>
                          </Command.Item>
                        )}
                      </React.Fragment>
                    ))}
                  </Command.Group>
                )}
              </Command.List>
            </Command>
          </div>
        </div>
      )}
    </div>
  );
}
