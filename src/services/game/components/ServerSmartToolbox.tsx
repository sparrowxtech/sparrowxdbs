import { useState } from "react";
import { toast } from "sonner";
import {
  Bot,
  Check,
  Code2,
  Copy,
  Cpu,
  Download,
  Package,
  Sliders,
  Users,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ServerView } from "@/services/game/lib/portal-types";

interface CatalogAddOn {
  id: string;
  name: string;
  category: string;
  description: string;
  version: string;
}

const MINECRAFT_PLUGINS: CatalogAddOn[] = [
  { id: "essentialsx", name: "EssentialsX", category: "Core", description: "Homes, warps, economy, kits & moderation commands", version: "2.21.0" },
  { id: "luckperms", name: "LuckPerms", category: "Permissions", description: "High-performance rank & permission web editor", version: "5.4.145" },
  { id: "viaversion", name: "ViaVersion", category: "Compatibility", description: "Allow newer Minecraft client versions to join cleanly", version: "5.2.0" },
  { id: "geyser", name: "GeyserMC", category: "Crossplay", description: "Allow Bedrock Edition players to join Java servers", version: "2.4.2" },
  { id: "spark", name: "Spark Profiler", category: "Performance", description: "Live 20.0 TPS & CPU/memory lag profiler", version: "1.10.109" },
  { id: "vault", name: "Vault", category: "API", description: "Universal economy, chat & permissions bridge", version: "1.7.3" },
];

const FIVEM_RESOURCES: CatalogAddOn[] = [
  { id: "ox_lib", name: "ox_lib", category: "Framework", description: "Modern UI, callbacks, zones & shared FiveM library", version: "3.27.0" },
  { id: "oxmysql", name: "oxmysql", category: "Database", description: "High-throughput async MySQL driver for RP cities", version: "2.12.0" },
  { id: "qb-core", name: "QBCore Framework", category: "RP Core", description: "Modular GTA V RP framework with jobs & inventory", version: "1.2.6" },
  { id: "pma-voice", name: "pma-voice", category: "Voice", description: "Native Mumble proximity voice & radio channels", version: "6.7.3" },
];

const SAMP_PLUGINS: CatalogAddOn[] = [
  { id: "streamer", name: "Incognito Streamer", category: "World", description: "Dynamic objects, pickups, checkpoints & map icons", version: "2.9.6" },
  { id: "sscanf2", name: "sscanf2", category: "Commands", description: "Fast C++ command parameter parser for Pawn", version: "2.13.8" },
  { id: "mysql-r41", name: "BlueG MySQL R41-4", category: "Database", description: "Threaded MySQL plugin for player accounts & saves", version: "R41-4" },
  { id: "crashdetect", name: "CrashDetect", category: "Diagnostics", description: "Prints exact Pawn backtraces on runtime errors", version: "4.22" },
];

const BOT_PRESETS: CatalogAddOn[] = [
  { id: "discordjs-v14", name: "discord.js v14 Starter", category: "Node.js 22", description: "Slash commands, sharding & auto-reconnect template", version: "14.16.3" },
  { id: "discordpy-v2", name: "discord.py 2.4 Cogs", category: "Python 3.12", description: "Async slash commands & modular cog loader", version: "2.4.0" },
  { id: "lavalink-v4", name: "Lavalink v4 Audio Node", category: "Music", description: "Low-latency standalone audio streaming server", version: "4.0.8" },
];

function buildAiConfigForServer(server: ServerView): { filename: string; content: string; tip: string } {
  const ramMb = server.ramLimitMb || 4096;
  const heapMb = Math.max(1024, Math.floor(ramMb * 0.8));

  if (server.service === "minecraft") {
    return {
      filename: "server.properties + Aikar JVM Flags",
      tip: `Tuned for ${ramMb}MB RAM (${heapMb}MB Xmx) to lock 20.0 TPS on Paper/Purpur.`,
      content: `# SparrowX AI Optimized Minecraft Config (${server.name})
view-distance=10
simulation-distance=7
max-players=100
online-mode=true
sync-chunk-writes=false
network-compression-threshold=256

# Startup JVM Flags (Aikar's G1GC)
java -Xms${heapMb}M -Xmx${heapMb}M -XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -jar server.jar nogui`,
    };
  }

  if (server.service === "fivem") {
    return {
      filename: "server.cfg (txAdmin + OneSync Infinity)",
      tip: `Optimized for ${server.cpuLimit}% vCPU & ${ramMb}MB RAM with OneSync Infinity enabled.`,
      content: `# SparrowX AI Optimized FiveM Config (${server.name})
sv_hostname "${server.name} | Powered by SparrowX"
sets onesync on
sv_maxclients 128
set steam_webApiKey "YOUR_STEAM_API_KEY"
sv_licenseKey "YOUR_CFX_LICENSE_KEY"

ensure oxmysql
ensure ox_lib
ensure pma-voice`,
    };
  }

  if (server.service === "samp") {
    return {
      filename: "server.cfg / open.mp config.json",
      tip: "Zero-lag Pawn tickrate config with essential SA-MP/open.mp plugins pre-ordered.",
      content: `# SparrowX AI Optimized SA-MP / open.mp Config (${server.name})
hostname ${server.name} | SparrowX Asia-IN
maxplayers 200
gamemode0 main 1
plugins crashdetect.so streamer.so sscanf.so mysql.so
stream_rate 1000
stream_distance 200.0
onfoot_rate 40
incar_rate 40`,
    };
  }

  return {
    filename: ".env + Bot Startup Config",
    tip: `Configured for 24/7 zero-sleep bot hosting (${ramMb}MB RAM limit).`,
    content: `# SparrowX AI Optimized Discord Bot Config (${server.name})
NODE_ENV=production
DISCORD_TOKEN=PASTE_YOUR_BOT_TOKEN_HERE
AUTO_RESTART=true
NODE_OPTIONS=--max-old-space-size=${heapMb}`,
  };
}

export function ServerSmartToolbox({
  server,
  onOpenConfigurator,
}: {
  server: ServerView;
  onOpenConfigurator?: (tab: "startup" | "egg-switch" | "profile" | "panel-map") => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"addons" | "ai-config" | "connections">("addons");
  const [installedIds, setInstalledIds] = useState<string[]>([]);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [copiedConfig, setCopiedConfig] = useState(false);

  const service = server.service ?? "minecraft";
  const catalog =
    service === "minecraft"
      ? { title: "Minecraft Mod & Plugin Manager", badge: "Paper / Purpur / Modrinth", items: MINECRAFT_PLUGINS }
      : service === "fivem"
        ? { title: "FiveM Resource & txAdmin Manager", badge: "Cfx.re / OneSync", items: FIVEM_RESOURCES }
        : service === "samp"
          ? { title: "SA-MP / open.mp Plugin Manager", badge: "Pawn / open.mp", items: SAMP_PLUGINS }
          : { title: "Discord Bot Runtime & Packages", badge: "Node.js / Python / Lavalink", items: BOT_PRESETS };

  const aiConfig = buildAiConfigForServer(server);
  const LIVE_INSTALLABLE_IDS = new Set([
    "essentialsx",
    "luckperms",
    "vault",
    "viaversion",
    "geyser",
    "spark",
  ]);

  const handleInstallAddon = async (item: CatalogAddOn) => {
    if (installedIds.includes(item.id) || installingId === item.id) return;

    if (service === "minecraft" && LIVE_INSTALLABLE_IDS.has(item.id) && server.id && server.identifier) {
      setInstallingId(item.id);
      try {
        const res = await fetch("/api/game/diagnostics", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "install_plugin",
            serverId: server.id,
            identifier: server.identifier,
            pluginId: item.id,
          }),
        });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; detail?: string; error?: string } | null;
        if (!res.ok || !data?.ok) {
          toast.error(`Failed to install ${item.name}`, {
            description: data?.detail || data?.error || "Verify the server node is online and retry.",
          });
          return;
        }
        setInstalledIds((prev) => [...prev, item.id]);
        toast.success(`Installed ${item.name} onto ${server.name}`, {
          description: data.detail || "Downloaded directly into /plugins. Restart the server to activate.",
        });
      } catch {
        toast.error(`Network error while pulling ${item.name}`);
      } finally {
        setInstallingId(null);
      }
      return;
    }

    setInstalledIds((prev) => [...prev, item.id]);
    toast.success(`Prepared ${item.name} v${item.version}`, {
      description: `Open SparrowX Game Control Panel on ${server.name} to apply & restart cleanly.`,
    });
  };

  const handleCopyAiConfig = async () => {
    try {
      await navigator.clipboard.writeText(aiConfig.content);
      setCopiedConfig(true);
      toast.success(`Copied ${aiConfig.filename}`);
      setTimeout(() => setCopiedConfig(false), 1800);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  return (
    <div className="mt-3 border-t border-white/[0.08] pt-3 min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[44px] sm:min-h-0 w-full items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3 py-2 text-left text-xs font-medium text-zinc-200 hover:border-white/25 hover:text-white transition-colors cursor-pointer min-w-0"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {service === "discord" ? (
            <Bot className="size-3.5 shrink-0 text-zinc-300" />
          ) : (
            <Wrench className="size-3.5 shrink-0 text-zinc-300" />
          )}
          <span className="truncate">{catalog.title} · Config Presets · Active Users</span>
        </span>
        <span className="shrink-0 font-mono text-[10px] text-zinc-400">{open ? "Hide" : "Manage"}</span>
      </button>

      {open && (
        <div className="mt-3 space-y-3 rounded-xl border border-white/[0.08] bg-[#050505] p-3 sm:p-3.5 text-xs min-w-0 overflow-hidden">
          {/* Isolated Tool Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full border-b border-white/[0.08] pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <button
              type="button"
              onClick={() => setTab("addons")}
              className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                tab === "addons" ? "bg-white text-black font-semibold" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Package className="size-3.5 shrink-0" />
              <span>{service === "minecraft" ? "Plugins & Mods" : service === "fivem" ? "Resources" : service === "samp" ? "SA-MP Plugins" : "Bot Runtimes"}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("ai-config")}
              className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                tab === "ai-config" ? "bg-white text-black font-semibold" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Code2 className="size-3.5 shrink-0" />
              <span>Config Presets</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("connections")}
              className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                tab === "connections" ? "bg-white text-black font-semibold" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Users className="size-3.5 shrink-0" />
              <span>Active Connections</span>
            </button>
          </div>

          {tab === "addons" && (
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-400">
                <span>{catalog.title}</span>
                <span className="font-mono text-zinc-300">{catalog.badge}</span>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {catalog.items.map((item) => {
                  const isInstalled = installedIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between rounded-lg border border-white/[0.08] bg-black px-3 py-2.5 min-w-0"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-white">{item.name}</span>
                          <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                            v{item.version}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400 line-clamp-2 min-[420px]:truncate">{item.description}</p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={installingId === item.id}
                        variant={isInstalled ? "secondary" : "outline"}
                        className="min-h-[40px] sm:min-h-0 sm:h-7 w-full min-[420px]:w-auto shrink-0 rounded-lg border-white/[0.1] bg-[#0A0A0A] px-2.5 text-[11px] text-zinc-200 hover:border-white/25 hover:text-white"
                        onClick={() => void handleInstallAddon(item)}
                      >
                        {isInstalled ? <Check className="size-3 text-emerald-400" /> : <Download className="size-3" />}
                        <span>
                          {installingId === item.id
                            ? "Pulling..."
                            : isInstalled
                              ? service === "minecraft" && LIVE_INSTALLABLE_IDS.has(item.id)
                                ? "Installed"
                                : "Prepared"
                              : service === "minecraft" && LIVE_INSTALLABLE_IDS.has(item.id)
                                ? "1-Click Install"
                                : "Prepare"}
                        </span>
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "ai-config" && (
            <div className="space-y-2.5 min-w-0">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold text-white flex items-center gap-1.5 break-words">
                    <Sliders className="size-3.5 shrink-0 text-zinc-300" /> {aiConfig.filename}
                  </p>
                  <p className="text-[11px] text-zinc-400">{aiConfig.tip}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {onOpenConfigurator && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-[40px] sm:min-h-0 sm:h-7 border border-white/[0.08] bg-[#0A0A0A] text-[11px] text-zinc-200 hover:border-white/25 hover:text-white"
                      onClick={() => onOpenConfigurator("startup")}
                    >
                      <Sliders className="size-3 text-zinc-300" />
                      <span>Edit Live Vars</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[40px] sm:min-h-0 sm:h-7 border-white/[0.08] bg-[#0A0A0A] text-[11px] text-zinc-200 hover:border-white/25 hover:text-white"
                    onClick={handleCopyAiConfig}
                  >
                    {copiedConfig ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                    <span>{copiedConfig ? "Copied" : "Copy"}</span>
                  </Button>
                </div>
              </div>
              <pre className="spx-terminal-dark max-w-full overflow-x-auto whitespace-pre-wrap break-words sm:whitespace-pre rounded-lg border border-white/[0.08] bg-black p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
                {aiConfig.content}
              </pre>
            </div>
          )}

          {tab === "connections" && (
            <div className="space-y-2.5 min-w-0">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-white/[0.08] bg-black p-3 min-w-0">
                <div className="space-y-0.5 min-w-0">
                  <p className="font-semibold text-white flex items-center gap-1.5">
                    <Cpu className="size-3.5 shrink-0 text-emerald-400" /> Live Node Session Manager
                  </p>
                  <p className="text-[11px] text-zinc-400 break-words">
                    Endpoint: <span className="font-mono text-zinc-200 break-all">{server.address ?? "Allocating…"}</span> · Status:{" "}
                    <span className="font-mono text-emerald-300">{server.status}</span>
                  </p>
                </div>
                <Button
                  asChild
                  size="sm"
                  variant="secondary"
                  className="min-h-[40px] sm:min-h-0 sm:h-7 w-full sm:w-auto shrink-0 border border-white/[0.08] bg-[#0A0A0A] text-[11px] text-zinc-200 hover:border-white/25 hover:text-white"
                >
                  <a
                    href={`/api/game/panel-sso?next=${encodeURIComponent(`/server/${server.identifier}/users`)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Manage Sub-Users
                  </a>
                </Button>
              </div>
              <p className="text-[11px] text-zinc-400">
                Invite staff/co-owners with scoped permissions (Console, Files, Startup, Backups) or inspect live active player connections directly inside the SparrowX Game Console.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
