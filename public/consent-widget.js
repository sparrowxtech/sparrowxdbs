/* SparrowX DPDP Act 2023 Consent Widget — zero-dependency, multilingual, granular consent */
(function () {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var STORAGE_KEY = "sparrowx_dpdp_consent_v2";
  var cfg = window.__SPX_DPDP_CONFIG__ || {};
  var FIDUCIARY = String(cfg.fiduciary || document.title || "This Website").slice(0, 80);
  var DPO_EMAIL = String(cfg.dpoEmail || "dpo@sparrowx.net").slice(0, 120);
  var PURPOSE = String(
    cfg.purpose ||
      "We use essential cookies to keep this site working. Choose optional processing categories under the India DPDP Act, 2023.",
  ).slice(0, 400);
  var RETENTION_DAYS = Number(cfg.retentionDays) > 0 ? Math.min(3650, Number(cfg.retentionDays)) : 365;
  var WITHDRAW_URL = typeof cfg.withdrawUrl === "string" && /^https?:\/\//i.test(cfg.withdrawUrl) ? cfg.withdrawUrl : "";
  var CATEGORIES =
    Array.isArray(cfg.categories) && cfg.categories.length > 0
      ? cfg.categories.map(function (c) {
          return String(c).trim().slice(0, 40);
        })
      : ["Identity", "Billing", "Telemetry", "Marketing"];

  var LOCALES = {
    en: {
      title: "DPDP Personal Data Notice",
      acceptSelected: "Accept Selected",
      acceptAll: "Accept All",
      essentialOnly: "Essential Only",
      retention: "Retention",
      days: "days",
      dpo: "Grievance / DPO",
      withdraw: "Manage / Withdraw Rights",
    },
    hi: {
      title: "डीपीडीपी व्यक्तिगत डेटा सूचना (DPDP 2023)",
      acceptSelected: "चयनित स्वीकार करें",
      acceptAll: "सभी स्वीकार करें",
      essentialOnly: "केवल आवश्यक",
      retention: "डेटा अवधि",
      days: "दिन",
      dpo: "शिकायत अधिकारी / DPO",
      withdraw: "सहमति वापस लें",
    },
    ta: {
      title: "DPDP தனிப்பட்ட தரவு அறிவிப்பு",
      acceptSelected: "தேர்ந்தெடுத்ததை ஏற்கவும்",
      acceptAll: "அனைத்தையும் ஏற்கவும்",
      essentialOnly: "அத்தியாவசியம் மட்டும்",
      retention: "தரவு காலம்",
      days: "நாட்கள்",
      dpo: "புகார் அதிகாரி / DPO",
      withdraw: "ஒப்புதலைத் திரும்பப் பெறுக",
    },
    te: {
      title: "DPDP వ్యక్తిగత డేటా నోటీసు",
      acceptSelected: "ఎంచుకున్నవి అంగీకరించండి",
      acceptAll: "అన్నీ అంగీకరించండి",
      essentialOnly: "తప్పనిసరి మాత్రమే",
      retention: "నిల్వ కాలం",
      days: "రోజులు",
      dpo: "గ్రీవెన్స్ ఆఫీసర్ / DPO",
      withdraw: "సమ్మతిని ఉపసంహరించండి",
    },
    mr: {
      title: "DPDP वैयक्तिक डेटा सूचना",
      acceptSelected: "निवडलेले स्वीकारा",
      acceptAll: "सर्व स्वीकारा",
      essentialOnly: "फक्त आवश्यक",
      retention: "डेटा कालावधी",
      days: "दिवस",
      dpo: "तक्रार अधिकारी / DPO",
      withdraw: "संमती मागे घ्या",
    },
    bn: {
      title: "DPDP ব্যক্তিগত ডেটা বিজ্ঞপ্তি",
      acceptSelected: "নির্বাচিত গ্রহণ করুন",
      acceptAll: "সব গ্রহণ করুন",
      essentialOnly: "শুধুমাত্র আবশ্যক",
      retention: "সংরক্ষণকাল",
      days: "দিন",
      dpo: "অভিযোগ কর্মকর্তা / DPO",
      withdraw: "সম্মতি প্রত্যাহার করুন",
    },
  };

  function escHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function readConsent() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY) || window.localStorage.getItem("sparrowx_dpdp_consent_v1");
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveConsent(state) {
    var payload = {
      fiduciary: FIDUCIARY,
      essential: true,
      categories: state.categories || {},
      analytics: Boolean(state.analytics),
      marketing: Boolean(state.marketing),
      language: state.language || "en",
      updatedAt: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      window.dispatchEvent(new CustomEvent("sparrowx:dpdp-consent", { detail: payload }));
    } catch (_) {}
    return payload;
  }

  function renderBanner(initialLang) {
    var existing = document.getElementById("spx-dpdp-banner");
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var lang = LOCALES[initialLang] ? initialLang : "en";
    var t = LOCALES[lang];
    var existingConsent = readConsent();
    var selectedMap = {};
    CATEGORIES.forEach(function (cat) {
      var key = cat.toLowerCase();
      if (existingConsent && existingConsent.categories && typeof existingConsent.categories[key] === "boolean") {
        selectedMap[key] = existingConsent.categories[key];
      } else {
        selectedMap[key] = key !== "marketing";
      }
    });

    var el = document.createElement("aside");
    el.id = "spx-dpdp-banner";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", FIDUCIARY + " — DPDP Act 2023 Consent Notice");
    el.style.cssText =
      "position:fixed;bottom:16px;right:16px;z-index:2147483647;max-width:420px;width:calc(100vw - 32px);background:#090C14;color:#F4F6FA;border:1px solid rgba(255,255,255,0.16);border-radius:14px;padding:16px;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,0.72);font-size:12.5px;line-height:1.5;";

    var langButtons = Object.keys(LOCALES)
      .map(function (code) {
        var active = code === lang;
        return (
          '<button type="button" data-spx-lang="' +
          code +
          '" style="background:' +
          (active ? "#FFFFFF" : "rgba(255,255,255,0.06)") +
          ";color:" +
          (active ? "#06070A" : "#D4D4D8") +
          ';border:1px solid rgba(255,255,255,0.14);border-radius:6px;padding:2px 6px;font-size:10px;font-weight:600;text-transform:uppercase;cursor:pointer;">' +
          code +
          "</button>"
        );
      })
      .join("");

    var categoryToggles = CATEGORIES.map(function (cat) {
      var key = cat.toLowerCase();
      var checked = selectedMap[key] ? " checked" : "";
      return (
        '<label style="display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:5px 8px;font-size:11px;cursor:pointer;">' +
        '<input type="checkbox" data-spx-cat="' +
        escHtml(key) +
        '"' +
        checked +
        ' style="accent-color:#10B981;" />' +
        "<span>" +
        escHtml(cat) +
        "</span></label>"
      );
    }).join("");

    el.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">' +
      '<div><div style="font-weight:700;font-size:13.5px;color:#FFF;">' +
      escHtml(FIDUCIARY) +
      '</div><div style="font-size:11px;color:#34D399;">' +
      escHtml(t.title) +
      "</div></div>" +
      '<div style="display:flex;gap:3px;flex-wrap:wrap;justify-content:flex-end;">' +
      langButtons +
      "</div></div>" +
      '<p style="margin:0 0 10px;color:#A1A1AA;font-size:11.5px;">' +
      escHtml(PURPOSE) +
      "</p>" +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">' +
      '<span style="display:inline-flex;align-items:center;gap:4px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);color:#6EE7B7;border-radius:8px;padding:5px 8px;font-size:11px;">✓ Essential</span>' +
      categoryToggles +
      "</div>" +
      '<div style="font-size:10.5px;color:#71717A;margin-bottom:12px;">' +
      escHtml(t.retention) +
      ": " +
      RETENTION_DAYS +
      " " +
      escHtml(t.days) +
      " · " +
      escHtml(t.dpo) +
      ': <a href="mailto:' +
      escHtml(DPO_EMAIL) +
      '" style="color:#E4E4E7;text-decoration:underline;">' +
      escHtml(DPO_EMAIL) +
      "</a>" +
      (WITHDRAW_URL
        ? ' · <a href="' +
          escHtml(WITHDRAW_URL) +
          '" target="_blank" rel="noopener noreferrer" style="color:#6EE7B7;text-decoration:underline;">' +
          escHtml(t.withdraw) +
          "</a>"
        : "") +
      "</div>" +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
      '<button id="spx-dpdp-selected" type="button" style="flex:1;background:#FFFFFF;color:#06070A;border:0;border-radius:8px;padding:8px 10px;font-weight:700;font-size:11.5px;cursor:pointer;">' +
      escHtml(t.acceptSelected) +
      "</button>" +
      '<button id="spx-dpdp-accept" type="button" style="background:rgba(16,185,129,0.16);color:#6EE7B7;border:1px solid rgba(16,185,129,0.35);border-radius:8px;padding:8px 10px;font-weight:600;font-size:11.5px;cursor:pointer;">' +
      escHtml(t.acceptAll) +
      "</button>" +
      '<button id="spx-dpdp-essential" type="button" style="background:transparent;color:#E4E4E7;border:1px solid rgba(255,255,255,0.2);border-radius:8px;padding:8px 10px;font-weight:600;font-size:11.5px;cursor:pointer;">' +
      escHtml(t.essentialOnly) +
      "</button>" +
      "</div>";

    document.body.appendChild(el);
    var close = function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    };

    var langBtns = el.querySelectorAll("[data-spx-lang]");
    for (var i = 0; i < langBtns.length; i++) {
      langBtns[i].addEventListener("click", function (evt) {
        var nextLang = evt.currentTarget.getAttribute("data-spx-lang");
        renderBanner(nextLang);
      });
    }

    el.querySelector("#spx-dpdp-selected").addEventListener("click", function () {
      var cats = {};
      var boxes = el.querySelectorAll("[data-spx-cat]");
      for (var j = 0; j < boxes.length; j++) {
        var k = boxes[j].getAttribute("data-spx-cat");
        cats[k] = Boolean(boxes[j].checked);
      }
      saveConsent({
        categories: cats,
        analytics: Boolean(cats.analytics || cats.telemetry),
        marketing: Boolean(cats.marketing),
        language: lang,
      });
      close();
    });

    el.querySelector("#spx-dpdp-accept").addEventListener("click", function () {
      var cats = {};
      CATEGORIES.forEach(function (c) {
        cats[c.toLowerCase()] = true;
      });
      saveConsent({ categories: cats, analytics: true, marketing: true, language: lang });
      close();
    });

    el.querySelector("#spx-dpdp-essential").addEventListener("click", function () {
      var cats = {};
      CATEGORIES.forEach(function (c) {
        cats[c.toLowerCase()] = false;
      });
      saveConsent({ categories: cats, analytics: false, marketing: false, language: lang });
      close();
    });
  }

  window.SparrowXConsent = {
    get: readConsent,
    open: renderBanner,
    withdraw: function () {
      saveConsent({ categories: {}, analytics: false, marketing: false });
      renderBanner("en");
    },
  };

  if (!readConsent()) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        renderBanner("en");
      }, { once: true });
    } else {
      renderBanner("en");
    }
  }
})();
