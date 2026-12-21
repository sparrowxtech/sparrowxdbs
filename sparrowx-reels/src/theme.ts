import { loadFont as loadInter } from "@remotion/google-fonts/Inter";
import { loadFont as loadJetBrainsMono } from "@remotion/google-fonts/JetBrainsMono";

const inter = loadInter("normal", {
  weights: ["400", "500", "600", "700", "800"],
  subsets: ["latin"],
});

const jetbrainsMono = loadJetBrainsMono("normal", {
  weights: ["400", "500", "600", "700"],
  subsets: ["latin"],
});

export const FONT_SANS = inter.fontFamily;
export const FONT_MONO = jetbrainsMono.fontFamily;

export const SAFE_ZONE = {
  paddingTop: 220,
  paddingBottom: 340,
  paddingX: 64,
} as const;

export const SPRING_CONFIG = {
  damping: 14,
  stiffness: 180,
  mass: 1,
} as const;

export interface ReelTheme {
  darkMode: boolean;
  bg: string;
  gridLine: string;
  surface: string;
  surfaceElevated: string;
  surfaceGlass: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  shadowCard: string;
  shadowStrong: string;
  accentOrange: string;
  accentCyan: string;
  green: string;
  greenBg: string;
  greenBorder: string;
  red: string;
  redBg: string;
  redBorder: string;
}

export const getTheme = (
  darkMode: boolean,
  accentOrange = "#F96246",
  accentCyan = "#38BDF8",
): ReelTheme => {
  if (darkMode) {
    return {
      darkMode: true,
      bg: "#05060A",
      gridLine: "#151924",
      surface: "#0D111A",
      surfaceElevated: "#121826",
      surfaceGlass: "rgba(18, 24, 38, 0.82)",
      border: "rgba(255, 255, 255, 0.09)",
      borderStrong: "rgba(255, 255, 255, 0.16)",
      textPrimary: "#F8FAFC",
      textSecondary: "#CBD5E1",
      textMuted: "#64748B",
      shadowCard: "0 20px 50px rgba(0, 0, 0, 0.55), 0 1px 0 rgba(255,255,255,0.06) inset",
      shadowStrong: "0 28px 70px rgba(0, 0, 0, 0.72), 0 1px 0 rgba(255,255,255,0.08) inset",
      accentOrange,
      accentCyan,
      green: "#10B981",
      greenBg: "rgba(16, 185, 129, 0.14)",
      greenBorder: "rgba(16, 185, 129, 0.35)",
      red: "#EF4444",
      redBg: "rgba(239, 68, 68, 0.16)",
      redBorder: "rgba(239, 68, 68, 0.42)",
    };
  }

  return {
    darkMode: false,
    bg: "#F7F8FA",
    gridLine: "#E5E7EB",
    surface: "#FFFFFF",
    surfaceElevated: "#FFFFFF",
    surfaceGlass: "rgba(255, 255, 255, 0.88)",
    border: "rgba(15, 23, 42, 0.09)",
    borderStrong: "rgba(15, 23, 42, 0.15)",
    textPrimary: "#0F172A",
    textSecondary: "#334155",
    textMuted: "#64748B",
    shadowCard: "0 18px 42px rgba(15, 23, 42, 0.07), 0 2px 8px rgba(15, 23, 42, 0.04)",
    shadowStrong: "0 24px 60px rgba(15, 23, 42, 0.12), 0 4px 12px rgba(15, 23, 42, 0.06)",
    accentOrange,
    accentCyan,
    green: "#059669",
    greenBg: "rgba(16, 185, 129, 0.12)",
    greenBorder: "rgba(16, 185, 129, 0.32)",
    red: "#DC2626",
    redBg: "rgba(239, 68, 68, 0.11)",
    redBorder: "rgba(239, 68, 68, 0.35)",
  };
};
