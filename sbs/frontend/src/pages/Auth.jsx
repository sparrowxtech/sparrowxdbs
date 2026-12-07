import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  LogIn,
  UserPlus,
  Shield,
  Terminal,
  Activity,
  Lock,
  Server,
  Zap,
  Globe,
  Eye,
  EyeOff,
  CheckCircle2,
  BookOpen,
} from 'lucide-react';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Auth({ setToken, initialTab = 'login' }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [tab, setTab] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'register' || window.location.pathname === '/register' || initialTab === 'register') {
      return 'register';
    }
    return 'login';
  });
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [touched, setTouched] = useState({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ssoLoading, setSsoLoading] = useState(false);

  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const [providers, setProviders] = useState({
    pgEnabled: true,
    masterSsoEnabled: true,
    autoApprove: true,
    masterUrl: 'https://sparrowx.net',
  });

  const loginIdRef = useRef(null);
  const regUserRef = useRef(null);
  const regEmailRef = useRef(null);
  const passwordRef = useRef(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (location.pathname === '/register' || params.get('tab') === 'register') {
      setTab('register');
    } else if (location.pathname === '/login' && params.get('tab') !== 'register') {
      setTab(initialTab === 'register' ? 'register' : 'login');
    }
  }, [location.pathname, location.search, initialTab]);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 50);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const handleMasterSsoLogin = useCallback(
    async (explicitToken = '') => {
      setSsoLoading(true);
      setError('');
      setMsg('');
      try {
        try {
          sessionStorage.removeItem('sparrowx_netsec_logged_out');
        } catch {
          // ignore storage restrictions
        }
        let res = await fetch('/api/auth/master-sso', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(explicitToken ? { ssoToken: explicitToken } : {}),
        }).catch(() => null);
        if (!res || res.status >= 500) {
          const qs = explicitToken ? `?token=${encodeURIComponent(explicitToken)}` : '';
          res = await fetch(`/api/auth/master-sso${qs}`, {
            method: 'GET',
            credentials: 'include',
          });
        }
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.token) {
          setToken(data.token);
          return true;
        }
        setError(data?.error || `Could not authorize SparrowX Master session (HTTP ${res.status}).`);
        return false;
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? `NetSec SSO bridge error: ${err.message}`
            : 'Unable to reach NetSec SSO bridge. Please try manual sign-in.'
        );
        return false;
      } finally {
        setSsoLoading(false);
      }
    },
    [setToken]
  );

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const ssoMode = params.get('sso');
    const urlToken = params.get('ssoToken') || '';
    const authErr = params.get('auth_error') || '';
    if (authErr) {
      setError(authErr);
    }

    fetch('/api/auth/providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setProviders((prev) => ({ ...prev, ...data }));
      })
      .catch(() => {});

    let optedOut = false;
    try {
      optedOut = sessionStorage.getItem('sparrowx_netsec_logged_out') === '1';
    } catch {
      optedOut = false;
    }
    if ((ssoMode === 'master' || params.get('google_auth') === '1' || urlToken) && !optedOut) {
      void handleMasterSsoLogin(urlToken);
    }

    return () => {
      active = false;
    };
  }, [handleMasterSsoLogin]);

  const validateFields = () => {
    const errors = {};
    if (tab === 'login') {
      if (!loginIdentifier.trim()) {
        errors.loginIdentifier = 'Enter your registered email address or username.';
      }
      if (!password) {
        errors.password = 'Enter your account password.';
      }
    } else {
      const cleanUser = regUsername.trim();
      const cleanEmail = regEmail.trim();
      if (cleanUser.length < 3) {
        errors.regUsername = 'Choose an operator username (at least 3 characters).';
      }
      if (!EMAIL_RE.test(cleanEmail)) {
        errors.regEmail = 'Enter a valid email address (for example, name@domain.com).';
      }
      if (password.length < 8) {
        errors.password = 'Use at least 8 characters for your portal password.';
      }
    }
    return errors;
  };

  const allErrors = validateFields();
  const visibleError = (field) => (submitAttempted || touched[field] ? allErrors[field] : '');

  const switchTab = (nextTab) => {
    if (nextTab === 'register' && loginIdentifier.includes('@') && !regEmail) {
      setRegEmail(loginIdentifier.trim());
    }
    setTab(nextTab);
    setError('');
    setMsg('');
    setTouched({});
    setSubmitAttempted(false);
  };

  const focusFirstError = (errors) => {
    if (errors.loginIdentifier && loginIdRef.current) {
      loginIdRef.current.focus();
    } else if (errors.regUsername && regUserRef.current) {
      regUserRef.current.focus();
    } else if (errors.regEmail && regEmailRef.current) {
      regEmailRef.current.focus();
    } else if (errors.password && passwordRef.current) {
      passwordRef.current.focus();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setError('');
    setMsg('');

    const currentErrors = validateFields();
    if (Object.keys(currentErrors).length > 0) {
      focusFirstError(currentErrors);
      setError('Review the highlighted fields before continuing.');
      return;
    }

    setSubmitting(true);
    const url = tab === 'login' ? '/api/auth/login' : '/api/auth/register';
    const payload =
      tab === 'login'
        ? { username: loginIdentifier.trim(), email: loginIdentifier.trim(), password }
        : { username: regUsername.trim(), email: regEmail.trim().toLowerCase(), password };

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        if (data.token) {
          try {
            sessionStorage.removeItem('sparrowx_netsec_logged_out');
          } catch {
            // ignore storage errors
          }
          setToken(data.token);
          return;
        }
        setMsg(
          data.message ||
            'Account created and queued for administrator approval. You can sign in once approved.'
        );
        setLoginIdentifier(regEmail.trim());
        setTab('login');
        setPassword('');
        setTouched({});
        setSubmitAttempted(false);
      } else if (data.isPending) {
        setError('Your account is still pending approval by an administrator.');
      } else {
        setError(data.error || 'Authentication failed. Check your credentials and try again.');
      }
    } catch {
      setError('Network connection interrupted while reaching SparrowX auth service.');
    } finally {
      setSubmitting(false);
    }
  };

  const scrollToAuth = () => {
    const target = document.getElementById('auth-section');
    if (target) {
      target.scrollIntoView({ behavior: 'smooth' });
      const firstInput = target.querySelector('input');
      if (firstInput) firstInput.focus({ preventScroll: true });
    }
  };

  const masterUrl = providers.masterUrl || 'https://sparrowx.net';

  return (
    <div style={{ minHeight: '100vh', background: '#000000', color: 'var(--text-main)', fontFamily: 'var(--font-body)', overflowX: 'clip', position: 'relative' }}>
      {/* GameSec Black / Ash-Silver / Crimson Tactical Grid & Scanlines */}
      <div style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage:
              'linear-gradient(to right, rgba(194, 198, 206, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(194, 198, 206, 0.08) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'radial-gradient(ellipse at 50% 15%, rgba(194, 198, 206, 0.09) 0%, rgba(255, 36, 54, 0.05) 38%, rgba(0, 0, 0, 0.92) 78%)',
          }}
        />
      </div>

      {/* Navbar */}
      <nav
        style={{
          position: 'fixed',
          top: 0,
          width: '100%',
          zIndex: 50,
          padding: scrolled ? '14px 36px' : '18px 36px',
          background: scrolled ? 'rgba(0, 0, 0, 0.92)' : 'rgba(0, 0, 0, 0.78)',
          backdropFilter: 'blur(18px)',
          borderBottom: '1px solid #2b2e35',
          transition: 'all 0.25s ease',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div
          onClick={() => navigate('/')}
          style={{ display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer' }}
        >
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', border: '1px solid #2b2e35', background: 'rgba(0,0,0,0.75)', padding: '5px', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 16px rgba(255,36,54,0.22)' }}>
            <img
              src="/logo.png?v=3d"
              alt="SparrowX NetSec"
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.12 }}>
            <span style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', fontWeight: '900', letterSpacing: '0.14em', color: '#e6e8ec' }}>
              SPARROWX
            </span>
            <span style={{ fontSize: '0.6rem', color: 'rgba(255, 36, 54, 0.92)', letterSpacing: '0.18em', fontFamily: 'var(--font-mono)', textTransform: 'uppercase' }}>
              THE LAST LINE THEY&apos;LL NEVER CROSS.
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '18px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="secondary-button"
            onClick={() => navigate('/')}
            style={{ padding: '8px 14px', fontSize: '0.78rem' }}
          >
            Home
          </button>
          <a href="#services" style={{ color: 'var(--text-muted)', textDecoration: 'none', fontSize: '0.86rem', fontWeight: '500' }}>
            Services
          </a>
          <a href="#architecture" style={{ color: 'var(--text-muted)', textDecoration: 'none', fontSize: '0.86rem', fontWeight: '500' }}>
            Architecture
          </a>
          <button
            type="button"
            className="secondary-button"
            onClick={() => navigate('/docs')}
            style={{ padding: '8px 14px', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <BookOpen size={14} /> Docs
          </button>
          <a href={masterUrl} style={{ color: 'var(--text-soft)', textDecoration: 'none', fontSize: '0.84rem', fontWeight: '600', whiteSpace: 'nowrap' }}>
            SparrowX Cloud
          </a>
          <button type="button" onClick={scrollToAuth} style={{ padding: '8px 14px', fontSize: '0.78rem', whiteSpace: 'nowrap', flexShrink: 0 }}>
            {tab === 'register' ? 'Create Account' : 'Client Login'}
          </button>
        </div>
      </nav>

      <main style={{ position: 'relative', zIndex: 10, paddingTop: '110px' }}>
        {/* Hero Section */}
        <section style={{ padding: '56px 36px', maxWidth: '1400px', margin: '0 auto', display: 'flex', alignItems: 'center', minHeight: '80vh', gap: '56px', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 480px' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '6px 14px', background: '#090b10', border: '1px solid #2b2e35', color: '#c2c6ce', fontFamily: 'var(--font-mono)', fontSize: '0.72rem', letterSpacing: '0.16em', marginBottom: '22px', textTransform: 'uppercase' }}>
              <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#cfd3da' }} />
              ASIA-PACIFIC · L3/L4/L7 XDP SCRUBBING PANEL
            </div>
            <h1 style={{ fontSize: 'clamp(2.3rem, 4.4vw, 3.8rem)', lineHeight: '1.08', marginBottom: '22px', fontWeight: '900', textTransform: 'uppercase' }}>
              STOP DDOS ATTACKS <span className="glow-text">BEFORE</span> IMPACT
            </h1>
            <p style={{ fontSize: '1.02rem', color: 'var(--text-muted)', lineHeight: '1.65', marginBottom: '32px', maxWidth: '580px' }}>
              Sign in to the SparrowX NetSec Guard console to manage your Asia-Pacific scrubbing tunnels, kernel eBPF/XDP rulesets, live threat radar, and remote terminal access.
            </p>
            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
              <button type="button" onClick={scrollToAuth} style={{ padding: '14px 28px', fontSize: '0.84rem' }}>
                {tab === 'register' ? 'Complete Registration' : 'Sign In to Console'}
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => navigate('/docs')}
                style={{ padding: '14px 24px', fontSize: '0.84rem' }}
              >
                Read XDP Documentation
              </button>
            </div>
          </div>

          {/* Auth + Master Developer Connection Panel */}
          <div id="auth-section" style={{ flex: '1 1 420px', display: 'flex', justifyContent: 'center' }}>
            <div className="glass-panel auth-card">
              {/* Tabs */}
              <div className="auth-tabs" role="tablist" aria-label="Account authentication mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'login'}
                  className={`auth-tab-btn ${tab === 'login' ? 'active' : ''}`}
                  onClick={() => switchTab('login')}
                >
                  <LogIn size={16} /> SIGN IN
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'register'}
                  className={`auth-tab-btn ${tab === 'register' ? 'active' : ''}`}
                  onClick={() => switchTab('register')}
                >
                  <UserPlus size={16} /> REGISTER
                </button>
              </div>

              {/* Official Google & GitHub OAuth 2.0 Sign-In */}
              <div className="auth-oauth-stack">
                <button
                  type="button"
                  className="auth-google-btn"
                  onClick={() => {
                    try {
                      sessionStorage.removeItem('sparrowx_netsec_logged_out');
                    } catch {
                      // ignore storage errors
                    }
                    const host = window.location.hostname.toLowerCase();
                    if (host === 'sparrowx.net' || host.endsWith('.sparrowx.net')) {
                      const returnUrl = `${window.location.origin}/login?sso=master`;
                      window.location.href = `https://sparrowx.net/api/auth/google/login?next=${encodeURIComponent(returnUrl)}`;
                    } else {
                      window.location.href = '/api/auth/google/login';
                    }
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/>
                    <path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"/>
                    <path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"/>
                    <path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/>
                  </svg>
                  <span>Continue with Google</span>
                </button>

                <button
                  type="button"
                  className="auth-github-btn"
                  onClick={() => {
                    try {
                      sessionStorage.removeItem('sparrowx_netsec_logged_out');
                    } catch {
                      // ignore storage errors
                    }
                    const host = window.location.hostname.toLowerCase();
                    if (host === 'sparrowx.net' || host.endsWith('.sparrowx.net')) {
                      const returnUrl = `${window.location.origin}/login?sso=master`;
                      window.location.href = `https://sparrowx.net/api/auth/github/login?next=${encodeURIComponent(returnUrl)}`;
                    } else {
                      window.location.href = '/api/auth/github/login';
                    }
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path
                      fillRule="evenodd"
                      clipRule="evenodd"
                      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                    />
                  </svg>
                  <span>Continue with GitHub</span>
                </button>
              </div>

              <h2 style={{ marginBottom: '18px', textAlign: 'center', color: 'var(--text-main)', fontSize: '1.35rem' }}>
                {tab === 'login' ? 'Secure Portal Access' : 'Create Operator Account'}
              </h2>

              {/* Single Polite Status / Error Announcer */}
              <div role="status" aria-live="polite">
                {error && (
                  <div className="auth-status-banner error">
                    <Shield size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>{error}</span>
                  </div>
                )}
                {msg && (
                  <div className="auth-status-banner success">
                    <CheckCircle2 size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>{msg}</span>
                  </div>
                )}
              </div>

              <form noValidate onSubmit={handleSubmit} className="auth-form">
                {tab === 'login' ? (
                  <div className="auth-field">
                    <label className="auth-label" htmlFor="auth-login-id">
                      Email Address or Username
                    </label>
                    <input
                      ref={loginIdRef}
                      id="auth-login-id"
                      name="username"
                      type="text"
                      className="auth-input"
                      autoComplete="username"
                      spellCheck={false}
                      autoCapitalize="none"
                      required
                      placeholder="operator@domain.com"
                      value={loginIdentifier}
                      onChange={(e) => setLoginIdentifier(e.target.value)}
                      onBlur={() => setTouched((prev) => ({ ...prev, loginIdentifier: true }))}
                      aria-invalid={Boolean(visibleError('loginIdentifier'))}
                      aria-describedby={visibleError('loginIdentifier') ? 'err-login-id' : undefined}
                    />
                    {visibleError('loginIdentifier') && (
                      <span id="err-login-id" className="auth-field-error">
                        {visibleError('loginIdentifier')}
                      </span>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="auth-field">
                      <label className="auth-label" htmlFor="auth-reg-username">
                        Operator Username
                      </label>
                      <input
                        ref={regUserRef}
                        id="auth-reg-username"
                        name="username"
                        type="text"
                        className="auth-input"
                        autoComplete="username"
                        spellCheck={false}
                        autoCapitalize="none"
                        minLength={3}
                        required
                        placeholder="cyberops_01"
                        value={regUsername}
                        onChange={(e) => setRegUsername(e.target.value)}
                        onBlur={() => setTouched((prev) => ({ ...prev, regUsername: true }))}
                        aria-invalid={Boolean(visibleError('regUsername'))}
                        aria-describedby={visibleError('regUsername') ? 'err-reg-username' : undefined}
                      />
                      {visibleError('regUsername') && (
                        <span id="err-reg-username" className="auth-field-error">
                          {visibleError('regUsername')}
                        </span>
                      )}
                    </div>

                    <div className="auth-field">
                      <label className="auth-label" htmlFor="auth-reg-email">
                        Email Address
                      </label>
                      <input
                        ref={regEmailRef}
                        id="auth-reg-email"
                        name="email"
                        type="email"
                        className="auth-input"
                        autoComplete="email"
                        spellCheck={false}
                        autoCapitalize="none"
                        required
                        placeholder="operator@domain.com"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        onBlur={() => setTouched((prev) => ({ ...prev, regEmail: true }))}
                        aria-invalid={Boolean(visibleError('regEmail'))}
                        aria-describedby={visibleError('regEmail') ? 'err-reg-email' : undefined}
                      />
                      {visibleError('regEmail') && (
                        <span id="err-reg-email" className="auth-field-error">
                          {visibleError('regEmail')}
                        </span>
                      )}
                    </div>
                  </>
                )}

                <div className="auth-field">
                  <label className="auth-label" htmlFor="auth-password">
                    {tab === 'login' ? 'Password' : 'Create Password'}
                  </label>
                  <div className="auth-password-wrap">
                    <input
                      ref={passwordRef}
                      id="auth-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      className="auth-input"
                      autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                      minLength={tab === 'register' ? 8 : undefined}
                      required
                      placeholder={tab === 'login' ? 'Enter your password' : 'At least 8 characters'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
                      aria-invalid={Boolean(visibleError('password'))}
                      aria-describedby={
                        [tab === 'register' ? 'hint-password' : '', visibleError('password') ? 'err-password' : '']
                          .filter(Boolean)
                          .join(' ') || undefined
                      }
                    />
                    <button
                      type="button"
                      className="auth-pw-toggle"
                      aria-pressed={showPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  {tab === 'register' && (
                    <span id="hint-password" className="auth-field-hint">
                      Minimum 8 characters. Syncs with your SparrowX Developer account.
                    </span>
                  )}
                  {visibleError('password') && (
                    <span id="err-password" className="auth-field-error">
                      {visibleError('password')}
                    </span>
                  )}
                </div>

                <button
                  type="submit"
                  className="auth-submit-btn"
                  disabled={submitting || ssoLoading}
                  aria-busy={submitting}
                >
                  {submitting
                    ? tab === 'login'
                      ? 'VERIFYING CREDENTIALS...'
                      : 'CREATING OPERATOR ACCOUNT...'
                    : tab === 'login'
                      ? 'AUTHORIZE SESSION'
                      : 'CREATE ACCOUNT & ENTER'}
                </button>
              </form>

              {tab === 'login' && (
                <details className="auth-help-disclosure">
                  <summary>Need help accessing your credentials?</summary>
                  <p>
                    Enter the email and password registered on NetSec or on{' '}
                    <a href={masterUrl} style={{ color: '#e6e8ec', textDecoration: 'underline' }}>
                      sparrowx.net
                    </a>
                    . You can also switch to the REGISTER tab above to provision a new operator account with instant activation.
                  </p>
                </details>
              )}

              <div className="auth-meta-footer">
                <span>
                  Auth: <strong>{providers.pgEnabled ? 'Sovereign PostgreSQL' : 'Supabase Auth'}</strong>
                </span>
                <span>
                  {providers.autoApprove ? 'Instant Developer Activation' : 'Admin Approval Gate'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Services Section */}
        <section id="services" style={{ padding: '90px 36px', background: '#000000', borderTop: '1px solid #2b2e35', borderBottom: '1px solid #2b2e35' }}>
          <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
            <div style={{ textAlign: 'center', marginBottom: '70px' }}>
              <h2 style={{ fontSize: '2.4rem', marginBottom: '18px' }}>
                Comprehensive <span className="text-cyan">Protection</span>
              </h2>
              <p style={{ color: 'var(--text-muted)', fontSize: '1.05rem', maxWidth: '680px', margin: '0 auto' }}>
                SparrowX NetSec delivers kernel-accelerated defense tools to shield your Linux and game server environments from volumetric floods and unauthorized access.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '28px' }}>
              <div className="glass-panel" style={{ padding: '32px', borderTop: '2px solid #c2c6ce' }}>
                <div style={{ background: 'rgba(194, 198, 206, 0.08)', border: '1px solid #2b2e35', width: '52px', height: '52px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '20px', color: '#c2c6ce' }}>
                  <Zap size={24} />
                </div>
                <h3 style={{ fontSize: '1.2rem', marginBottom: '12px' }}>XDP Instant Mitigation</h3>
                <p style={{ color: 'var(--text-muted)', lineHeight: '1.6' }}>
                  Drops spoofed SYN, UDP amplification, and botnet floods inside the NIC driver ring buffer before kernel socket allocation.
                </p>
              </div>

              <div className="glass-panel" style={{ padding: '32px', borderTop: '2px solid #c2c6ce' }}>
                <div style={{ background: 'rgba(194, 198, 206, 0.08)', border: '1px solid #2b2e35', width: '52px', height: '52px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '20px', color: '#e6e8ec' }}>
                  <Activity size={24} />
                </div>
                <h3 style={{ fontSize: '1.2rem', marginBottom: '12px' }}>Sub-Second Telemetry</h3>
                <p style={{ color: 'var(--text-muted)', lineHeight: '1.6' }}>
                  Stream live PPS, Mbps, SYN rate, and per-IP threat radar scores over encrypted WebSockets with zero polling lag.
                </p>
              </div>

              <div className="glass-panel" style={{ padding: '32px', borderTop: '2px solid #ff2436' }}>
                <div style={{ background: 'rgba(255, 36, 54, 0.1)', border: '1px solid rgba(255, 36, 54, 0.35)', width: '52px', height: '52px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '20px', color: '#ff2436' }}>
                  <Terminal size={24} />
                </div>
                <h3 style={{ fontSize: '1.2rem', marginBottom: '12px' }}>Zero-SSH Remote Console</h3>
                <p style={{ color: 'var(--text-muted)', lineHeight: '1.6' }}>
                  Inspect nftables rulesets, trigger automated self-healing, and execute remote diagnostics without exposing public SSH ports.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Architecture Section */}
        <section id="architecture" style={{ padding: '90px 36px', position: 'relative' }}>
          <div style={{ maxWidth: '1400px', margin: '0 auto', display: 'flex', gap: '72px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ flex: '1 1 480px' }}>
              <h2 style={{ fontSize: '2.2rem', marginBottom: '28px' }}>
                5-Stage <span className="text-red">Scrubbing Architecture</span>
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
                <div style={{ display: 'flex', gap: '18px', alignItems: 'flex-start' }}>
                  <div style={{ padding: '14px', background: '#090b10', border: '1px solid #2b2e35' }}>
                    <Server size={22} color="#ff2436" />
                  </div>
                  <div>
                    <h4 style={{ fontSize: '1.1rem', marginBottom: '8px' }}>The SparrowX NetSec Agent</h4>
                    <p style={{ color: 'var(--text-muted)', lineHeight: '1.6' }}>
                      A lightweight daemon that hooks into eBPF/XDP and nftables on your Linux host, streaming live `/proc/net/dev` packet counters and enforcing instant bans.
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '18px', alignItems: 'flex-start' }}>
                  <div style={{ padding: '14px', background: '#090b10', border: '1px solid #2b2e35' }}>
                    <Globe size={22} color="#c2c6ce" />
                  </div>
                  <div>
                    <h4 style={{ fontSize: '1.1rem', marginBottom: '8px' }}>SparrowGuard WireGuard Clean Pipe</h4>
                    <p style={{ color: 'var(--text-muted)', lineHeight: '1.6' }}>
                      Route ingress traffic through the guard scrubbing node and forward only verified, clean packets to your origin server over an encrypted WireGuard tunnel.
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '18px', alignItems: 'flex-start' }}>
                  <div style={{ padding: '14px', background: '#090b10', border: '1px solid #2b2e35' }}>
                    <Lock size={22} color="#e6e8ec" />
                  </div>
                  <div>
                    <h4 style={{ fontSize: '1.1rem', marginBottom: '8px' }}>Zero-Trust Master Sync</h4>
                    <p style={{ color: 'var(--text-muted)', lineHeight: '1.6' }}>
                      Credentials and developer databases synchronize directly across sovereign PostgreSQL clusters with HMAC-signed session tokens.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div style={{ flex: '1 1 460px' }}>
              <div className="glass-panel" style={{ padding: '28px', position: 'relative', overflow: 'hidden' }}>
                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '3px', background: 'linear-gradient(90deg, #ff2436, #c2c6ce)' }} />
                <h4 style={{ color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '2px', fontSize: '0.78rem', marginBottom: '18px', fontFamily: 'var(--font-mono)' }}>
                  Live Scrubbing Telemetry Benchmark
                </h4>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontFamily: 'var(--font-mono)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '14px', background: '#000000', border: '1px solid #2b2e35' }}>
                    <span style={{ color: 'var(--text-muted)' }}>XDP Driver Hook</span>
                    <span style={{ color: '#cfd3da' }}>● ARMED (XDP_DROP)</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '14px', background: '#000000', border: '1px solid #2b2e35' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Scrubbing Latency</span>
                    <span style={{ color: '#e6e8ec' }}>&lt; 0.38 ms</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '14px', background: '#000000', border: '1px solid #2b2e35' }}>
                    <span style={{ color: 'var(--text-muted)' }}>eBPF Blacklist Capacity</span>
                    <span style={{ color: '#ff2436' }}>2,000,000+ IPs</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '14px', background: '#000000', border: '1px solid #2b2e35' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Kernel CPU Overhead</span>
                    <span style={{ color: '#ff5a68' }}>&lt; 1.8% @ 10Mpps</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer style={{ borderTop: '1px solid #2b2e35', padding: '36px', background: '#000000', textAlign: 'center', position: 'relative', zIndex: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', marginBottom: '12px' }}>
          <img src="/logo.png?v=3d" alt="SparrowX NetSec" style={{ width: '28px', height: '28px', objectFit: 'contain' }} />
          <span style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', fontWeight: '900', letterSpacing: '0.14em', color: '#e6e8ec' }}>
            SPARROWX <span style={{ color: '#c2c6ce' }}>NETSEC</span>
          </span>
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', fontFamily: 'var(--font-mono)' }}>
          &copy; {new Date().getFullYear()} SPARROWX NETSEC (NETSEC.SPARROWX.NET) · THE LAST LINE THEY&apos;LL NEVER CROSS.
        </p>
      </footer>
    </div>
  );
}
