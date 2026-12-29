export const HUMAN_SUPPORT_COMMON_ISSUES = [
  "Server Down / VPS Offline",
  "Billing, UPI & SparrowX Coins",
  "DDoS / Shield WAF Alert",
  "Account / Login / SSO Issue",
  "Game Server / Panel Issue",
  "Database / Deploy / Domain Issue",
  "Sales & Custom Plan Inquiry",
  "Other Technical Issue",
] as const;

export type HumanSupportCommonIssue = (typeof HUMAN_SUPPORT_COMMON_ISSUES)[number];
