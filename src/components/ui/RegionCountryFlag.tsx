import React from "react";

export type SupportedFlagCode = "IN" | "SG" | "AU" | "DE" | "FR" | "GB" | "US";

export interface RegionCountryFlagProps {
  regionId?: string | undefined;
  countryCode?: string | undefined;
  className?: string | undefined;
}

const FLAG_LABELS: Record<SupportedFlagCode, string> = {
  IN: "India flag",
  SG: "Singapore flag",
  AU: "Australia flag",
  DE: "Germany flag",
  FR: "France flag",
  GB: "United Kingdom flag",
  US: "United States flag",
};

export function resolveCountryFlagCode(
  regionId?: string,
  countryCode?: string,
): SupportedFlagCode {
  const raw = (countryCode || regionId || "").trim().toLowerCase();
  if (
    raw === "in" ||
    raw === "in-mum" ||
    raw === "in-mum1" ||
    raw === "in-bom" ||
    raw === "in-bom1" ||
    raw === "in-maa" ||
    raw === "india" ||
    raw === "mumbai"
  ) {
    return "IN";
  }
  if (
    raw === "sg" ||
    raw === "sg-sin" ||
    raw === "sg-sin1" ||
    raw === "singapore"
  ) {
    return "SG";
  }
  if (raw === "au" || raw === "au-syd" || raw === "sydney" || raw === "australia") {
    return "AU";
  }
  if (
    raw === "de" ||
    raw === "de-fra" ||
    raw === "eu-fra" ||
    raw === "eu" ||
    raw === "frankfurt" ||
    raw === "germany"
  ) {
    return "DE";
  }
  if (raw === "fr" || raw === "fr-gra" || raw === "france") {
    return "FR";
  }
  if (raw === "gb" || raw === "uk" || raw === "uk-lon" || raw === "london") {
    return "GB";
  }
  if (
    raw === "us" ||
    raw === "usa" ||
    raw === "us-east" ||
    raw === "us-west" ||
    raw === "ca"
  ) {
    return "US";
  }
  return "IN";
}

function IndiaFlagSvg() {
  const spokes = Array.from({ length: 12 }, (_, i) => i * 30);
  return (
    <svg viewBox="0 0 30 20" className="block h-full w-full" aria-hidden="true">
      <rect width="30" height="6.67" y="0" fill="#FF9933" />
      <rect width="30" height="6.67" y="6.67" fill="#FFFFFF" />
      <rect width="30" height="6.67" y="13.33" fill="#138808" />
      <g transform="translate(15 10)">
        <circle r="2.4" fill="none" stroke="#000080" strokeWidth="0.45" />
        <circle r="0.4" fill="#000080" />
        {spokes.map((angle) => (
          <line
            key={angle}
            x1="0"
            y1="-2.3"
            x2="0"
            y2="2.3"
            stroke="#000080"
            strokeWidth="0.22"
            transform={`rotate(${angle})`}
          />
        ))}
      </g>
    </svg>
  );
}

function SingaporeFlagSvg() {
  return (
    <svg viewBox="0 0 30 20" className="block h-full w-full" aria-hidden="true">
      <rect width="30" height="10" y="0" fill="#EF3340" />
      <rect width="30" height="10" y="10" fill="#FFFFFF" />
      <circle cx="6.8" cy="5" r="3.4" fill="#FFFFFF" />
      <circle cx="8" cy="5" r="2.9" fill="#EF3340" />
      <circle cx="9.6" cy="3.1" r="0.55" fill="#FFFFFF" />
      <circle cx="11.3" cy="4.4" r="0.55" fill="#FFFFFF" />
      <circle cx="10.6" cy="6.4" r="0.55" fill="#FFFFFF" />
      <circle cx="8.6" cy="6.4" r="0.55" fill="#FFFFFF" />
      <circle cx="7.9" cy="4.4" r="0.55" fill="#FFFFFF" />
    </svg>
  );
}

function UnionJackCanton({ width = 15, height = 10 }: { width?: number; height?: number }) {
  return (
    <g>
      <rect width={width} height={height} fill="#012169" />
      <path d={`M0,0 L${width},${height} M${width},0 L0,${height}`} stroke="#FFFFFF" strokeWidth="2.1" />
      <path d={`M0,0 L${width},${height} M${width},0 L0,${height}`} stroke="#C8102E" strokeWidth="1.0" />
      <path
        d={`M${width / 2},0 L${width / 2},${height} M0,${height / 2} L${width},${height / 2}`}
        stroke="#FFFFFF"
        strokeWidth="3.2"
      />
      <path
        d={`M${width / 2},0 L${width / 2},${height} M0,${height / 2} L${width},${height / 2}`}
        stroke="#C8102E"
        strokeWidth="1.8"
      />
    </g>
  );
}

function AustraliaFlagSvg() {
  return (
    <svg viewBox="0 0 30 20" className="block h-full w-full" aria-hidden="true">
      <rect width="30" height="20" fill="#00008B" />
      <UnionJackCanton width={15} height={10} />
      <circle cx="7.5" cy="15" r="1.4" fill="#FFFFFF" />
      <circle cx="22.5" cy="4.2" r="0.9" fill="#FFFFFF" />
      <circle cx="25.5" cy="8.2" r="0.9" fill="#FFFFFF" />
      <circle cx="19.5" cy="9.2" r="0.9" fill="#FFFFFF" />
      <circle cx="22.5" cy="15.2" r="0.9" fill="#FFFFFF" />
      <circle cx="24.2" cy="11.8" r="0.55" fill="#FFFFFF" />
    </svg>
  );
}

function GermanyFlagSvg() {
  return (
    <svg viewBox="0 0 30 20" className="block h-full w-full" aria-hidden="true">
      <rect width="30" height="6.67" y="0" fill="#111111" />
      <rect width="30" height="6.67" y="6.67" fill="#DD0000" />
      <rect width="30" height="6.67" y="13.33" fill="#FFCE00" />
    </svg>
  );
}

function FranceFlagSvg() {
  return (
    <svg viewBox="0 0 30 20" className="block h-full w-full" aria-hidden="true">
      <rect width="10" height="20" x="0" fill="#0055A4" />
      <rect width="10" height="20" x="10" fill="#FFFFFF" />
      <rect width="10" height="20" x="20" fill="#EF4135" />
    </svg>
  );
}

function UkFlagSvg() {
  return (
    <svg viewBox="0 0 30 20" className="block h-full w-full" aria-hidden="true">
      <UnionJackCanton width={30} height={20} />
    </svg>
  );
}

function UsFlagSvg() {
  const stripes = Array.from({ length: 7 }, (_, i) => i * 2 * (20 / 13));
  return (
    <svg viewBox="0 0 30 20" className="block h-full w-full" aria-hidden="true">
      <rect width="30" height="20" fill="#FFFFFF" />
      {stripes.map((y) => (
        <rect key={y} x="0" y={y} width="30" height={20 / 13} fill="#B22234" />
      ))}
      <rect x="0" y="0" width="12.5" height={(20 / 13) * 7} fill="#3C3B6E" />
      {[2, 4.5, 7, 9.5].map((cx) =>
        [1.8, 4.4, 7, 9.4].map((cy) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="0.55" fill="#FFFFFF" />
        )),
      )}
    </svg>
  );
}

export function RegionCountryFlag({
  regionId,
  countryCode,
  className = "w-5 h-3.5 rounded-[3px]",
}: RegionCountryFlagProps) {
  const code = resolveCountryFlagCode(regionId, countryCode);
  return (
    <span
      role="img"
      aria-label={FLAG_LABELS[code]}
      title={FLAG_LABELS[code].replace(" flag", "")}
      className={`inline-block shrink-0 overflow-hidden align-middle ring-1 ring-white/15 ${className}`}
    >
      {code === "IN" ? (
        <IndiaFlagSvg />
      ) : code === "SG" ? (
        <SingaporeFlagSvg />
      ) : code === "AU" ? (
        <AustraliaFlagSvg />
      ) : code === "DE" ? (
        <GermanyFlagSvg />
      ) : code === "FR" ? (
        <FranceFlagSvg />
      ) : code === "GB" ? (
        <UkFlagSvg />
      ) : (
        <UsFlagSvg />
      )}
    </span>
  );
}
