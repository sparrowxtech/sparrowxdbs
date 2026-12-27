import { Brand, LOGIN_HREF } from "./Navbar";
import { buildMasterHref, buildProductHref } from "@/lib/routing";
import { buildWhatsAppSupportUrl, DISCORD_SUPPORT_URL } from "@/lib/whatsapp-support";

export function Footer() {
  const linkClass =
    "min-h-11 sm:min-h-8 inline-flex items-center hover:text-white transition-colors rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400";
  return (
    <footer className="overflow-x-clip border-t border-white/[0.08] bg-[#05060a] pb-safe">
      <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4 sm:px-5 py-10 sm:py-12 md:flex-row md:items-center md:justify-between">
        <div>
          <Brand />
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-slate-400">
            321+ game servers, bots, managed databases, and cloud runtimes hosted on Indian NVMe Gen4 infrastructure.
          </p>
        </div>
        <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-300">
          <a href="#catalog" className={linkClass}>Games &amp; Apps</a>
          <a href="#features" className={linkClass}>Features</a>
          <a href="#performance" className={linkClass}>Benchmarks</a>
          <a href={LOGIN_HREF} className={linkClass}>Client Area</a>
          <a href={buildProductHref("netsec")} className={linkClass}>DDoS Protection</a>
          <a href={buildMasterHref("/")} className={linkClass}>SparrowX Cloud</a>
          <a href={DISCORD_SUPPORT_URL} target="_blank" rel="noopener noreferrer" className={`${linkClass} text-indigo-300 hover:text-indigo-200`}>Discord Support</a>
          <a href={buildWhatsAppSupportUrl("Hi SparrowX, I need help with Game Hosting.")} target="_blank" rel="noopener noreferrer" className={`${linkClass} text-emerald-300 hover:text-emerald-200`}>WhatsApp Support</a>
        </nav>
      </div>
      <p className="border-t border-white/[0.06] py-6 px-5 text-center text-sm text-slate-400">
        © {new Date().getFullYear()} SparrowX Game Hosting · sparrowx.net
      </p>
    </footer>
  );
}
