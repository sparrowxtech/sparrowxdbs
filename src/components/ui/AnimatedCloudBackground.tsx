import React from "react";

interface AnimatedCloudBackgroundProps {
  variant?: "emerald" | "sky" | "amber" | "violet" | "rose" | "lime";
  intensity?: "full" | "subtle";
}

/**
 * Pure jet-black static backdrop (zero background dots, grids, orbs, or beams).
 */
export const AnimatedCloudBackground: React.FC<AnimatedCloudBackgroundProps> = () => (
  <div
    aria-hidden="true"
    className="pointer-events-none fixed inset-0 z-0 bg-black"
  />
);
