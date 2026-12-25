/**
 * Temporary IaaS-only compliance mode for Razorpay website revival review.
 *
 * When `true`:
 * - Hides Server Services (Game Hosting / Pterodactyl / Free Game Hosting) and redirects
 *   `/game` and `/free-hosting` to `/infra`.
 * - Hides Community Support sections (Community & Support Bento cell, Discord Support Desk
 *   links/cards, and "community support" SLA copy).
 * - Positions public copy strictly around Infrastructure as a Service (IaaS).
 *
 * To restore all Game Hosting & Community Support sections after Razorpay approval,
 * flip this single flag back to `false` and redeploy.
 */
export const IAAS_ONLY_REVIEW_MODE = true as boolean;
