import { Brand, LOGIN_HREF } from "./Navbar";
import { buildMasterHref, buildProductHref } from "@/lib/routing";
import { buildWhatsAppSupportUrl, DISCORD_SUPPORT_URL } from "@/lib/whatsapp-support";

export function Footer() {
  return (
    <footer className="border-t border-white/[0.08] bg-[#05060a]">
      <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 py-12 md:flex-row md:items-center md:justify-between">
        <div>
          <Brand />
          <p className="mt-3 max-w-sm text-sm text-slate-400">
            321+ game servers, bots, managed databases, and cloud runtimes hosted on Indian NVMe Gen4 infrastructure.
          </p>
        </div>
        <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-400">
          <a href="#catalog" className="hover:text-white transition-colors">Games &amp; Apps</a>
          <a href="#features" className="hover:text-white transition-colors">Features</a>
          <a href="#performance" className="hover:text-white transition-colors">Benchmarks</a>
          <a href={LOGIN_HREF} className="hover:text-white transition-colors">Client Area</a>
          <a href={buildProductHref("netsec")} className="hover:text-white transition-colors">DDoS Protection</a>
          <a href={buildMasterHref("/")} className="hover:text-white transition-colors">SparrowX Cloud</a>
          <a href={DISCORD_SUPPORT_URL} target="_blank" rel="noopener noreferrer" className="text-indigo-300 hover:text-indigo-200 transition-colors">Discord Support</a>
          <a href={buildWhatsAppSupportUrl("Hi SparrowX, I need help with Game Hosting.")} target="_blank" rel="noopener noreferrer" className="text-emerald-300 hover:text-emerald-200 transition-colors">WhatsApp Support</a>
        </nav>
      </div>
      <p className="pb-8 text-center text-sm text-slate-500">
        © {new Date().getFullYear()} SparrowX Game Hosting · sparrowx.net
      </p>
    </footer>
  );
}
