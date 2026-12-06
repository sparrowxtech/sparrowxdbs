import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Flame,
  Globe,
  KeyRound,
  Minus,
  Monitor,
  Network,
  Pause,
  Play,
  Plus,
  Shield,
  ShieldCheck,
  Terminal,
  TerminalSquare,
  Zap,
} from 'lucide-react';
import './Landing.css';

const NAV_LINKS = [
  { href: '#home', label: 'Home' },
  { href: '#how', label: 'How It Works' },
  { href: '#features', label: 'Features' },
  { href: '#pricing', label: 'Pricing' },
  { href: 'https://game.sparrowx.net', label: 'Game Hosting', external: true },
  { href: 'https://sparrowx.net', label: 'SparrowX Cloud', external: true },
];

const POP_LOCATIONS = [
  { city: 'Singapore', country: 'Singapore', flag: 'SG', lat: 1.3521, lng: 103.8198 },
  { city: 'Mumbai', country: 'India', flag: 'IN', lat: 19.076, lng: 72.8777 },
  { city: 'Tokyo', country: 'Japan', flag: 'JP', lat: 35.6762, lng: 139.6503 },
  { city: 'Sydney', country: 'Australia', flag: 'AU', lat: -33.8688, lng: 151.2093 },
];

const IP_POOL = [
  '185.220.101.45', '103.46.245.8', '94.102.49.190', '45.155.205.233',
  '192.241.220.12', '23.94.144.50', '198.98.51.189', '51.79.69.244',
  '167.71.13.196', '142.93.105.18', '159.65.144.27', '31.220.3.114',
  '62.210.215.94', '176.31.1.140', '104.244.74.97', '89.248.165.74',
  '212.102.46.137', '194.4.49.43', '146.59.150.67', '37.120.244.10',
];

const ORBIT_IPS = IP_POOL.slice(0, 8);

const ATTACK_ARROWS = [
  { x: -180, y: -120, delay: 0 },
  { x: 180, y: -140, delay: 0.4 },
  { x: -200, y: 80, delay: 0.8 },
  { x: 200, y: 100, delay: 1.2 },
  { x: -140, y: -10, delay: 1.6 },
  { x: 220, y: 0, delay: 2.0 },
  { x: -240, y: -60, delay: 0.2 },
  { x: 240, y: 60, delay: 0.6 },
];

const PROBLEMS = [
  {
    title: 'SYN Flood',
    body: 'Attacker sends thousands of fake connection requests per second. Your server runs out of resources trying to respond. Everything crashes.',
  },
  {
    title: 'UDP Flood',
    body: "Massive amounts of random UDP packets overwhelm your network bandwidth. Legitimate users can't reach your server.",
  },
  {
    title: 'HTTP Flood',
    body: 'Layer 7 attacks that look like real users but are bots. They exhaust your web server until it goes down.',
  },
];

const HOW_STEPS = [
  {
    icon: Terminal,
    title: 'Connect Your Server in Minutes',
    body: "Activate protection on your server in under 2 minutes. No technical knowledge needed — we handle the heavy lifting so you don't have to.",
  },
  {
    icon: Network,
    title: 'We Stand In Front of Your Server',
    body: 'Every visitor reaches us first, not you. Your server is hidden behind our protection network spread across Asia, so attackers can never see your real address.',
  },
  {
    icon: ShieldCheck,
    title: 'Attacks Are Blocked Instantly',
    body: 'We scan every visitor in real time. Bad traffic is stopped at our edge and the attackers are blocked automatically — your server never even sees them.',
  },
  {
    icon: Activity,
    title: 'You Stay Online, Always',
    body: 'Real users reach your server smoothly with no noticeable delay. Your players, customers, and visitors get a fast, uninterrupted experience.',
  },
];

const FEATURES = [
  {
    icon: Zap,
    title: 'Real-Time DDoS Mitigation',
    body: 'Automatic detection and blocking of SYN floods, UDP floods, ICMP floods, and HTTP floods. Attacks are mitigated in under 1 second.',
  },
  {
    icon: Globe,
    title: 'Asia PoP Network',
    body: 'Guard servers through 4 Asia-Pacific PoPs: Singapore, Mumbai, Tokyo, and Sydney. Routing is chosen by the nearest available location.',
  },
  {
    icon: Flame,
    title: 'Smart Firewall',
    body: 'A fully managed firewall protects your server out of the box. Set custom rules, rate limits, and block lists from your dashboard — no command line needed.',
  },
  {
    icon: Monitor,
    title: 'Live Dashboard',
    body: 'See connections, CPU, memory, attack logs, and banned IPs in real time. Run commands remotely from one panel.',
  },
  {
    icon: TerminalSquare,
    title: 'One-Command Install',
    body: 'Works on Ubuntu 20.04, 22.04, and 24.04. Download your installer, run one command, protected in under 2 minutes.',
  },
  {
    icon: KeyRound,
    title: 'Unique API Access',
    body: 'Every user gets a unique API key and agent ID. Automate protection, ban IPs, and run commands via REST API.',
  },
];

const CURRENCY_CONFIG = {
  USD: { symbol: '$', rateFromUsd: 1 },
  EUR: { symbol: 'EUR ', rateFromUsd: 0.92 },
  INR: { symbol: 'INR ', rateFromUsd: 83 },
};

const PLANS = [
  {
    name: 'Basic',
    price: { mo: 19, yr: 15 },
    features: [
      '1 server protected',
      'Single-port protection starts at INR 300/month',
      'All-port protection available at USD 31/month',
      'Up to 1 Gbps mitigation',
      'nftables virtual firewall',
      'Live dashboard access',
      'Ubuntu 20/22/24 support',
      'Email support',
    ],
    cta: 'GET STARTED',
    featured: false,
  },
  {
    name: 'Pro',
    price: { mo: 29, yr: 23 },
    features: [
      '3 servers protected',
      'Up to 5 Gbps mitigation',
      'Everything in Basic',
      'Remote terminal access',
      'Priority support',
    ],
    cta: 'GET STARTED',
    featured: true,
  },
  {
    name: 'Enterprise',
    price: null,
    features: [
      'Unlimited servers',
      '10 Gbps+ mitigation',
      'Dedicated guard server',
      'Custom BGP routing',
      '24/7 NOC monitoring',
      'SLA guarantee',
      'Asia-Pacific routing across 4 PoPs',
    ],
    cta: 'GET STARTED',
    featured: false,
  },
];

const EDUCATION_TABS = [
  {
    label: 'What is DDoS?',
    body: "A Distributed Denial of Service attack is when hundreds or thousands of computers flood your server with fake requests at the same time. The goal: overwhelm your resources so real users can't connect. Think of it like a crowd of people blocking the entrance to a store so no real customers can get in.",
  },
  {
    label: 'Why Asia Servers?',
    body: 'Asian game servers, hosting providers, and apps face some of the highest DDoS attack rates globally. SparrowX NetSec protection nodes are placed across Asia specifically to intercept these attacks close to the source — before they ever reach your network.',
  },
  {
    label: 'How We Filter',
    body: 'When traffic arrives for your server, it first reaches our protection layer. We analyze every visitor in real time — checking source, behavior, rate, and patterns. Real users are forwarded to your server with no noticeable delay. Bad traffic is dropped and the source is blocked automatically.',
  },
  {
    label: 'Why You Stay Hidden',
    body: "Attackers never see your real server address. They only see our protection layer. This adds a powerful layer of obscurity — even if someone tries to attack you directly, they can't find you.",
  },
  {
    label: 'Always-On Protection',
    body: "Protection runs 24/7 in the background. There's nothing for you to monitor or trigger. The moment an attack starts, mitigation kicks in automatically — usually before you even notice.",
  },
];

const TESTIMONIALS = [
  {
    text: 'Our game server was getting hit with multi-Gbps attacks every week. SparrowX NetSec kept it online and the dashboard showed exactly what was blocked.',
    name: 'Arjun M.',
    role: 'Game Server Owner, India',
  },
  {
    text: 'Setup took literally 2 minutes. One command and we were protected. The dashboard is clean and shows everything I need.',
    name: 'Kevin T.',
    role: 'Hosting Provider, Singapore',
  },
  {
    text: 'The terminal feature is incredible. I can run commands on my server directly from the panel without SSH-ing in every time.',
    name: 'Ryo K.',
    role: 'VPS Operator, Japan',
  },
];

const FAQS = [
  { q: 'What Ubuntu versions are supported?', a: 'Ubuntu 20.04, 22.04, and 24.04 LTS.' },
  { q: 'How long does setup take?', a: 'Under 2 minutes with a single command. Our installer handles everything for you — no configuration required.' },
  { q: 'Does it slow down my server?', a: 'No noticeable delay. Our protection nodes are positioned across Asia to keep filtering imperceptible to your users.' },
  { q: 'What attacks does it protect against?', a: 'SYN flood, UDP flood, ICMP flood, HTTP flood, and Layer 7 bot traffic. Our engine learns and adapts to new patterns.' },
  { q: 'Can I manage multiple servers?', a: 'Yes — Pro plans cover up to 3 servers, Enterprise is unlimited. All managed from a single dashboard.' },
  { q: 'What happens if a protection node goes down?', a: 'Automatic failover to a backup node. We run redundant infrastructure in every region.' },
  { q: 'Do you support Windows servers?', a: 'Currently Ubuntu only. Windows support is on the roadmap.' },
  { q: 'Can I cancel anytime?', a: 'Yes. No contracts. Cancel anytime from your dashboard — service continues to the end of your billing period.' },
];

const ATTACK_TYPES = ['SYN flood', 'UDP flood', 'ICMP flood', 'HTTP flood', 'L7 bot'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function nowStr() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function getDefaultLocation() {
  const fallback = { label: 'Asia visitor', lat: 13.7563, lng: 100.5018 };
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz.includes('Kolkata') || tz.includes('Calcutta')) return { label: 'India timezone', lat: 20.5937, lng: 78.9629 };
    if (tz.includes('Singapore')) return { label: 'Singapore timezone', lat: 1.3521, lng: 103.8198 };
    if (tz.includes('Tokyo')) return { label: 'Japan timezone', lat: 35.6762, lng: 139.6503 };
    if (tz.includes('Sydney')) return { label: 'Sydney timezone', lat: -33.8688, lng: 151.2093 };
  } catch {
    return fallback;
  }
  return fallback;
}

function distanceKm(from, to) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateLatencyMs(distance) {
  return Math.max(2, Math.round(4 + distance / 85));
}

function formatCurrency(usdValue, currency) {
  const cfg = CURRENCY_CONFIG[currency] || CURRENCY_CONFIG.USD;
  return `${cfg.symbol}${(usdValue * cfg.rateFromUsd).toFixed(0)}`;
}

function StatCard({ value, suffix, label, decimals = 0 }) {
  const [val, setVal] = useState(value);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setVal(value);
      return undefined;
    }
    let raf = 0;
    const start = performance.now();
    const duration = 1600;
    const tick = (t) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(value * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <div className="gs-panel gs-stat-card">
      <div className="gs-stat-value gs-text-glow">
        {val.toFixed(decimals)}
        <span className="gs-stat-suffix">{suffix}</span>
      </div>
      <div className="gs-stat-label">{label}</div>
    </div>
  );
}

export default function Landing() {
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [secureLoading, setSecureLoading] = useState(false);
  const [secureProgress, setSecureProgress] = useState(0);

  // Hero visual live ban ticker
  const [simPaused, setSimPaused] = useState(false);
  const [recentBans, setRecentBans] = useState(() => IP_POOL.slice(0, 6));
  const [bannedCount, setBannedCount] = useState(48217);

  // PoP latency estimator
  const [userLoc, setUserLoc] = useState(() => getDefaultLocation());
  const [locStatus, setLocStatus] = useState('idle');

  // How It Works step
  const [activeStep, setActiveStep] = useState(0);
  const [stepDropped, setStepDropped] = useState(2841);

  // Live Demo simulation
  const [demoLogs, setDemoLogs] = useState([
    { time: nowStr(), text: 'Connections: 4,201 | Established: 318 | Banned: 47', tone: 'info' },
    { time: nowStr(), text: 'BANNED: 185.220.101.45 — SYN flood (3,140 pps)', tone: 'ban' },
    { time: nowStr(), text: 'Traffic normalized. 52 IPs blocked this session.', tone: 'ok' },
  ]);
  const [demoBanned, setDemoBanned] = useState(47);
  const [demoConns, setDemoConns] = useState(4201);
  const [demoPps, setDemoPps] = useState(2841);
  const [demoTraffic, setDemoTraffic] = useState(() =>
    Array.from({ length: 40 }, (_, i) => 20 + ((i * 17) % 24))
  );
  const demoTickRef = useRef(0);

  // Pricing, Education, FAQ
  const [yearly, setYearly] = useState(false);
  const [currency, setCurrency] = useState('USD');
  const [eduTab, setEduTab] = useState(0);
  const [openFaq, setOpenFaq] = useState(0);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Client Login overlay -> /login
  useEffect(() => {
    if (!secureLoading) return undefined;
    const totalMs = 700;
    const stepMs = 50;
    let elapsed = 0;

    const interval = setInterval(() => {
      elapsed += stepMs;
      setSecureProgress(Math.min(100, Math.round((elapsed / totalMs) * 100)));
    }, stepMs);

    const timeout = setTimeout(() => {
      clearInterval(interval);
      setSecureLoading(false);
      navigate('/login');
    }, totalMs);

    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [secureLoading, navigate]);

  // Simulated ticker & demo updates (pausable)
  useEffect(() => {
    if (simPaused) return undefined;

    const banTimer = setInterval(() => {
      setRecentBans((cur) => {
        const next = IP_POOL[Math.floor(Math.random() * IP_POOL.length)];
        return [next, ...cur].slice(0, 6);
      });
      setBannedCount((c) => c + Math.floor(Math.random() * 7) + 2);
      setStepDropped((n) => n + Math.floor(Math.random() * 40) + 5);
    }, 900);

    const demoTimer = setInterval(() => {
      demoTickRef.current += 1;
      const t = demoTickRef.current;
      const ip = IP_POOL[t % IP_POOL.length];
      const atk = ATTACK_TYPES[t % ATTACK_TYPES.length];
      const isAttack = t % 8 === 0;

      setDemoBanned((b) => {
        const nextB = b + (isAttack ? 12 : 1);
        setDemoConns((c) => {
          const nextC = Math.max(900, c + ((t % 5) - 2) * 18);
          setDemoLogs((prev) => {
            const next = [...prev];
            if (isAttack) {
              next.push({ time: nowStr(), text: 'ATTACK DETECTED — Auto-mitigation active', tone: 'warn' });
            } else if (t % 3 === 0) {
              next.push({
                time: nowStr(),
                text: `Connections: ${nextC.toLocaleString()} | Established: 318 | Banned: ${nextB}`,
                tone: 'info',
              });
            } else {
              next.push({
                time: nowStr(),
                text: `BANNED: ${ip} — ${atk} (${(1200 + ((t * 437) % 3400)).toLocaleString()} pps)`,
                tone: 'ban',
              });
            }
            if (t % 12 === 0) {
              next.push({ time: nowStr(), text: 'Traffic normalized. Malicious IPs dropped at edge.', tone: 'ok' });
            }
            return next.slice(-8);
          });
          return nextC;
        });
        return nextB;
      });

      setDemoPps((p) => Math.max(800, p + ((t % 7) - 3) * 140 + (isAttack ? 3400 : 0)));
      setDemoTraffic((arr) => [...arr.slice(1), isAttack ? 76 + (t % 18) : 22 + ((t * 13) % 24)]);
    }, 1200);

    return () => {
      clearInterval(banTimer);
      clearInterval(demoTimer);
    };
  }, [simPaused]);

  const goLoginDirect = () => {
    setMenuOpen(false);
    navigate('/login');
  };

  const openClientLogin = () => {
    setMenuOpen(false);
    setSecureProgress(0);
    setSecureLoading(true);
  };

  const requestGeolocation = () => {
    if (!navigator.geolocation) {
      setLocStatus('blocked');
      return;
    }
    setLocStatus('loading');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLoc({
          label: 'your location',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setLocStatus('ready');
      },
      () => setLocStatus('blocked'),
      { enableHighAccuracy: false, maximumAge: 600000, timeout: 6000 }
    );
  };

  const popRows = POP_LOCATIONS.map((pop) => ({
    ...pop,
    latency: estimateLatencyMs(distanceKm(userLoc, pop)),
  })).sort((a, b) => a.latency - b.latency);

  const maxTraffic = Math.max(...demoTraffic, 100);
  const basicAllPortUsd = 31;
  const basicOnePortUsd = 300 / 83;

  return (
    <div className="gs-landing">
      {/* Encrypted Tunnel Redirect Overlay */}
      {secureLoading && (
        <div className="gs-access-overlay" role="dialog" aria-modal="true" aria-label="Client Login Access">
          <div className="gs-abs-fill gs-cyber-grid" style={{ opacity: 0.5 }} />
          <div className="gs-abs-fill gs-scanlines" style={{ opacity: 0.5 }} />
          <div className="gs-panel gs-border-glow gs-access-card">
            <div className="gs-access-ring gs-animate-pulse">
              <Shield size={40} />
            </div>
            <h2 className="gs-display gs-text-glow" style={{ marginTop: 24, fontSize: '1.85rem', fontWeight: 900, color: 'var(--gs-primary)' }}>
              CLIENT LOGIN ACCESS
            </h2>
            <p style={{ marginTop: 12, fontSize: '0.9rem', color: 'rgba(242,243,245,0.72)' }}>
              Initializing encrypted tunnel and security checks...
            </p>
            <div className="gs-progress-track">
              <div className="gs-progress-fill" style={{ width: `${secureProgress}%` }} />
            </div>
            <div className="gs-mono" style={{ marginTop: 10, fontSize: '0.74rem', letterSpacing: '0.18em', color: 'var(--gs-primary)' }}>
              {secureProgress}% COMPLETE
            </div>
          </div>
        </div>
      )}

      {/* Navbar */}
      <nav className={`gs-nav ${scrolled ? 'scrolled' : ''}`}>
        <div className="gs-container gs-nav-inner">
          <a href="#home" className="gs-brand">
            <div className="gs-brand-icon">
              <img src="/logo.png?v=3d" alt="SparrowX NetSec icon" />
            </div>
            <div>
              <div className="gs-brand-name">SPARROWX</div>
              <div className="gs-brand-sub">The last line they&apos;ll never cross.</div>
            </div>
          </a>

          <div className="gs-nav-links">
            {NAV_LINKS.map((link) => (
              <a
                key={link.label}
                href={link.href}
                className="gs-nav-link"
                {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {link.label}
              </a>
            ))}
          </div>

          <div className="gs-nav-actions">
            <button type="button" className="gs-btn-outline" onClick={openClientLogin}>
              <Shield size={14} />
              <span>CLIENT LOGIN</span>
            </button>
            <button type="button" className="gs-btn-primary" onClick={goLoginDirect}>
              <span>GET STARTED</span>
              <ArrowRight size={14} />
            </button>
          </div>

          <button
            type="button"
            className="gs-menu-toggle"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
          >
            <span />
            <span />
            <span />
          </button>
        </div>

        {menuOpen && (
          <div className="gs-mobile-menu">
            {NAV_LINKS.map((link) => (
              <a
                key={link.label}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                className="gs-nav-link"
                {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {link.label}
              </a>
            ))}
            <button type="button" className="gs-btn-outline" onClick={openClientLogin}>
              <Shield size={14} />
              <span>CLIENT LOGIN</span>
            </button>
            <button type="button" className="gs-btn-primary" onClick={goLoginDirect}>
              <span>GET STARTED</span>
              <ArrowRight size={14} />
            </button>
          </div>
        )}
      </nav>

      <main>
        {/* HERO SECTION */}
        <section id="home" className="gs-hero">
          <div className="gs-abs-fill gs-cyber-grid gs-animate-grid" style={{ opacity: 0.6 }} />
          <div className="gs-abs-fill gs-scanlines" style={{ opacity: 0.5 }} />
          <div
            className="gs-abs-fill"
            style={{ background: 'radial-gradient(ellipse at center, transparent 0%, #000000 80%)' }}
          />

          {Array.from({ length: 16 }).map((_, i) => (
            <div
              key={i}
              className="gs-animate-particle"
              style={{
                position: 'absolute',
                width: 4,
                height: 4,
                borderRadius: '50%',
                background: 'rgba(194, 198, 206, 0.38)',
                left: `${(i * 53) % 100}%`,
                top: `${(i * 37) % 100}%`,
                animationDelay: `${i * 0.4}s`,
                animationDuration: `${5 + (i % 4)}s`,
                pointerEvents: 'none',
              }}
            />
          ))}

          <div className="gs-container gs-hero-grid">
            <div>
              <div className="gs-panel gs-status-badge">
                <span className="gs-dot gs-dot-success gs-animate-blink" />
                ASIA-PACIFIC | OPERATIONAL | 4 POPS ONLINE
              </div>

              <p className="gs-hero-tagline">SparrowX — The last line they&apos;ll never cross.</p>

              <h1 className="gs-hero-title">
                STOP DDOS ATTACKS <span className="gs-highlight gs-text-glow">BEFORE</span> THEY REACH YOUR SERVER
              </h1>

              <p className="gs-hero-copy">
                SparrowX NetSec sits between attackers and your server, filtering millions of malicious packets per second with kernel eBPF/XDP and WireGuard tunnels so your services stay online under real-world pressure.
              </p>

              <div className="gs-hero-cta">
                <button type="button" className="gs-btn-primary" onClick={goLoginDirect}>
                  <span>GET STARTED</span>
                  <ArrowRight size={16} />
                </button>
                <a href="#how" className="gs-btn-outline">
                  <span>SEE HOW IT WORKS</span>
                  <ChevronDown size={16} />
                </a>
              </div>

              <div className="gs-stats-grid">
                <StatCard value={10} suffix="Gbps+" label="Mitigation capacity" />
                <StatCard value={99.9} decimals={1} suffix="%" label="Uptime SLA" />
                <StatCard value={4} suffix="" label="APAC PoPs" />
                <StatCard value={4} suffix="" label="Live locations" />
              </div>

              {/* PoP Latency Panel */}
              <div className="gs-panel gs-pop-panel">
                <div className="gs-pop-header">
                  <div>
                    <div className="gs-mono" style={{ fontSize: '0.66rem', letterSpacing: '0.24em', color: 'var(--gs-primary)', textTransform: 'uppercase' }}>
                      PoP latency by location
                    </div>
                    <div style={{ marginTop: 4, fontSize: '0.78rem', color: 'rgba(242,243,245,0.62)' }}>
                      Nearest: {popRows[0].city} from {userLoc.label}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="gs-btn-outline"
                    onClick={requestGeolocation}
                    style={{ padding: '7px 12px', fontSize: '0.65rem' }}
                  >
                    {locStatus === 'loading' ? 'LOCATING...' : 'USE GEOLOCATION'}
                  </button>
                </div>

                <div className="gs-pop-grid">
                  {popRows.map((pop, idx) => (
                    <div key={pop.city} className={`gs-pop-card ${idx === 0 ? 'nearest' : ''}`}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="gs-mono" style={{ fontSize: '0.72rem', color: 'var(--gs-accent)' }}>{pop.flag}</span>
                        {idx === 0 && (
                          <span className="gs-mono" style={{ fontSize: '0.6rem', letterSpacing: '0.14em', color: 'var(--gs-primary)' }}>
                            NEAREST
                          </span>
                        )}
                      </div>
                      <div className="gs-display" style={{ marginTop: 6, fontWeight: 700, fontSize: '0.84rem' }}>{pop.city}</div>
                      <div className="gs-mono" style={{ fontSize: '0.62rem', letterSpacing: '0.12em', color: 'var(--gs-muted)', textTransform: 'uppercase' }}>
                        {pop.country}
                      </div>
                      <div className="gs-mono gs-text-glow" style={{ marginTop: 10, fontSize: '1.35rem', color: 'var(--gs-primary)' }}>
                        {pop.latency}
                        <span style={{ fontSize: '0.72rem', color: 'rgba(242,243,245,0.6)', marginLeft: 3 }}>ms</span>
                      </div>
                      <div style={{ fontSize: '0.62rem', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--gs-muted)' }}>
                        est. latency
                      </div>
                    </div>
                  ))}
                </div>
                {locStatus === 'blocked' && (
                  <div className="gs-mono" style={{ marginTop: 10, fontSize: '0.65rem', letterSpacing: '0.16em', color: 'var(--gs-warning)' }}>
                    USING TIMEZONE ESTIMATE
                  </div>
                )}
              </div>
            </div>

            {/* Guard Visual */}
            <div className="gs-guard-stage">
              <div className="gs-ring-wrap">
                <div className="gs-ring gs-ring-1 gs-animate-pulse" />
                <div className="gs-ring gs-ring-2" />
                <div className="gs-ring gs-ring-3" />
              </div>

              {!simPaused && ATTACK_ARROWS.map((a, i) => (
                <div
                  key={i}
                  className="gs-attack-arrow gs-animate-attack"
                  style={{
                    '--from-x': `${a.x}px`,
                    '--from-y': `${a.y}px`,
                    '--delay': `${a.delay}s`,
                  }}
                />
              ))}

              {ORBIT_IPS.map((ip, i) => {
                const angle = (i / ORBIT_IPS.length) * Math.PI * 2;
                const radius = 178;
                const x = Math.round(Math.cos(angle) * radius);
                const y = Math.round(Math.sin(angle) * radius);
                return (
                  <div
                    key={ip}
                    className="gs-panel gs-orbit-ip"
                    style={{ transform: `translate(${x}px, ${y}px)` }}
                  >
                    <span style={{ textDecoration: 'line-through', opacity: 0.85 }}>{ip}</span>
                  </div>
                );
              })}

              <div className="gs-panel gs-border-glow gs-shield-core">
                <Shield size={76} strokeWidth={1.8} />
              </div>

              <div className="gs-guard-label">SPARROWX NETSEC GUARD</div>

              <div className="gs-panel gs-server-box">
                <span className="gs-dot gs-dot-success gs-animate-blink" />
                <span>YOUR SERVER</span>
              </div>

              <div className="gs-panel gs-bans-ticker">
                <div className="gs-bans-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="gs-dot gs-dot-danger gs-animate-blink" style={{ width: 6, height: 6, borderRadius: 0 }} />
                    LIVE BANS
                  </span>
                  <span style={{ opacity: 0.78 }}>{bannedCount.toLocaleString()}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {recentBans.map((ip, i) => (
                    <div
                      key={`${ip}-${i}`}
                      style={{
                        color: 'rgba(242,243,245,0.72)',
                        textDecoration: 'line-through',
                        opacity: 1 - i * 0.14,
                      }}
                    >
                      {ip}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* THE PROBLEM */}
        <section className="gs-section">
          <div className="gs-abs-fill gs-cyber-grid-fine" style={{ opacity: 0.3 }} />
          <div className="gs-container" style={{ position: 'relative', zIndex: 2 }}>
            <div className="gs-section-head">
              <div className="gs-eyebrow gs-eyebrow-danger">// THE PROBLEM</div>
              <h2 className="gs-section-title">
                One attack can take your server{' '}
                <span className="gs-text-glow-danger" style={{ color: 'var(--gs-danger)' }}>offline</span> in seconds.
              </h2>
            </div>

            <div className="gs-grid-3">
              {PROBLEMS.map((p) => (
                <div
                  key={p.title}
                  className="gs-panel gs-card-hover"
                  style={{ padding: 24, borderTop: '2px solid var(--gs-danger)' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                    <AlertTriangle size={22} color="var(--gs-danger)" className="gs-animate-blink" />
                    <span className="gs-mono" style={{ fontSize: '0.66rem', letterSpacing: '0.16em', color: 'var(--gs-danger)' }}>
                      CRITICAL
                    </span>
                  </div>
                  <h3 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 10 }}>{p.title}</h3>
                  <p style={{ fontSize: '0.9rem', color: 'rgba(242,243,245,0.72)', lineHeight: 1.6 }}>{p.body}</p>
                  <div style={{ marginTop: 20, height: 4, background: 'var(--gs-border)', overflow: 'hidden' }}>
                    <div
                      className="gs-animate-blink"
                      style={{ width: '100%', height: '100%', background: 'var(--gs-danger)', boxShadow: '0 0 12px var(--gs-danger)' }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section id="how" className="gs-section">
          <div className="gs-container">
            <div className="gs-section-head">
              <div className="gs-eyebrow">// THE SOLUTION</div>
              <h2 className="gs-section-title">How We Protect You</h2>
            </div>

            <div className="gs-grid-2" style={{ alignItems: 'stretch' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {HOW_STEPS.map((s, idx) => {
                  const Icon = s.icon;
                  const isActive = activeStep === idx;
                  return (
                    <button
                      key={s.title}
                      type="button"
                      onClick={() => setActiveStep(idx)}
                      className={`gs-step-btn ${isActive ? 'active' : ''}`}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
                        <div className="gs-step-icon">
                          <Icon size={20} />
                        </div>
                        <div style={{ flex: 1 }}>
                          <div className="gs-mono" style={{ fontSize: '0.66rem', color: 'var(--gs-primary)', marginBottom: 4 }}>
                            STEP 0{idx + 1}
                          </div>
                          <div className="gs-display" style={{ fontWeight: 700, fontSize: '1.05rem' }}>{s.title}</div>
                          {isActive && (
                            <p style={{ marginTop: 8, fontSize: '0.88rem', color: 'rgba(242,243,245,0.72)', lineHeight: 1.6 }}>
                              {s.body}
                            </p>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="gs-panel" style={{ padding: 28, display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: 360 }}>
                {activeStep === 0 && (
                  <div className="gs-mono" style={{ fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                      <span className="gs-dot gs-dot-danger" />
                      <span className="gs-dot" style={{ background: 'var(--gs-warning)' }} />
                      <span className="gs-dot gs-dot-success" />
                    </div>
                    <div style={{ color: 'var(--gs-success)' }}>[OK] Server connected</div>
                    <div style={{ color: 'var(--gs-success)' }}>[OK] XDP protection layer activated</div>
                    <div style={{ color: 'var(--gs-success)' }}>[OK] Linked to nearest shield in Asia</div>
                    <div style={{ color: 'var(--gs-success)' }}>[OK] Live telemetry monitoring online</div>
                    <div className="gs-animate-blink" style={{ color: 'var(--gs-primary)' }}>
                      _ Your server is now protected.
                    </div>
                  </div>
                )}

                {activeStep === 1 && (
                  <div className="gs-mono" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, fontSize: '0.8rem' }}>
                    <div className="gs-panel" style={{ padding: '10px 18px' }}>VISITORS &amp; ATTACKERS</div>
                    <div style={{ color: 'var(--gs-primary)' }}>↓</div>
                    <div className="gs-border-glow" style={{ padding: '10px 18px', border: '1px solid var(--gs-primary)', color: 'var(--gs-primary)' }}>
                      SPARROWX NETSEC SHIELD · ASIA
                    </div>
                    <div style={{ color: 'var(--gs-success)' }}>↓ only clean traffic</div>
                    <div className="gs-panel" style={{ padding: '10px 18px', color: 'var(--gs-success)' }}>YOUR SERVER</div>
                  </div>
                )}

                {activeStep === 2 && (
                  <div className="gs-mono" style={{ fontSize: '0.8rem' }}>
                    <div style={{ color: 'var(--gs-muted)', marginBottom: 8 }}>PACKETS DROPPED · SIMULATED</div>
                    <div className="gs-display gs-text-glow-danger" style={{ fontSize: '2.4rem', fontWeight: 900, color: 'var(--gs-danger)' }}>
                      {stepDropped.toLocaleString()}
                    </div>
                    <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 6, color: 'rgba(255,36,54,0.86)' }}>
                      <div>DROP 185.220.101.45 SYN</div>
                      <div>DROP 103.46.245.8 UDP</div>
                      <div>BAN  94.102.49.190 L7</div>
                      <div>DROP 45.155.205.233 ICMP</div>
                    </div>
                  </div>
                )}

                {activeStep === 3 && (
                  <div className="gs-mono" style={{ fontSize: '0.8rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 14 }}>
                      <span style={{ color: 'var(--gs-muted)' }}>UPTIME</span>
                      <span style={{ color: 'var(--gs-success)', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span className="gs-dot gs-dot-success gs-animate-blink" />
                        OPERATIONAL
                      </span>
                    </div>
                    <div className="gs-display gs-text-glow" style={{ fontSize: '2.2rem', fontWeight: 900, color: 'var(--gs-success)' }}>
                      99.987%
                    </div>
                    <div style={{ marginTop: 18, display: 'flex', gap: 2, height: 28 }}>
                      {Array.from({ length: 48 }).map((_, i) => (
                        <div
                          key={i}
                          style={{
                            flex: 1,
                            background: i === 23 ? 'var(--gs-warning)' : 'var(--gs-success)',
                            opacity: 0.75,
                          }}
                        />
                      ))}
                    </div>
                    <div style={{ marginTop: 12, color: 'var(--gs-muted)' }}>Last 60 days · 1 minor event mitigated</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* FEATURES */}
        <section id="features" className="gs-section">
          <div className="gs-abs-fill gs-cyber-grid-fine" style={{ opacity: 0.22 }} />
          <div className="gs-container" style={{ position: 'relative', zIndex: 2 }}>
            <div className="gs-section-head">
              <div className="gs-eyebrow">// FEATURES</div>
              <h2 className="gs-section-title">
                Everything You Need to <span className="gs-text-glow" style={{ color: 'var(--gs-primary)' }}>Stay Protected</span>
              </h2>
            </div>

            <div className="gs-grid-3">
              {FEATURES.map((f) => {
                const Icon = f.icon;
                return (
                  <div
                    key={f.title}
                    className="gs-panel gs-card-hover"
                    style={{ padding: 26, borderTop: '2px solid var(--gs-primary)' }}
                  >
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        marginBottom: 16,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: '1px solid rgba(194,198,206,0.4)',
                        color: 'var(--gs-primary)',
                      }}
                    >
                      <Icon size={20} />
                    </div>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: 10 }}>{f.title}</h3>
                    <p style={{ fontSize: '0.88rem', color: 'rgba(242,243,245,0.72)', lineHeight: 1.6 }}>{f.body}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* LIVE DEMO */}
        <section className="gs-section">
          <div className="gs-container">
            <div className="gs-section-head">
              <div className="gs-eyebrow">// LIVE DEMO</div>
              <h2 className="gs-section-title">Watch SparrowX NetSec in Action</h2>
              <p className="gs-mono" style={{ marginTop: 12, fontSize: '0.78rem', color: 'rgba(242,243,245,0.6)' }}>
                SIMULATED DATA · Preview of your real-time scrubbing dashboard
              </p>
              <div style={{ marginTop: 14 }}>
                <button
                  type="button"
                  className="gs-btn-ghost"
                  onClick={() => setSimPaused((p) => !p)}
                  style={{ padding: '7px 14px', fontSize: '0.68rem' }}
                >
                  {simPaused ? <Play size={13} /> : <Pause size={13} />}
                  <span>{simPaused ? 'Resume Simulation' : 'Pause Simulation'}</span>
                </button>
              </div>
            </div>

            <div className="gs-panel gs-border-glow" style={{ padding: 24 }}>
              <div className="gs-stats-grid" style={{ marginTop: 0, marginBottom: 18 }}>
                <div className="gs-panel" style={{ padding: 14 }}>
                  <div className="gs-mono" style={{ fontSize: '0.65rem', color: 'var(--gs-muted)' }}>CONNECTIONS</div>
                  <div className="gs-mono" style={{ fontSize: '1.2rem', color: 'var(--gs-primary)', marginTop: 4 }}>{demoConns.toLocaleString()}</div>
                </div>
                <div className="gs-panel" style={{ padding: 14 }}>
                  <div className="gs-mono" style={{ fontSize: '0.65rem', color: 'var(--gs-muted)' }}>BANNED IPS</div>
                  <div className="gs-mono" style={{ fontSize: '1.2rem', color: 'var(--gs-danger)', marginTop: 4 }}>{demoBanned.toLocaleString()}</div>
                </div>
                <div className="gs-panel" style={{ padding: 14 }}>
                  <div className="gs-mono" style={{ fontSize: '0.65rem', color: 'var(--gs-muted)' }}>PACKETS/SEC</div>
                  <div className="gs-mono" style={{ fontSize: '1.2rem', color: 'var(--gs-warning)', marginTop: 4 }}>{demoPps.toLocaleString()}</div>
                </div>
                <div className="gs-panel" style={{ padding: 14 }}>
                  <div className="gs-mono" style={{ fontSize: '0.65rem', color: 'var(--gs-muted)' }}>STATUS</div>
                  <div className="gs-mono" style={{ fontSize: '1.1rem', color: 'var(--gs-success)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="gs-dot gs-dot-success gs-animate-blink" />
                    PROTECTED
                  </div>
                </div>
              </div>

              <div className="gs-grid-2">
                <div className="gs-panel" style={{ padding: 18 }}>
                  <div className="gs-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', marginBottom: 12 }}>
                    <span style={{ color: 'var(--gs-muted)' }}>INBOUND TRAFFIC · Mbps</span>
                    <span style={{ color: 'var(--gs-primary)' }}>{simPaused ? 'PAUSED' : 'LIVE'}</span>
                  </div>
                  <div className="gs-demo-bars">
                    {demoTraffic.map((v, i) => (
                      <div
                        key={i}
                        className="gs-demo-bar"
                        style={{
                          height: `${(v / maxTraffic) * 100}%`,
                          background: v > 60 ? 'var(--gs-danger)' : 'var(--gs-primary)',
                          boxShadow: v > 60 ? '0 0 8px var(--gs-danger)' : '0 0 4px var(--gs-primary)',
                          opacity: 0.85,
                        }}
                      />
                    ))}
                  </div>
                  <div className="gs-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', color: 'var(--gs-muted)', marginTop: 8 }}>
                    <span>-40s</span>
                    <span>now</span>
                  </div>
                </div>

                <div className="gs-panel gs-mono" style={{ padding: 18, fontSize: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span className="gs-dot gs-dot-danger" />
                      <span className="gs-dot" style={{ background: 'var(--gs-warning)' }} />
                      <span className="gs-dot gs-dot-success" />
                    </div>
                    <span style={{ fontSize: '0.66rem', color: 'var(--gs-muted)' }}>/var/log/sbs-agent.log</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minHeight: 160 }}>
                    {demoLogs.map((l, i) => (
                      <div key={i} style={{ display: 'flex', gap: 8 }}>
                        <span style={{ color: 'var(--gs-muted)', flexShrink: 0 }}>[{l.time}]</span>
                        <span
                          style={{
                            color:
                              l.tone === 'ban'
                                ? 'var(--gs-danger)'
                                : l.tone === 'warn'
                                  ? 'var(--gs-warning)'
                                  : l.tone === 'ok'
                                    ? 'var(--gs-success)'
                                    : 'rgba(242,243,245,0.72)',
                          }}
                        >
                          {l.text}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 24, textAlign: 'center' }}>
                <button type="button" className="gs-btn-primary" onClick={goLoginDirect}>
                  <span>GET STARTED WITH YOUR DASHBOARD</span>
                  <ArrowRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* PRICING */}
        <section id="pricing" className="gs-section">
          <div className="gs-container">
            <div className="gs-section-head">
              <div className="gs-eyebrow">// PRICING</div>
              <h2 className="gs-section-title">Simple, Transparent Pricing</h2>

              <div style={{ marginTop: 28, display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
                <div className="gs-panel gs-toggle-group">
                  <button type="button" className={`gs-toggle-btn ${!yearly ? 'active' : ''}`} onClick={() => setYearly(false)}>
                    MONTHLY
                  </button>
                  <button type="button" className={`gs-toggle-btn ${yearly ? 'active' : ''}`} onClick={() => setYearly(true)}>
                    <span>YEARLY</span>
                    <span style={{ fontSize: '0.62rem', padding: '2px 6px', background: 'rgba(207,211,218,0.2)', color: 'var(--gs-success)' }}>
                      -20%
                    </span>
                  </button>
                </div>

                <div className="gs-panel gs-toggle-group">
                  {Object.keys(CURRENCY_CONFIG).map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={`gs-toggle-btn ${currency === code ? 'active' : ''}`}
                      onClick={() => setCurrency(code)}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="gs-grid-3">
              {PLANS.map((plan) => (
                <div
                  key={plan.name}
                  className={`gs-panel gs-card-hover ${plan.featured ? 'gs-border-glow' : ''}`}
                  style={{
                    padding: 30,
                    position: 'relative',
                    borderColor: plan.featured ? 'var(--gs-primary)' : 'var(--gs-border)',
                  }}
                >
                  {plan.featured && (
                    <div
                      className="gs-display"
                      style={{
                        position: 'absolute',
                        top: -12,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        padding: '4px 12px',
                        background: 'var(--gs-primary)',
                        color: 'var(--gs-primary-fg)',
                        fontSize: '0.64rem',
                        fontWeight: 700,
                        letterSpacing: '0.14em',
                      }}
                    >
                      MOST POPULAR
                    </div>
                  )}

                  <h3 style={{ fontSize: '1.4rem', fontWeight: 700 }}>{plan.name}</h3>

                  <div style={{ margin: '18px 0 22px', minHeight: 58 }}>
                    {plan.price ? (
                      <>
                        <span className="gs-display gs-text-glow" style={{ fontSize: '2.7rem', fontWeight: 900, color: 'var(--gs-primary)' }}>
                          {formatCurrency(yearly ? plan.price.yr : plan.price.mo, currency)}
                        </span>
                        <span style={{ color: 'rgba(242,243,245,0.6)', marginLeft: 4 }}>/mo</span>
                      </>
                    ) : (
                      <span className="gs-display gs-text-glow" style={{ fontSize: '2rem', fontWeight: 900, color: 'var(--gs-primary)' }}>
                        Custom
                      </span>
                    )}
                  </div>

                  {plan.name === 'Basic' && (
                    <div className="gs-mono" style={{ marginBottom: 20, padding: 12, borderRadius: 6, border: '1px solid var(--gs-border)', background: 'rgba(0,0,0,0.45)', fontSize: '0.74rem', color: 'rgba(242,243,245,0.72)' }}>
                      <div>1 server all ports: {formatCurrency(basicAllPortUsd, currency)} /mo</div>
                      <div>1 port only: {formatCurrency(basicOnePortUsd, currency)} /mo</div>
                    </div>
                  )}

                  <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 28 }}>
                    {plan.features.map((feat) => (
                      <li key={feat} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: '0.88rem', color: 'rgba(242,243,245,0.82)' }}>
                        <Check size={16} color="var(--gs-primary)" style={{ marginTop: 2, flexShrink: 0 }} />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>

                  <button
                    type="button"
                    onClick={goLoginDirect}
                    className={plan.featured ? 'gs-btn-primary' : 'gs-btn-outline'}
                    style={{ width: '100%' }}
                  >
                    {plan.cta}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* EDUCATION */}
        <section id="education" className="gs-section">
          <div className="gs-container" style={{ maxWidth: 960 }}>
            <div className="gs-section-head">
              <div className="gs-eyebrow">// EDUCATION</div>
              <h2 className="gs-section-title">
                Understanding DDoS So You Can <span className="gs-text-glow" style={{ color: 'var(--gs-primary)' }}>Fight Back</span>
              </h2>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginBottom: 22 }}>
              {EDUCATION_TABS.map((t, i) => (
                <button
                  key={t.label}
                  type="button"
                  onClick={() => setEduTab(i)}
                  className={`gs-tab-btn ${eduTab === i ? 'active' : ''}`}
                >
                  {t.label.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="gs-panel" style={{ padding: 32, minHeight: 150 }}>
              <p style={{ fontSize: '1.05rem', lineHeight: 1.7, color: 'rgba(242,243,245,0.82)' }}>
                {EDUCATION_TABS[eduTab].body}
              </p>
            </div>
          </div>
        </section>

        {/* TESTIMONIALS */}
        <section className="gs-section">
          <div className="gs-container">
            <div className="gs-section-head">
              <div className="gs-eyebrow">// TRUSTED</div>
              <h2 className="gs-section-title">Trusted by Server Owners Across Asia</h2>
            </div>

            <div className="gs-grid-3">
              {TESTIMONIALS.map((q) => (
                <div key={q.name} className="gs-panel gs-card-hover" style={{ padding: 26, borderLeft: '2px solid var(--gs-primary)' }}>
                  <div className="gs-display" style={{ fontSize: '2rem', color: 'var(--gs-primary)', lineHeight: 1, marginBottom: 8 }}>&ldquo;</div>
                  <p style={{ fontSize: '0.9rem', lineHeight: 1.65, color: 'rgba(242,243,245,0.82)' }}>{q.text}</p>
                  <div style={{ marginTop: 22, paddingTop: 14, borderTop: '1px solid var(--gs-border)' }}>
                    <div className="gs-display" style={{ fontWeight: 700, color: 'var(--gs-primary)' }}>{q.name}</div>
                    <div className="gs-mono" style={{ fontSize: '0.68rem', letterSpacing: '0.14em', color: 'var(--gs-muted)', marginTop: 4 }}>{q.role}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="gs-section">
          <div className="gs-container" style={{ maxWidth: 800 }}>
            <div className="gs-section-head">
              <div className="gs-eyebrow">// FAQ</div>
              <h2 className="gs-section-title">Frequently Asked Questions</h2>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {FAQS.map((f, i) => {
                const isOpen = openFaq === i;
                return (
                  <div
                    key={f.q}
                    className="gs-panel"
                    style={{ borderColor: isOpen ? 'rgba(194,198,206,0.6)' : 'var(--gs-border)' }}
                  >
                    <button
                      type="button"
                      className="gs-faq-btn"
                      onClick={() => setOpenFaq(isOpen ? null : i)}
                      aria-expanded={isOpen}
                    >
                      <span className="gs-display" style={{ fontWeight: 700, fontSize: '0.96rem' }}>{f.q}</span>
                      {isOpen ? <Minus size={16} color="var(--gs-primary)" /> : <Plus size={16} color="var(--gs-primary)" />}
                    </button>
                    {isOpen && (
                      <div style={{ padding: '0 20px 20px', fontSize: '0.9rem', color: 'rgba(242,243,245,0.72)', lineHeight: 1.6 }}>
                        {f.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* FINAL CTA */}
        <section id="cta" className="gs-section" style={{ padding: '120px 0' }}>
          <div className="gs-abs-fill gs-cyber-grid gs-animate-grid" style={{ opacity: 0.4 }} />
          <div
            className="gs-abs-fill"
            style={{ background: 'radial-gradient(ellipse at center, rgba(194,198,206,0.16) 0%, transparent 70%)' }}
          />
          <div className="gs-abs-fill gs-scanlines" style={{ opacity: 0.4 }} />

          <div className="gs-container" style={{ position: 'relative', zIndex: 2, maxWidth: 900, textAlign: 'center' }}>
            <h2 className="gs-section-title" style={{ fontSize: 'clamp(2rem, 4.5vw, 3.6rem)' }}>
              Your Server Deserves <span className="gs-text-glow" style={{ color: 'var(--gs-primary)' }}>Better Protection.</span>
            </h2>
            <p style={{ marginTop: 22, fontSize: '1.08rem', color: 'rgba(242,243,245,0.72)', maxWidth: 640, marginInline: 'auto' }}>
              Join server owners across Asia who trust SparrowX NetSec to keep their Linux and game infrastructure online.
            </p>
            <div style={{ marginTop: 36, display: 'flex', flexWrap: 'wrap', gap: 14, justifyContent: 'center' }}>
              <button type="button" className="gs-btn-primary gs-animate-pulse" onClick={goLoginDirect} style={{ padding: '15px 30px' }}>
                <span>GET STARTED</span>
                <ArrowRight size={16} />
              </button>
              <a href="https://game.sparrowx.net" target="_blank" rel="noopener noreferrer" className="gs-btn-outline" style={{ padding: '15px 28px' }}>
                GAME SERVER HOSTING
              </a>
              <button type="button" className="gs-btn-ghost" onClick={() => navigate('/docs')} style={{ padding: '15px 28px' }}>
                DOCUMENTATION
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="gs-footer">
        <div className="gs-container">
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 32 }}>
            <div>
              <div className="gs-brand" style={{ marginBottom: 12 }}>
                <div className="gs-brand-icon" style={{ width: 40, height: 40 }}>
                  <img src="/logo.png?v=3d" alt="SparrowX NetSec icon" />
                </div>
                <span className="gs-brand-name" style={{ fontSize: '1.2rem' }}>SPARROWX</span>
              </div>
              <p style={{ fontSize: '0.9rem', color: 'var(--gs-accent)' }}>SparrowX — The last line they&apos;ll never cross.</p>
              <p className="gs-mono" style={{ fontSize: '0.68rem', letterSpacing: '0.16em', color: 'var(--gs-muted)', marginTop: 10 }}>
                ASIA-BASED L3/L4/L7 DDOS PROTECTION · NETSEC.SPARROWX.NET
              </p>
            </div>

            <nav aria-label="SparrowX Ecosystem" className="gs-mono" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 28px', fontSize: '0.78rem', color: 'rgba(242,243,245,0.75)' }}>
              <button type="button" onClick={goLoginDirect} style={{ background: 'transparent', border: 'none', color: 'inherit', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit' }}>
                NetSec DDoS Panel (netsec.sparrowx.net)
              </button>
              <a href="https://game.sparrowx.net" target="_blank" rel="noopener noreferrer">Game Hosting (game.sparrowx.net)</a>
              <a href="https://sec.sparrowx.net" target="_blank" rel="noopener noreferrer">Web &amp; API Shield (sec.sparrowx.net)</a>
              <a href="https://sparrowx.net" target="_blank" rel="noopener noreferrer">SparrowX Cloud (sparrowx.net)</a>
            </nav>
          </div>

          <div
            className="gs-mono"
            style={{
              marginTop: 42,
              paddingTop: 22,
              borderTop: '1px solid var(--gs-border)',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 12,
              fontSize: '0.72rem',
              color: 'var(--gs-muted)',
            }}
          >
            <span>© {new Date().getFullYear()} SPARROWX NETSEC · ALL RIGHTS RESERVED</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="gs-dot gs-dot-success gs-animate-blink" style={{ width: 6, height: 6 }} />
              BUILT FOR ASIA · NETSEC.SPARROWX.NET
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
