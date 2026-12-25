export type InfraCategory = "vps" | "vds" | "bare-metal" | "dedicated";

export type InfraProcessorTier = "xeon-gold" | "ryzen-9950x";

export type InfraRegionId =
  | "sg-sin"
  | "au-syd"
  | "in-mum"
  | "in-maa"
  | "uk-lon"
  | "de-fra"
  | "fr-gra";

export interface InfraRegion {
  id: InfraRegionId;
  name: string;
  country: string;
  city: string;
  code: string;
  flag: string;
  hub: "Singapore" | "India" | "Australia";
  role: string;
  latencyHint: string;
  uplink: string;
  lookingGlassHost: string;
  coordinates: { lat: number; lon: number };
}

/**
 * Unified APAC infrastructure nodes — identical pricing across Singapore and Sydney, Australia (0% Sydney surcharge).
 */
export const INFRA_REGIONS: InfraRegion[] = [
  {
    id: "sg-sin",
    name: "Singapore",
    country: "Singapore",
    city: "Singapore",
    code: "SIN",
    flag: "🇸🇬",
    hub: "Singapore",
    role: "SEA & India Low-Latency Hub",
    latencyHint: "SEA & India Low-Latency Hub",
    uplink: "1 Gbps Port · Always-On L3/L4 DDoS",
    lookingGlassHost: "lg-sg.sparrowx.net",
    coordinates: { lat: 1.3521, lon: 103.8198 },
  },
  {
    id: "in-mum",
    name: "Mumbai, India",
    country: "India",
    city: "Mumbai, MH",
    code: "BOM",
    flag: "🇮🇳",
    hub: "India",
    role: "India Direct Low-Latency Hub",
    latencyHint: "India Direct Low-Latency Hub · 0% Surcharge",
    uplink: "1 Gbps Port · Always-On L3/L4 DDoS",
    lookingGlassHost: "lg-in.sparrowx.net",
    coordinates: { lat: 19.076, lon: 72.8777 },
  },
  {
    id: "au-syd",
    name: "Sydney, Australia",
    country: "Australia",
    city: "Sydney, NSW",
    code: "SYD",
    flag: "🇦🇺",
    hub: "Australia",
    role: "Oceania / ANZ Hub",
    latencyHint: "Oceania / ANZ Hub · 0% Surcharge",
    uplink: "1 Gbps Port · Always-On L3/L4 DDoS",
    lookingGlassHost: "lg-syd.sparrowx.net",
    coordinates: { lat: -33.8688, lon: 151.2093 },
  },
];

export type InfraOsIconKey =
  | "ubuntu"
  | "debian"
  | "almalinux"
  | "rockylinux"
  | "oraclelinux"
  | "opensuse"
  | "gentoo"
  | "fedora"
  | "centos"
  | "archlinux"
  | "alpinelinux"
  | "kalilinux"
  | "freebsd"
  | "windows"
  | "proxmox"
  | "docker";

export interface InfraOsImage {
  id: string;
  label: string;
  version: string;
  family: "Linux" | "Windows" | "Apps";
  iconKey: InfraOsIconKey;
  brandColor: string;
  tagline: string;
  monthlyAddonUsd: number;
  monthlyAddonInr: number;
}

export const INFRA_OS_IMAGES: InfraOsImage[] = [
  {
    id: "ubuntu-24-04",
    label: "Ubuntu",
    version: "24.04 LTS",
    family: "Linux",
    iconKey: "ubuntu",
    brandColor: "#E95420",
    tagline: "Hardened LTS · Cloud-init & full root SSH",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "ubuntu-22-04",
    label: "Ubuntu",
    version: "22.04 LTS",
    family: "Linux",
    iconKey: "ubuntu",
    brandColor: "#E95420",
    tagline: "Battle-tested LTS for 24/7 production",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "ubuntu-20-04",
    label: "Ubuntu",
    version: "20.04 LTS",
    family: "Linux",
    iconKey: "ubuntu",
    brandColor: "#E95420",
    tagline: "Focal LTS · Legacy workload & Cloud-Init ready",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "debian-12",
    label: "Debian",
    version: "12 Bookworm",
    family: "Linux",
    iconKey: "debian",
    brandColor: "#D70A53",
    tagline: "Minimal, low-overhead server base",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "debian-11",
    label: "Debian",
    version: "11 Bullseye",
    family: "Linux",
    iconKey: "debian",
    brandColor: "#D70A53",
    tagline: "Stable Bullseye · Cloud-Init genericcloud image",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "almalinux-9",
    label: "AlmaLinux",
    version: "9.4 Enterprise",
    family: "Linux",
    iconKey: "almalinux",
    brandColor: "#38BDF8",
    tagline: "RHEL-compatible · Web panel ready",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "almalinux-8",
    label: "AlmaLinux",
    version: "8 Enterprise",
    family: "Linux",
    iconKey: "almalinux",
    brandColor: "#38BDF8",
    tagline: "RHEL 8 ABI-compatible · cPanel & legacy enterprise",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "rocky-9",
    label: "Rocky Linux",
    version: "9 Enterprise",
    family: "Linux",
    iconKey: "rockylinux",
    brandColor: "#10B981",
    tagline: "1:1 Enterprise Linux binary compatible",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "rocky-8",
    label: "Rocky Linux",
    version: "8 Enterprise",
    family: "Linux",
    iconKey: "rockylinux",
    brandColor: "#10B981",
    tagline: "Enterprise Linux 8 Cloud-Init image",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "oracle-9",
    label: "Oracle Linux",
    version: "9 UEK",
    family: "Linux",
    iconKey: "oraclelinux",
    brandColor: "#F80000",
    tagline: "Unbreakable Enterprise Kernel 9 · Cloud-Init",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "oracle-8",
    label: "Oracle Linux",
    version: "8 UEK",
    family: "Linux",
    iconKey: "oraclelinux",
    brandColor: "#F80000",
    tagline: "Oracle Enterprise Linux 8 · Database & ERP tuned",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "opensuse-tumbleweed",
    label: "openSUSE",
    version: "Tumbleweed",
    family: "Linux",
    iconKey: "opensuse",
    brandColor: "#73BA25",
    tagline: "Rolling openSUSE minimal VM · YaST & Btrfs ready",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "gentoo",
    label: "Gentoo Linux",
    version: "Cloud Hardened",
    family: "Linux",
    iconKey: "gentoo",
    brandColor: "#9992C7",
    tagline: "Portage source-tuned OpenStack/Cloud-Init image",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "fedora-41",
    label: "Fedora Server",
    version: "41 Latest",
    family: "Linux",
    iconKey: "fedora",
    brandColor: "#51A2DA",
    tagline: "Modern kernel & Cockpit web console",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "centos-9",
    label: "CentOS Stream",
    version: "9 Rolling",
    family: "Linux",
    iconKey: "centos",
    brandColor: "#A855F7",
    tagline: "Upstream Enterprise Linux stream",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "arch-latest",
    label: "Arch Linux",
    version: "Rolling",
    family: "Linux",
    iconKey: "archlinux",
    brandColor: "#1793D1",
    tagline: "Lightweight rolling release for power users",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "alpine-3-21",
    label: "Alpine Linux",
    version: "3.21 Minimal",
    family: "Linux",
    iconKey: "alpinelinux",
    brandColor: "#0EA5E9",
    tagline: "Ultra-lean musl security-focused OS",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "kali-latest",
    label: "Kali Linux",
    version: "2026 Rolling",
    family: "Linux",
    iconKey: "kalilinux",
    brandColor: "#60A5FA",
    tagline: "Security auditing & pentest toolkit",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "freebsd-14",
    label: "FreeBSD",
    version: "14.2 Release",
    family: "Linux",
    iconKey: "freebsd",
    brandColor: "#EF4444",
    tagline: "ZFS & high-throughput networking",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
  {
    id: "windows-2022",
    label: "Windows Server",
    version: "2022 Standard",
    family: "Windows",
    iconKey: "windows",
    brandColor: "#00A4EF",
    tagline: "Full RDP access · Licensed image",
    monthlyAddonUsd: 24,
    monthlyAddonInr: 1999,
  },
  {
    id: "windows-2025",
    label: "Windows Server",
    version: "2025 Datacenter",
    family: "Windows",
    iconKey: "windows",
    brandColor: "#38BDF8",
    tagline: "Latest Windows Server + full RDP",
    monthlyAddonUsd: 28,
    monthlyAddonInr: 2399,
  },
  {
    id: "docker-ubuntu",
    label: "Docker + Ubuntu",
    version: "24.04 + Compose",
    family: "Apps",
    iconKey: "docker",
    brandColor: "#2496ED",
    tagline: "Pre-installed Docker Engine & Compose",
    monthlyAddonUsd: 0,
    monthlyAddonInr: 0,
  },
];

export const DEDICATED_IPV4_ADDON_USD = 3.5;
export const DEDICATED_IPV4_ADDON_INR = 299;

export interface InfraServerPlan {
  id: string;
  category: "vps" | "vds";
  processorTier: InfraProcessorTier;
  name: string;
  tagline: string;
  bestFor: string;
  cpuModel: string;
  coresThreads: string;
  cpuAllocation: "Fair-Share vCPU" | "1:1 Pinned Physical Cores";
  clockGhz: string;
  ram: string;
  storage: string;
  transferTb: number;
  transferLabel: string;
  portSpeed: string;
  ipTerms: string;
  dedicatedIpv4Included: boolean;
  network: string;
  ddosProtection: string;
  deployTime: string;
  priceMonthlyUsd: number;
  priceMonthlyInr: number;
  featured?: boolean;
  regions: InfraRegionId[];
  visual3d: string;
  specsHighlights: string[];
  nodeLocation?: string;
  inStock?: boolean;
  isVds?: boolean;
  badge?: string;
}

const APAC_UNIFIED_REGIONS: InfraRegionId[] = ["sg-sin", "in-mum", "au-syd"];

export const INFRA_PLANS: InfraServerPlan[] = [
  // =========================================================================
  // 1. STRATEGIC VPS PLANS — INTEL XEON GOLD (FAIR-SHARE vCPU · ECC MEMORY)
  // =========================================================================
  {
    id: "xeon-vps-1",
    category: "vps",
    processorTier: "xeon-gold",
    name: "Xeon Gold-1",
    tagline: "Intel Xeon Gold KVM server with 4 GB ECC memory for SA-MP, Terraria, Discord bots, websites, VPNs.",
    bestFor: "SA-MP, Terraria, Discord bots, websites, VPNs",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "2 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Enterprise Core · ECC",
    ram: "4 GB ECC",
    storage: "40 GB NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "60 secs",
    priceMonthlyUsd: 4.8,
    priceMonthlyInr: 420,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "2 vCPU Intel Xeon Gold with 4 GB ECC memory",
      "40 GB enterprise NVMe storage",
      "2 TB monthly transfer · soft-throttled after quota (zero overage fees)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "xeon-vps-2",
    category: "vps",
    processorTier: "xeon-gold",
    name: "Xeon Gold-2",
    tagline: "Intel Xeon Gold KVM server with 8 GB ECC memory for Minecraft SMP, FiveM dev, Docker, light databases.",
    bestFor: "Minecraft SMP, FiveM dev, Docker, light databases",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "4 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Enterprise Core · ECC",
    ram: "8 GB ECC",
    storage: "80 GB NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "60 secs",
    priceMonthlyUsd: 9.6,
    priceMonthlyInr: 839,
    featured: true,
    badge: "Popular",
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "4 vCPU Intel Xeon Gold with 8 GB ECC memory",
      "80 GB enterprise NVMe storage",
      "2 TB monthly transfer · soft-throttled after quota (zero overage fees)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "xeon-vps-3",
    category: "vps",
    processorTier: "xeon-gold",
    name: "Xeon Gold-3",
    tagline: "Intel Xeon Gold KVM server with 12 GB ECC memory for Modded SMP, mid-size APIs, Docker stacks.",
    bestFor: "Modded SMP, mid-size APIs, Docker stacks",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "4 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Enterprise Core · ECC",
    ram: "12 GB ECC",
    storage: "100 GB NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "60 secs",
    priceMonthlyUsd: 14.4,
    priceMonthlyInr: 1259,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "4 vCPU Intel Xeon Gold with 12 GB ECC memory",
      "100 GB enterprise NVMe storage",
      "2 TB monthly transfer · soft-throttled after quota (zero overage fees)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "xeon-vps-4",
    category: "vps",
    processorTier: "xeon-gold",
    name: "Xeon Gold-4",
    tagline: "Intel Xeon Gold KVM server with 16 GB ECC memory for Valheim, Palworld, multi-container backends, ERP.",
    bestFor: "Valheim, Palworld, multi-container backends, ERP",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "6 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Enterprise Core · ECC",
    ram: "16 GB ECC",
    storage: "140 GB NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "60 secs",
    priceMonthlyUsd: 20.4,
    priceMonthlyInr: 1679,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "6 vCPU Intel Xeon Gold with 16 GB ECC memory",
      "140 GB enterprise NVMe storage",
      "2 TB monthly transfer · soft-throttled after quota (zero overage fees)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "xeon-vps-5",
    category: "vps",
    processorTier: "xeon-gold",
    name: "Xeon Gold-5",
    tagline: "Intel Xeon Gold KVM server with 24 GB ECC memory for Active game communities, staging clusters, SaaS.",
    bestFor: "Active game communities, staging clusters, SaaS",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "8 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Enterprise Core · ECC",
    ram: "24 GB ECC",
    storage: "200 GB NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "60 secs",
    priceMonthlyUsd: 31.2,
    priceMonthlyInr: 2639,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "8 vCPU Intel Xeon Gold with 24 GB ECC memory",
      "200 GB enterprise NVMe storage",
      "2 TB monthly transfer · soft-throttled after quota (zero overage fees)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "xeon-vps-6",
    category: "vps",
    processorTier: "xeon-gold",
    name: "Xeon Gold-6",
    tagline: "Intel Xeon Gold KVM server with 32 GB ECC memory for Multi-server game hubs, caching, analytics, SaaS.",
    bestFor: "Multi-server game hubs, caching, analytics, SaaS",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "8 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Enterprise Core · ECC",
    ram: "32 GB ECC",
    storage: "240 GB NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "60 secs",
    priceMonthlyUsd: 43.2,
    priceMonthlyInr: 3600,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "8 vCPU Intel Xeon Gold with 32 GB ECC memory",
      "240 GB enterprise NVMe storage",
      "2 TB monthly transfer · soft-throttled after quota (zero overage fees)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "xeon-vps-7",
    category: "vps",
    processorTier: "xeon-gold",
    name: "Xeon Gold-7",
    tagline: "Intel Xeon Gold KVM server with 48 GB ECC memory for High-player networks, heavy DBs, multi-app nodes.",
    bestFor: "High-player networks, heavy DBs, multi-app nodes",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "10 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Enterprise Core · ECC",
    ram: "48 GB ECC",
    storage: "320 GB NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "60 secs",
    priceMonthlyUsd: 64.8,
    priceMonthlyInr: 5399,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "10 vCPU Intel Xeon Gold with 48 GB ECC memory",
      "320 GB enterprise NVMe storage",
      "2 TB monthly transfer · soft-throttled after quota (zero overage fees)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },

  // =========================================================================
  // 2. STRATEGIC VPS PLANS — AMD RYZEN 9 9950X (FAIR-SHARE vCPU · UP TO 5.7 GHZ)
  // =========================================================================
  {
    id: "ryzen-vps-1",
    category: "vps",
    processorTier: "ryzen-9950x",
    name: "Ryzen VPS-1",
    tagline: "Extreme single-thread speed up to 5.7 GHz for Discord bots, trading bots, and low-latency proxies.",
    bestFor: "Discord/trading bots, low-latency proxies",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "2 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Up to 5.7 GHz · DDR5",
    ram: "4 GB DDR5",
    storage: "40 GB Gen4 NVMe",
    transferTb: 1,
    transferLabel: "1 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "1 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 11,
    priceMonthlyInr: 949,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "AMD Ryzen 9 9950X boost up to 5.7 GHz for instant response",
      "4 GB DDR5 + 40 GB Gen4 NVMe in Singapore or Sydney",
      "1 TB monthly transfer · soft 10 Mbps throttle, zero overage fees",
      "KVM virtualization, full root SSH & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "ryzen-vps-2",
    category: "vps",
    processorTier: "ryzen-9950x",
    name: "Ryzen VPS-2",
    tagline: "High-clock Gen4 NVMe VPS designed for small game servers and low-latency PHP/Node APIs.",
    bestFor: "Small game servers, fast PHP/Node APIs",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "4 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Up to 5.7 GHz · DDR5",
    ram: "8 GB DDR5",
    storage: "80 GB Gen4 NVMe",
    transferTb: 2,
    transferLabel: "2 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "2 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 21,
    priceMonthlyInr: 1799,
    featured: true,
    badge: "Popular",
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "4 fair-share Ryzen 9 9950X vCPUs up to 5.7 GHz clock speed",
      "8 GB DDR5 + 80 GB Gen4 NVMe eliminates chunk & API latency",
      "2 TB monthly transfer · soft-capped at 10 Mbps, no overage fees",
      "7-day first-order refund + free migration from your current host",
    ],
  },
  {
    id: "ryzen-vps-3",
    category: "vps",
    processorTier: "ryzen-9950x",
    name: "Ryzen VPS-3",
    tagline: "Fast single-thread Zen 5 compute built for modded Minecraft, FiveM, SA-MP, and CI/CD build runners.",
    bestFor: "Modded Minecraft/FiveM, CI/CD runners",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "6 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Up to 5.7 GHz · DDR5",
    ram: "16 GB DDR5",
    storage: "140 GB Gen4 NVMe",
    transferTb: 3,
    transferLabel: "3 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "3 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 39,
    priceMonthlyInr: 3299,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "16 GB DDR5 + 140 GB Gen4 NVMe for fast world loads & builds",
      "Up to 5.7 GHz single-thread throughput cuts game tick lag",
      "3 TB monthly transfer with soft 10 Mbps throttling after quota",
      "Unified pricing across Singapore & Sydney, Australia",
    ],
  },
  {
    id: "ryzen-vps-4",
    category: "vps",
    processorTier: "ryzen-9950x",
    name: "Ryzen VPS-4",
    tagline: "Top-tier fair-share Ryzen 9 9950X VPS for high-tick multiplayer hosts and busy real-time SaaS.",
    bestFor: "High-tick multiplayer hosts, busy SaaS",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "8 vCPU",
    cpuAllocation: "Fair-Share vCPU",
    clockGhz: "Up to 5.7 GHz · DDR5",
    ram: "32 GB DDR5",
    storage: "240 GB Gen4 NVMe",
    transferTb: 5,
    transferLabel: "5 TB / mo",
    portSpeed: "Up to 1 Gbps shared port",
    ipTerms: "Dedicated IPv6 + NAT IPv4 (Dedicated IPv4 +$3.50 / ₹299)",
    dedicatedIpv4Included: false,
    network: "5 TB · Up to 1 Gbps shared port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 72,
    priceMonthlyInr: 5999,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/vps-kvm-cubes.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: false,
    specsHighlights: [
      "8 fair-share Ryzen 9 9950X vCPUs + 32 GB DDR5 RAM",
      "240 GB Gen4 NVMe + 5 TB monthly transfer (zero overage bills)",
      "Always-on L3/L4 DDoS protection & full root SSH / custom ISO",
      "Dedicated IPv4 add-on available at $3.50 / ₹299 per month",
    ],
  },

  // =========================================================================
  // 3. STRATEGIC VDS PLANS — INTEL XEON GOLD (1:1 PINNED PHYSICAL CORES)
  // =========================================================================
  {
    id: "xeon-vds-1",
    category: "vds",
    processorTier: "xeon-gold",
    name: "Xeon VDS-1",
    tagline: "1:1 pinned physical Xeon Gold cores with unshared ECC RAM and 1 Dedicated IPv4 for budget 24/7 game nodes and production databases.",
    bestFor: "Budget 24/7 game nodes (SA-MP/MC), production DBs",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "2 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Zero CPU Steal · ECC",
    ram: "8 GB ECC (Unshared)",
    storage: "100 GB RAID",
    transferTb: 3,
    transferLabel: "3 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "3 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "2 mins",
    priceMonthlyUsd: 24,
    priceMonthlyInr: 1999,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "2 dedicated 1:1 pinned physical cores — zero CPU steal",
      "8 GB unshared ECC RAM + 100 GB enterprise RAID storage",
      "1 Dedicated IPv4 included + Priority 1 Gbps port",
      "3 TB monthly transfer · soft 10 Mbps throttle, zero overage fees",
    ],
  },
  {
    id: "xeon-vds-2",
    category: "vds",
    processorTier: "xeon-gold",
    name: "Xeon VDS-2",
    tagline: "Dedicated Xeon Gold silicon and 16 GB unshared ECC memory for budget-friendly FiveM/Minecraft communities and high-concurrency web clusters.",
    bestFor: "Value FiveM/Minecraft communities, web clusters, SaaS",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "4 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Zero CPU Steal · ECC",
    ram: "16 GB ECC (Unshared)",
    storage: "180 GB RAID",
    transferTb: 5,
    transferLabel: "5 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "5 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "2 mins",
    priceMonthlyUsd: 45,
    priceMonthlyInr: 3799,
    featured: true,
    badge: "Popular",
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "4 pinned physical Xeon Gold cores with 100% sustained load rights",
      "16 GB unshared ECC RAM + 180 GB enterprise RAID storage",
      "1 Dedicated IPv4 included · Priority 1 Gbps port · 5 TB transfer",
      "Identical unified APAC pricing in Singapore and Sydney, Australia",
    ],
  },
  {
    id: "xeon-vds-3",
    category: "vds",
    processorTier: "xeon-gold",
    name: "Xeon VDS-3",
    tagline: "8 dedicated physical Xeon Gold cores with 32 GB ECC for multi-game community clusters, enterprise backends, and heavy Docker/K8s.",
    bestFor: "Multi-game community clusters, backends, Docker/K8s",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "8 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Zero CPU Steal · ECC",
    ram: "32 GB ECC (Unshared)",
    storage: "320 GB RAID",
    transferTb: 8,
    transferLabel: "8 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "8 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "2 mins",
    priceMonthlyUsd: 85,
    priceMonthlyInr: 7199,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "8 dedicated 1:1 pinned physical cores (zero noisy neighbors)",
      "32 GB unshared ECC RAM + 320 GB enterprise RAID storage",
      "1 Dedicated IPv4 included + 8 TB monthly transfer on priority 1 Gbps",
      "KVM virtualization, custom ISO support & always-on L3/L4 DDoS",
    ],
  },
  {
    id: "xeon-vds-4",
    category: "vds",
    processorTier: "xeon-gold",
    name: "Xeon VDS-4",
    tagline: "12 pinned Xeon Gold cores and 64 GB unshared ECC RAM built for budget multi-server game networks, multi-tenant apps, and private clouds.",
    bestFor: "Budget game hosting networks (64 GB), private cloud",
    cpuModel: "Intel Xeon Gold",
    coresThreads: "12 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Zero CPU Steal · ECC",
    ram: "64 GB ECC (Unshared)",
    storage: "500 GB RAID",
    transferTb: 12,
    transferLabel: "12 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "12 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "2 mins",
    priceMonthlyUsd: 155,
    priceMonthlyInr: 12999,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "12 dedicated pinned physical Xeon Gold cores with zero steal",
      "64 GB unshared ECC RAM + 500 GB enterprise RAID array",
      "1 Dedicated IPv4 included + 12 TB monthly transfer (soft 10 Mbps cap)",
      "Free assisted migration + unified Singapore & Sydney pricing",
    ],
  },

  // =========================================================================
  // 4. STRATEGIC VDS PLANS — AMD RYZEN 9 9950X (1:1 PINNED CORES · 5.7 GHZ)
  // =========================================================================
  {
    id: "ryzen-vds-1",
    category: "vds",
    processorTier: "ryzen-9950x",
    name: "Ryzen VDS-1",
    tagline: "2 pinned physical Ryzen 9 9950X cores with unshared DDR5 for competitive game nodes and algo execution.",
    bestFor: "Competitive game nodes, HFT/algo execution",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "2 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Up to 5.7 GHz · Zero Steal",
    ram: "8 GB DDR5 (Unshared)",
    storage: "100 GB Gen4 NVMe",
    transferTb: 3,
    transferLabel: "3 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "3 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 32,
    priceMonthlyInr: 2699,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "2 pinned physical Ryzen 9 9950X cores (up to 5.7 GHz, zero steal)",
      "8 GB unshared DDR5 + 100 GB Gen4 NVMe storage",
      "1 Dedicated IPv4 included + Priority 1 Gbps port + 3 TB transfer",
      "Always-on L3/L4 DDoS shield across Singapore & Sydney nodes",
    ],
  },
  {
    id: "ryzen-vds-2",
    category: "vds",
    processorTier: "ryzen-9950x",
    name: "Ryzen VDS-2",
    tagline: "4 pinned Ryzen 9 9950X cores and 16 GB unshared DDR5 tuned for heavy Rust, Minecraft, and FiveM communities.",
    bestFor: "Heavy Rust/Minecraft/FiveM communities",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "4 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Up to 5.7 GHz · Zero Steal",
    ram: "16 GB DDR5 (Unshared)",
    storage: "180 GB Gen4 NVMe",
    transferTb: 5,
    transferLabel: "5 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "5 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 59,
    priceMonthlyInr: 4999,
    featured: true,
    badge: "Best for Gaming",
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "4 pinned physical Ryzen 9 9950X cores eliminate tick lag",
      "16 GB unshared DDR5 + 180 GB Gen4 NVMe storage",
      "1 Dedicated IPv4 included · Priority 1 Gbps port · 5 TB transfer",
      "Same price in Singapore and Sydney, Australia (0% surcharge)",
    ],
  },
  {
    id: "ryzen-vds-3",
    category: "vds",
    processorTier: "ryzen-9950x",
    name: "Ryzen VDS-3",
    tagline: "8 pinned physical Ryzen 9 9950X cores with 32 GB DDR5 for high-player-count networks and real-time APIs.",
    bestFor: "High-player-count networks, real-time APIs",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "8 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Up to 5.7 GHz · Zero Steal",
    ram: "32 GB DDR5 (Unshared)",
    storage: "320 GB Gen4 NVMe",
    transferTb: 8,
    transferLabel: "8 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "8 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 110,
    priceMonthlyInr: 9299,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "8 dedicated 1:1 pinned Ryzen 9 9950X cores (zero steal)",
      "32 GB unshared DDR5 + 320 GB Gen4 NVMe array",
      "1 Dedicated IPv4 included + 8 TB monthly transfer (soft 10 Mbps cap)",
      "Full root SSH, custom ISO support & always-on L3/L4 DDoS shield",
    ],
  },
  {
    id: "ryzen-vds-4",
    category: "vds",
    processorTier: "ryzen-9950x",
    name: "Ryzen VDS-4",
    tagline: "Flagship 12-core pinned Ryzen 9 9950X node with 64 GB DDR5 for premier gaming hubs and ultra-low-latency apps.",
    bestFor: "Flagship gaming hubs, ultra-low-latency apps",
    cpuModel: "AMD Ryzen 9 9950X",
    coresThreads: "12 Dedicated Cores",
    cpuAllocation: "1:1 Pinned Physical Cores",
    clockGhz: "Up to 5.7 GHz · Zero Steal",
    ram: "64 GB DDR5 (Unshared)",
    storage: "500 GB Gen4 NVMe",
    transferTb: 12,
    transferLabel: "12 TB / mo",
    portSpeed: "Priority 1 Gbps port",
    ipTerms: "1 Dedicated IPv4 + /64 IPv6 Included",
    dedicatedIpv4Included: true,
    network: "12 TB · Priority 1 Gbps port",
    ddosProtection: "Always-On L3/L4 DDoS Shield",
    deployTime: "Up to 24 hrs (On Request)",
    priceMonthlyUsd: 199,
    priceMonthlyInr: 16799,
    regions: APAC_UNIFIED_REGIONS,
    visual3d: "/3d/game-server-node.svg",
    nodeLocation: "Singapore & Sydney",
    inStock: true,
    isVds: true,
    specsHighlights: [
      "12 dedicated 1:1 pinned Ryzen 9 9950X physical cores",
      "64 GB unshared DDR5 + 500 GB Gen4 NVMe storage",
      "1 Dedicated IPv4 included + 12 TB transfer on priority 1 Gbps port",
      "Free assisted migration + unified Singapore & Sydney pricing",
    ],
  },
];

export type BillingCycle = "monthly" | "quarterly" | "annual";

export const BILLING_DISCOUNT: Record<BillingCycle, number> = {
  monthly: 0,
  quarterly: 0.15,
  annual: 0.2,
};

export function formatInfraMoney(amount: number, currency: "INR" | "USD"): string {
  if (currency === "INR") {
    return `₹${Math.round(amount).toLocaleString("en-IN")}`;
  }
  const rounded = Math.round(amount * 100) / 100;
  const hasCents = Math.abs(rounded - Math.round(rounded)) > 0.001;
  return `$${rounded.toLocaleString("en-US", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

export function computePlanPrice(
  plan: InfraServerPlan,
  currency: "INR" | "USD",
  cycle: BillingCycle,
  addonMonthlyUsd = 0,
  addonMonthlyInr?: number,
): {
  unitMonthly: number;
  formattedMonthly: string;
  cycleMonths: number;
  totalAmount: number;
  formattedTotal: string;
  discountPct: number;
} {
  const discount = BILLING_DISCOUNT[cycle];
  const resolvedAddonInr =
    addonMonthlyInr !== undefined ? addonMonthlyInr : Math.round(addonMonthlyUsd * 85);
  const base =
    currency === "INR"
      ? plan.priceMonthlyInr + resolvedAddonInr
      : plan.priceMonthlyUsd + addonMonthlyUsd;
  const rawDiscounted = base * (1 - discount);
  const unitMonthly =
    currency === "INR"
      ? Math.round(rawDiscounted)
      : Math.round(rawDiscounted * 100) / 100;
  const cycleMonths = cycle === "annual" ? 12 : cycle === "quarterly" ? 3 : 1;
  const totalAmount =
    currency === "INR"
      ? Math.round(unitMonthly * cycleMonths)
      : Math.round(unitMonthly * cycleMonths * 100) / 100;

  return {
    unitMonthly,
    formattedMonthly: formatInfraMoney(unitMonthly, currency),
    cycleMonths,
    totalAmount,
    formattedTotal: formatInfraMoney(totalAmount, currency),
    discountPct: Math.round(discount * 100),
  };
}

/**
 * Extracts numeric Proxmox provisioning hardware specs (vCPU, RAM GB, NVMe Disk GB, Bandwidth TB)
 * from a catalog `InfraServerPlan`.
 */
export function parsePlanHardwareSpecs(plan: InfraServerPlan): {
  cpuCores: number;
  ramTotalGb: number;
  diskTotalGb: number;
  bandwidthQuotaTb: number;
} {
  const cpuMatch = plan.coresThreads.match(/(\d+)/);
  const ramMatch = plan.ram.match(/(\d+)\s*(TB|GB)/i);
  const diskMatch = plan.storage.match(/([\d.]+)\s*(TB|GB)/i);

  const cpuCores = Math.max(1, Number(cpuMatch?.[1] || 2));
  const ramVal = Number(ramMatch?.[1] || 4);
  const ramTotalGb = Math.max(
    1,
    ramMatch?.[2]?.toUpperCase() === "TB" ? Math.round(ramVal * 1024) : ramVal,
  );
  const diskVal = Number(diskMatch?.[1] || 40);
  const diskTotalGb = Math.max(
    20,
    diskMatch?.[2]?.toUpperCase() === "TB" ? Math.round(diskVal * 1000) : Math.round(diskVal),
  );

  return {
    cpuCores,
    ramTotalGb,
    diskTotalGb,
    bandwidthQuotaTb: Math.max(1, Number(plan.transferTb || 1)),
  };
}

/**
 * Resolves the processor tier for an infra plan.
 * Instant automated Proxmox deployment applies strictly to Intel Xeon Gold plans;
 * AMD Ryzen 9 9950X servers are provisioned on request within 24 hours after payment.
 */
export function resolveInfraProcessorTier(
  planId: string,
  planName?: string,
): InfraProcessorTier {
  const cleanId = planId.trim().toLowerCase();
  const matched = INFRA_PLANS.find((p) => p.id.toLowerCase() === cleanId);
  if (matched) return matched.processorTier;
  if (/ryzen|amd|9950x/i.test(`${planId} ${planName || ""}`)) {
    return "ryzen-9950x";
  }
  return "xeon-gold";
}

export function isRyzenManualDeliveryPlan(planId: string, planName?: string): boolean {
  return resolveInfraProcessorTier(planId, planName) === "ryzen-9950x";
}

export function isIntelInstantDeployPlan(planId: string, planName?: string): boolean {
  return resolveInfraProcessorTier(planId, planName) === "xeon-gold";
}
