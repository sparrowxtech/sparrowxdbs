import React from "react";
import { Floating3DVisual } from "@/components/ui/Floating3DVisual";

export type ProcessorChipVariant = "xeon";

export interface Real3DProcessorChipProps {
  variant: ProcessorChipVariant;
  alt: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  autoActivate?: boolean;
}

/**
 * Compatibility wrapper rendering the original 3D floating Intel Xeon SVG processor design.
 */
export function Real3DProcessorChip({
  alt,
  size = "md",
  className = "",
}: Real3DProcessorChipProps) {
  return (
    <Floating3DVisual
      src="/3d/intel-xeon-processor.svg"
      alt={alt || "3D floating Intel Xeon Gold Enterprise Processor"}
      accent="cyan"
      size={size}
      className={className}
    />
  );
}
