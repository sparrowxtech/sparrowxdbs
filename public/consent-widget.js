/* SparrowX DPDP Act 2023 Consent Widget — zero-dependency, accessible, no third-party tracking */
(function () {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var STORAGE_KEY = "sparrowx_dpdp_consent_v1";

  function readConsent() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveConsent(state) {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          essential: true,
          analytics: Boolean(state.analytics),
          marketing: Boolean(state.marketing),
          updatedAt: new Date().toISOString(),
        }),
      );
    } catch (_) {}
  }

  function renderBanner() {
    if (document.getElementById("spx-dpdp-banner")) return;
    var el = document.createElement("aside");
    el.id = "spx-dpdp-banner";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Privacy & DPDP Consent Notice");
    el.style.cssText =
      "position:fixed;bottom:16px;right:16px;z-index:2147483647;max-width:380px;background:#090C14;color:#F4F6FA;border:1px solid rgba(255,255,255,0.16);border-radius:14px;padding:16px;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,0.65);font-size:13px;line-height:1.5;";
    el.innerHTML =
      '<div style="font-weight:700;margin-bottom:6px;">Your Privacy &amp; DPDP Consent</div>' +
      '<p style="margin:0 0 12px;color:#A1A1AA;font-size:12px;">We use essential cookies to keep this site working. Choose whether to enable optional analytics cookies under India DPDP Act 2023.</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button id="spx-dpdp-accept" type="button" style="flex:1;background:#FFFFFF;color:#06070A;border:0;border-radius:8px;padding:8px 12px;font-weight:600;cursor:pointer;">Accept All</button>' +
      '<button id="spx-dpdp-essential" type="button" style="flex:1;background:transparent;color:#E4E4E7;border:1px solid rgba(255,255,255,0.2);border-radius:8px;padding:8px 12px;font-weight:600;cursor:pointer;">Essential Only</button>' +
      "</div>";
    document.body.appendChild(el);
    var close = function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    };
    el.querySelector("#spx-dpdp-accept").addEventListener("click", function () {
      saveConsent({ analytics: true, marketing: true });
      close();
    });
    el.querySelector("#spx-dpdp-essential").addEventListener("click", function () {
      saveConsent({ analytics: false, marketing: false });
      close();
    });
  }

  window.SparrowXConsent = {
    get: readConsent,
    open: renderBanner,
    withdraw: function () {
      saveConsent({ analytics: false, marketing: false });
      renderBanner();
    },
  };

  if (!readConsent()) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", renderBanner, { once: true });
    } else {
      renderBanner();
    }
  }
})();
