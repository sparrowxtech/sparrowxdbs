import React, { useState } from "react";

export interface Css3DMetallicProcessorProps {
  variant: "xeon" | "ryzen";
  tiltX?: number;
  tiltY?: number;
  className?: string;
}

/**
 * Lightweight pure-CSS 3D metallic processor (perspective: 800px, preserve-3d, zero WebGL).
 * - `xeon`: Brushed silver-titanium rectangular IHS, dark-blue PCB substrate, subtle gold corner trim.
 * - `ryzen`: Iconic notched AM5 metallic IHS, dark PCB with electric-blue/crimson accent traces.
 * Supports smooth parent-driven mouse-move tilt and click-to-spin 360° animation.
 */
export function Css3DMetallicProcessor({
  variant,
  tiltX = 0,
  tiltY = 0,
  className = "",
}: Css3DMetallicProcessorProps) {
  const [spinCount, setSpinCount] = useState(0);
  const isXeon = variant === "xeon";

  const rotX = tiltX;
  const rotY = tiltY + spinCount * 360;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setSpinCount((c) => c + 1);
      }}
      title={`Click to spin ${isXeon ? "Core Compute" : "Performance Compute"} module`}
      aria-label={`Interactive 3D ${isXeon ? "Core Compute" : "Performance Compute"} module — click to spin`}
      className={`spx-cpu3d-stage shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${className}`}
    >
      <div
        className={`spx-cpu3d-body ${isXeon ? "spx-cpu3d-xeon" : "spx-cpu3d-ryzen"}`}
        style={{
          transform: `rotateX(${rotX.toFixed(1)}deg) rotateY(${rotY.toFixed(1)}deg)`,
        }}
      >
        {/* PCB Substrate back & thickness */}
        <span className="spx-cpu3d-face spx-cpu3d-back" aria-hidden="true" />
        <span className="spx-cpu3d-edge spx-cpu3d-edge-top" aria-hidden="true" />
        <span className="spx-cpu3d-edge spx-cpu3d-edge-bottom" aria-hidden="true" />
        <span className="spx-cpu3d-edge spx-cpu3d-edge-left" aria-hidden="true" />
        <span className="spx-cpu3d-edge spx-cpu3d-edge-right" aria-hidden="true" />

        {/* Front PCB Substrate */}
        <span className="spx-cpu3d-face spx-cpu3d-pcb">
          {/* Corner SMD pads / gold trim (Xeon) or accent traces (Ryzen) */}
          {isXeon ? (
            <>
              <span className="spx-cpu3d-gold-corner spx-cpu3d-gc-tl" aria-hidden="true" />
              <span className="spx-cpu3d-gold-corner spx-cpu3d-gc-tr" aria-hidden="true" />
              <span className="spx-cpu3d-gold-corner spx-cpu3d-gc-bl" aria-hidden="true" />
              <span className="spx-cpu3d-gold-corner spx-cpu3d-gc-br" aria-hidden="true" />
            </>
          ) : (
            <>
              <span className="spx-cpu3d-trace spx-cpu3d-tr-1" aria-hidden="true" />
              <span className="spx-cpu3d-trace spx-cpu3d-tr-2" aria-hidden="true" />
              <span className="spx-cpu3d-trace spx-cpu3d-tr-3" aria-hidden="true" />
              <span className="spx-cpu3d-trace spx-cpu3d-tr-4" aria-hidden="true" />
            </>
          )}

          {/* Extruded Metallic IHS Lid */}
          <span
            className={`spx-cpu3d-ihs ${isXeon ? "spx-cpu3d-ihs-xeon" : "spx-cpu3d-ihs-ryzen"}`}
          >
            <span className="spx-cpu3d-sheen" aria-hidden="true" />
            <span className="spx-cpu3d-etch">
              {isXeon ? (
                <>
                  <span className="spx-cpu3d-etch-main">CORE</span>
                  <span className="spx-cpu3d-etch-sub spx-cpu3d-etch-gold">ECC</span>
                </>
              ) : (
                <>
                  <span className="spx-cpu3d-etch-main">PERF</span>
                  <span className="spx-cpu3d-etch-sub spx-cpu3d-etch-red">HIGH-CLOCK</span>
                </>
              )}
            </span>
          </span>
        </span>
      </div>
    </button>
  );
}
