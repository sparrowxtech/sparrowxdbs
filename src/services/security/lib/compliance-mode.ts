/**
 * Temporary compliance mode for Razorpay website review.
 *
 * When `true`:
 * - Hides BOTH Game Hosting (`/game`, `/free-hosting`) AND Cloud Infra VPS/VDS
 *   (`/infra`, `/infra/configure`) from all public pages, routes, navbars, footers,
 *   legal appendices, docs, SEO metadata, and sitemaps.
 * - Redirects public visits to `/game`, `/free-hosting`, `/infra`, and `/infra/configure`
 *   cleanly to the master portal (`https://sparrowx.net/` on subdomains, `/` locally).
 * - Keeps signed-in client dashboards (`/infra/dashboard`, `/game/dashboard`) intact
 *   for existing customers.
 * - Keeps Managed PostgreSQL (`db.sparrowx.net`), Deploy PaaS (`deploy.sparrowx.net`),
 *   Edge WAF/Shield (`sec.sparrowx.net`), NetSec, API Gateway, Drop, and Keys live.
 * - Hides Community Support sections (Community & Support Bento cell, Discord Support Desk
 *   links/cards, and "community support" SLA copy).
 *
 * To restore VPS/VDS, Game Hosting & Community Support sections after Razorpay approval,
 * flip this single flag back to `false` and redeploy.
 */
export const IAAS_ONLY_REVIEW_MODE = false as boolean;
export const HIDE_VPS_VDS_AND_GAME_MODE = IAAS_ONLY_REVIEW_MODE;

/**
 * Returns a redirect target pointing to the main portal without looping back into
 * subdomain root redirects (e.g. `infra.sparrowx.net/` -> `https://sparrowx.net/`).
 */
export function resolveComplianceRedirectTarget(): { href?: string; to?: "/" } {
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith(".sparrowx.net")) {
      return { href: "https://sparrowx.net/" };
    }
  }
  return { to: "/" };
}
