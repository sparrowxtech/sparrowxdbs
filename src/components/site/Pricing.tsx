import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Check, Coins, Cpu, Globe2, HardDrive, MemoryStick, Users } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { formatInr, formatRam, planCostCoins, type Service } from "@/lib/services";
import { cn } from "@/lib/utils";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { GoogleGIcon, useSessionSummary } from "./Navbar";
import {
  buildGoogleLoginHref,
  buildGithubLoginHref,
  GitHubBrandIcon,
} from "@/components/GoogleSignInButton";
import type { InfraRegionId } from "@/lib/infra-plans";

export function Pricing({ service }: { service: Service }) {
  const { data: me } = useSessionSummary();
  const [selectedRegion, setSelectedRegion] = useState<InfraRegionId>("sg-sin");

  const regionNames: Record<string, string> = {
    "in-mum": "Mumbai, India (BOM)",
    "in-maa": "Tamil Nadu, India (MAA)",
    "sg-sin": "Singapore APAC (SIN)",
    "uk-lon": "London, UK (LON)",
  };

  return (
    <section
      id="pricing"
      aria-labelledby="pricing-heading"
      className="relative mx-auto max-w-7xl scroll-mt-24 overflow-x-clip px-4 sm:px-5 py-16 sm:py-24 bg-black"
    >
      <div className="text-center">
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-svc">{service.name} plans</p>
        <h2 id="pricing-heading" className="mt-3 text-3xl font-bold sm:text-4xl text-balance">
          Pick your node. Deploy in seconds.
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-zinc-300">
          Monthly in INR. <span className="font-mono text-white">1 Coin = ₹1</span>.
        </p>

        {/* Core Server Regions */}
        <div
          role="group"
          aria-label="Select deployment region"
          className="mt-6 flex flex-wrap items-center justify-center gap-2"
        >
          {(
            [
              { id: "in-mum", label: "Mumbai, IN" },
              { id: "in-maa", label: "Tamil Nadu, IN" },
              { id: "sg-sin", label: "Singapore" },
              { id: "uk-lon", label: "London, UK" },
            ] as const
          ).map((r) => {
            const isSelected = selectedRegion === r.id;
            return (
              <button
                key={r.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedRegion(r.id)}
                className={cn(
                  "min-h-[40px] cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-svc/70",
                  isSelected
                    ? "border-svc bg-svc/15 text-white"
                    : "border-white/10 bg-[#080808] text-zinc-300 hover:border-white/25 hover:text-white",
                )}
              >
                {r.label}
              </button>
            );
          })}
        </div>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={service.id}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.35 }}
          className="mt-14 mx-auto grid max-w-md gap-5 md:max-w-none md:grid-cols-3"
        >
          {service.plans.map((p) => (
            <div
              key={p.id}
              className={cn(
                "relative min-w-0 flex flex-col rounded-2xl border bg-[#050505] p-5 sm:p-6 transition-all duration-200 hover:-translate-y-0.5 hover:border-white/25",
                p.popular
                  ? "border-svc/60 shadow-[0_0_40px_-18px_rgba(255,255,255,0.22)]"
                  : "border-white/10",
              )}
            >
              {p.popular && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-svc px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-background">
                  Most Popular
                </span>
              )}
              <h3 className="font-display text-lg font-semibold text-white">{p.name}</h3>
              <div className="mt-4 flex items-baseline gap-1">
                <span className="font-display text-4xl font-bold tabular-nums text-white">{formatInr(p.priceInr)}</span>
                <span className="text-sm text-zinc-400">/mo</span>
              </div>
              <p className="mt-1 flex items-center gap-1.5 font-mono text-xs tabular-nums text-svc">
                <Coins className="size-3.5" aria-hidden="true" /> {planCostCoins(p)} SparrowCoins
              </p>
              <ul className="mt-6 space-y-3 text-sm text-zinc-200">
                <li className="flex items-center gap-3"><Globe2 className="size-4 shrink-0 text-svc" aria-hidden="true" /> <span>Deployed in {regionNames[selectedRegion]}</span></li>
                <li className="flex items-center gap-3"><MemoryStick className="size-4 shrink-0 text-svc" aria-hidden="true" /> <span>{formatRam(p.ramMb)} DDR5 RAM</span></li>
                <li className="flex items-center gap-3"><Cpu className="size-4 shrink-0 text-svc" aria-hidden="true" /> <span>{p.vcpu} vCPU</span></li>
                <li className="flex items-center gap-3"><HardDrive className="size-4 shrink-0 text-svc" aria-hidden="true" /> <span>{p.diskGb}GB NVMe Gen4</span></li>
                {p.slots && <li className="flex items-center gap-3"><Users className="size-4 shrink-0 text-svc" aria-hidden="true" /> <span>{p.slots} player slots</span></li>}
                <li className="flex items-center gap-3"><Check className="size-4 shrink-0 text-svc" aria-hidden="true" /> <span>Always-on DDoS protection</span></li>
              </ul>
              <div className="mt-8 flex-1" />
              {me ? (
                <Button asChild variant={p.popular ? "svc" : "ivory"} size="xl" className="w-full">
                  <Link to="/game/dashboard" search={{ deploy: p.id }}>Deploy in Client Area</Link>
                </Button>
              ) : (
                <div className="space-y-2">
                  <Button asChild variant={p.popular ? "svc" : "ivory"} size="xl" className="w-full">
                    <a href={buildGoogleLoginHref(`/game/dashboard?deploy=${p.id}`)}>
                      <GoogleGIcon className="size-4" /> Continue with Google
                    </a>
                  </Button>
                  <Button
                    asChild
                    variant="outline"
                    size="xl"
                    className="w-full border-white/15 bg-[#161B22] text-white hover:bg-[#1F2630]"
                  >
                    <a href={buildGithubLoginHref(`/game/dashboard?deploy=${p.id}`)}>
                      <GitHubBrandIcon className="size-4" /> Continue with GitHub
                    </a>
                  </Button>
                </div>
              )}
            </div>
          ))}
        </motion.div>
      </AnimatePresence>
      <div className="mt-8 max-w-2xl mx-auto">
        <PurchasePolicyNotice />
      </div>
    </section>
  );
}
