import { z } from "zod";

export const sparrowXReelSchema = z.object({
  darkMode: z.boolean().describe("Dark Midnight Black (#05060A) vs Light Grid (#F7F8FA)"),
  enableVoiceover: z.boolean().describe("Enable AI neural voiceover narration"),
  showCaptions: z.boolean().describe("Show synced animated voiceover captions"),
  accentOrange: z.string().describe("Primary SparrowX orange-red accent"),
  accentCyan: z.string().describe("Secondary SparrowX cyan accent"),
  hookTitle: z.string().describe("Scene 1 headline"),
  scene2Title: z.string().describe("Scene 2 headline"),
  scene3Title: z.string().describe("Scene 3 headline"),
  brandName: z.string().describe("Final lockup wordmark"),
  tagline: z.string().describe("Final lockup tagline"),
  domain: z.string().describe("Primary domain shown in lockup"),
  paasPrice: z.string().describe("Vibe-Coder PaaS monthly price"),
  aiPrice: z.string().describe("AI & MCP Hosting monthly price"),
  vpsPrice: z.string().describe("Intel Xeon KVM VPS monthly price"),
});

export type SparrowXReelProps = z.infer<typeof sparrowXReelSchema>;

export const defaultSparrowXReelProps: SparrowXReelProps = {
  darkMode: true,
  enableVoiceover: true,
  showCaptions: true,
  accentOrange: "#F96246",
  accentCyan: "#38BDF8",
  hookTitle: "High ping.",
  scene2Title: "Your code isn't broken.",
  scene3Title: "Host closer. Pay in INR.",
  brandName: "SPARROWX",
  tagline: "Indian Bare-Metal Cloud & AI Infra",
  domain: "sparrowx.net",
  paasPrice: "₹299/mo",
  aiPrice: "₹599/mo",
  vpsPrice: "₹999/mo",
};
