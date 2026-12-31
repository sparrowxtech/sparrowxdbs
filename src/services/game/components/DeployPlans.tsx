import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  CheckCircle2,
  Cpu,
  HardDrive,
  Layers,
  Rocket,
  Users,
  X,
} from "lucide-react";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { Button } from "@/components/ui/button";
import { findPlan, formatRam, planCostCoins, type ServiceId } from "@/services/platform/lib/services";
import {
  getDefaultProfileForService,
  resolveEggResourceProfile,
  type SmartPlanTier,
} from "@/services/game/lib/egg-smart-plans";
import type { EggCatalogItem } from "@/routes/api/game/eggs-catalog";
import { cn } from "@/lib/utils";
import { ServerDeployWizard } from "@/services/game/components/ServerDeployWizard";

export function DeployPlans({
  coins,
  initialPlanId,
  selectedEgg,
  onClearEgg,
  onNeedCoins,
}: {
  coins: number;
  initialPlanId?: string;
  selectedEgg?: EggCatalogItem | null;
  onClearEgg?: () => void;
  onNeedCoins: () => void;
}) {
  const initial = initialPlanId ? findPlan(initialPlanId) : null;
  const [service, setService] = useState<ServiceId>(initial?.service.id ?? "fivem");
  const [wizardPlan, setWizardPlan] = useState<SmartPlanTier | null>(null);

  // Resolve the intelligent 5-plan themed profile from the selected egg (or active service tab)
  const activeProfile = useMemo(
    () => (selectedEgg ? resolveEggResourceProfile(selectedEgg) : getDefaultProfileForService(service)),
    [selectedEgg, service],
  );

  // If URL arrived with ?deploy=<planId>, open the wizard on the closest matching smart tier
  useEffect(() => {
    if (!initial) return;
    const match =
      activeProfile.plans.find((p) => p.id === initial.plan.id) ??
      activeProfile.plans.find((p) => p.ramMb >= initial.plan.ramMb) ??
      activeProfile.plans[2]!;
    setWizardPlan(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedEgg) return;
    setService(resolveEggResourceProfile(selectedEgg).serviceId);
  }, [selectedEgg]);

  return (
    <section
      data-service={service}
      className="rounded-2xl border border-white/[0.08] bg-[#050505] p-6 sm:p-7 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-zinc-400 mb-1">
            {selectedEgg
              ? `${activeProfile.themeLabel ?? activeProfile.label} · ${activeProfile.ramRangeLabel}`
              : `All Catalog Eggs & Runtimes · ${activeProfile.ramRangeLabel}`}
          </p>
          <h2 className="font-display text-lg font-semibold text-white">
            {selectedEgg ? `Smart Plans for ${selectedEgg.name}` : "Deploy & Configure a New Server"}
          </h2>
          <p className="text-xs text-zinc-400 max-w-2xl mt-0.5">
            {selectedEgg
              ? activeProfile.reasoning
              : "Pick any game, bot, or app from the Egg Catalog below, or choose a compute tier to launch the guided server creator."}
          </p>
        </div>
      </div>

      {/* Active Egg Selected Banner */}
      {selectedEgg && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-[#0A0A0A] px-4 py-3 text-xs">
          <div className="flex items-center gap-3 min-w-0">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-emerald-500/35 bg-[#000000] text-emerald-300">
              <Layers className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-white">Selected Egg: {selectedEgg.name}</span>
                <span className="font-mono text-[11px] text-emerald-300">
                  {activeProfile.themeLabel ?? activeProfile.label} ({activeProfile.ramRangeLabel})
                </span>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                {selectedEgg.installed ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400">
                    <CheckCircle2 className="size-3" aria-hidden="true" /> Panel Live
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-amber-300">
                    Sync egg on Panel before deploy
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                Nest: {selectedEgg.nestName} · Pick any tier below to open the guided setup wizard.
              </p>
            </div>
          </div>
          {onClearEgg && (
            <button
              type="button"
              onClick={onClearEgg}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#000000] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 hover:border-white/25 hover:text-white shrink-0 cursor-pointer"
            >
              <X className="size-3.5" aria-hidden="true" /> Clear Egg
            </button>
          )}
        </div>
      )}

      {/* Smart 5-Plan Grid tailored specifically to the active egg's logical RAM/CPU range */}
      <div className="grid gap-4 sm:gap-5 sm:grid-cols-2 lg:grid-cols-5">
        {activeProfile.plans.map((p) => {
          const cost = planCostCoins(p);
          return (
            <div
              key={p.id}
              className={cn(
                "relative flex flex-col justify-between rounded-xl border bg-[#0A0A0A] p-5 transition-colors hover:border-white/25",
                p.popular
                  ? "border-emerald-500/50 bg-[#0A0A0A]"
                  : "border-white/[0.08]",
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    {p.tierLabel}
                  </span>
                  {p.popular && (
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[9px] font-semibold text-emerald-300">
                      Recommended
                    </span>
                  )}
                </div>

                <h3 className="mt-1.5 font-display text-sm font-bold text-white">{p.name}</h3>
                <p className="text-[11px] text-zinc-400">{p.capacityHint}</p>

                <p className="mt-3 flex items-baseline gap-1.5 font-display text-2xl font-bold text-white tabular-nums">
                  <SparrowxCoinIcon className="size-5 self-center shrink-0" />
                  <span>{cost.toLocaleString("en-IN")}</span>
                  <span className="font-mono text-[10px] font-normal text-zinc-400">/30d</span>
                </p>

                <ul className="mt-3 space-y-1.5 border-t border-white/[0.08] pt-3 font-mono text-[11px] text-zinc-300 tabular-nums">
                  <li className="flex items-center justify-between">
                    <span className="text-zinc-400">RAM</span>
                    <span className="font-semibold text-white">{formatRam(p.ramMb)}</span>
                  </li>
                  <li className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-zinc-400">
                      <Cpu className="size-3" aria-hidden="true" /> vCPU
                    </span>
                    <span>{p.vcpu} Cores</span>
                  </li>
                  <li className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-zinc-400">
                      <HardDrive className="size-3" aria-hidden="true" /> NVMe
                    </span>
                    <span>{p.diskGb} GB</span>
                  </li>
                  <li className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-zinc-400">
                      {p.slots ? (
                        <>
                          <Users className="size-3" aria-hidden="true" /> Slots
                        </>
                      ) : (
                        <>
                          <Archive className="size-3" aria-hidden="true" /> Backups
                        </>
                      )}
                    </span>
                    <span>{p.slots ? `${p.slots} Max` : "Included"}</span>
                  </li>
                </ul>
              </div>

              <Button
                variant={p.popular ? "ivory" : "discord"}
                size="sm"
                className="mt-4 w-full rounded-xl text-xs"
                onClick={() => setWizardPlan(p)}
              >
                <Rocket className="size-3.5" aria-hidden="true" />
                <span>Configure &amp; Deploy</span>
              </Button>
            </div>
          );
        })}
      </div>

      {wizardPlan && (
        <ServerDeployWizard
          open={true}
          onClose={() => setWizardPlan(null)}
          coins={coins}
          service={service}
          profile={activeProfile}
          initialPlan={wizardPlan}
          selectedEgg={selectedEgg ?? null}
          onNeedCoins={onNeedCoins}
          onDeployed={() => {
            onClearEgg?.();
          }}
        />
      )}
    </section>
  );
}
