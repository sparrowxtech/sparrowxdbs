import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SERVICES, type Service, type ServiceId } from "@/lib/services";
import { useSessionSummary } from "./Navbar";

interface HeroScene {
  id: string;
  label: string;
  image: string;
  serviceId?: ServiceId;
  eggQuery: string;
  section: "games" | "applications" | "generic";
}

const HERO_SCENES: HeroScene[] = [
  {
    id: "minecraft",
    label: "Minecraft",
    image: SERVICES.minecraft.image,
    serviceId: "minecraft",
    eggQuery: "paper",
    section: "games",
  },
  {
    id: "fivem",
    label: "FiveM",
    image: SERVICES.fivem.image,
    serviceId: "fivem",
    eggQuery: "fivem",
    section: "games",
  },
  {
    id: "samp",
    label: "SA-MP",
    image: SERVICES.samp.image,
    serviceId: "samp",
    eggQuery: "samp",
    section: "games",
  },
  {
    id: "rust",
    label: "Rust",
    image: "/images/game-showcase/rust-hero.jpg",
    eggQuery: "rust",
    section: "games",
  },
  {
    id: "apps",
    label: "Apps & Runtimes",
    image: "/images/game-showcase/apps-stack.jpg",
    serviceId: "discord",
    eggQuery: "python",
    section: "generic",
  },
];

export function Hero({
  service,
}: {
  service: Service;
  onService?: (s: ServiceId) => void;
}) {
  const { data: me } = useSessionSummary();
  const activeScene =
    HERO_SCENES.find((s) => s.serviceId === service.id) ?? HERO_SCENES[0]!;
  const targetDashboard = `/game/dashboard?egg=${encodeURIComponent(activeScene.eggQuery)}&section=${activeScene.section}`;
  const primaryHref = me ? targetDashboard : `/login?next=${encodeURIComponent(targetDashboard)}`;

  return (
    <section
      aria-labelledby="game-hero-heading"
      className="relative isolate flex min-h-[86svh] flex-col justify-center overflow-hidden bg-[#05060a] pt-28 pb-16"
    >
      {/* Full-bleed atmospheric backdrop bleeding seamlessly behind navbar (y = 0) */}
      <img
        key={activeScene.id}
        src={activeScene.image}
        alt=""
        aria-hidden="true"
        fetchPriority="high"
        decoding="sync"
        className="pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover opacity-55 transition-opacity duration-500 ease-out"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-[#05060a]/80 via-[#05060a]/55 to-[#05060a]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,transparent_25%,#05060a_92%)]"
      />

      {/* Centered monumental display typography */}
      <div className="mx-auto my-auto flex w-full max-w-5xl flex-col items-center px-5 text-center">
        <h1
          id="game-hero-heading"
          className="font-display text-[clamp(2.5rem,6.4vw,5.25rem)] font-bold leading-[0.98] tracking-[-0.03em] text-white text-balance"
        >
          Host 321+ Games, Bots and Cloud Runtimes
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-relaxed text-slate-200 sm:text-lg text-pretty">
          Indian NVMe Gen4 nodes with automatic smart sizing, guided server setup, and instant panel sync.
        </p>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          <Button asChild variant="ivory" size="xl" className="group h-13 rounded-2xl px-7 text-base font-semibold transition-all duration-200 hover:-translate-y-0.5">
            <a href={primaryHref}>
              <span>{me ? "Open Client Area" : "Deploy Your Server"}</span>
              <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
            </a>
          </Button>
          <a
            href="#catalog"
            className="inline-flex h-13 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.04] px-6 text-base font-semibold text-white backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:border-white/30 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          >
            Browse Games &amp; Apps
          </a>
        </div>
      </div>
    </section>
  );
}
