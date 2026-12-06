/*!
 * csp-flags.js — country flags as images (Windows does not render flag emoji).
 *   CSPFlags.code(value)          → "SK" from "SK", "sk", "Slovensko", "Slovakia"…, else ""
 *   CSPFlags.name(code)           → "Slovensko"
 *   CSPFlags.img(value, {h})      → <img> element or null
 *   CSPFlags.html(value, {h})     → "<img …>" string or ""
 *   CSPFlags.fillSelect(select, value) → fills a <select> with all countries
 *   CSPFlags.decorate(root)       → turns every [data-flag="SK"] into a flag
 */
(function (global) {
  "use strict";
  var CODES = ("AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GG GH GI GL GM GN GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW").split(" ");
  var SPECIAL = { "GB-ENG": 1, "GB-SCT": 1, "GB-WLS": 1, "GB-NIR": 1 };
  var BASE = "https://cdn.jsdelivr.net/npm/flag-icons@7/flags/4x3/";
  var TOP = ["SK", "CZ", "PL", "HU", "AT", "DE", "UA", "GB", "IE", "US"];

  var dn = null;
  try { dn = new Intl.DisplayNames(["sk"], { type: "region" }); } catch (_e) {}
  var dnEn = null;
  try { dnEn = new Intl.DisplayNames(["en"], { type: "region" }); } catch (_e) {}

  function strip(s) {
    return String(s || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");
  }
  var ALIASES = null;
  function aliases() {
    if (ALIASES) return ALIASES;
    ALIASES = {};
    CODES.forEach(function (c) {
      try { if (dn) ALIASES[strip(dn.of(c))] = c; } catch (_e) {}
      try { if (dnEn) ALIASES[strip(dnEn.of(c))] = c; } catch (_e) {}
    });
    var extra = { cesko: "CZ", ceskarepublika: "CZ", czechia: "CZ", czechrepublic: "CZ", slovakrepublic: "SK", slovenskarepublika: "SK",
      anglicko: "GB", england: "GB", velkabritania: "GB", uk: "GB", spojenekralovstvo: "GB", usa: "US", nemecko: "DE", rakusko: "AT",
      madarsko: "HU", polsko: "PL", ukrajina: "UA" };
    Object.keys(extra).forEach(function (k) { ALIASES[k] = extra[k]; });
    return ALIASES;
  }

  function code(value) {
    var v = String(value || "").trim();
    if (!v) return "";
    var up = v.toUpperCase();
    if (/^[A-Z]{2}$/.test(up)) return up === "UK" ? "GB" : (CODES.indexOf(up) >= 0 ? up : "");
    if (SPECIAL[up]) return up;
    return aliases()[strip(v)] || "";
  }
  function name(value) {
    var c = code(value);
    if (!c) return String(value || "").trim();
    try { return (dn && dn.of(c)) || c; } catch (_e) { return c; }
  }
  function src(c) { return BASE + c.toLowerCase() + ".svg"; }

  function img(value, opts) {
    var c = code(value);
    if (!c) return null;
    var h = (opts && opts.h) || 14;
    var el = document.createElement("img");
    el.className = "csp-flag" + (opts && opts.className ? " " + opts.className : "");
    el.src = src(c);
    el.alt = c;
    el.title = name(c);
    el.width = Math.round(h * 4 / 3);
    el.height = h;
    el.loading = "lazy";
    el.decoding = "async";
    el.onerror = function () { var t = document.createElement("span"); t.className = "csp-flag-code"; t.textContent = c; if (el.parentNode) el.parentNode.replaceChild(t, el); };
    return el;
  }
  function html(value, opts) {
    var c = code(value);
    if (!c) return "";
    var h = (opts && opts.h) || 14;
    return '<img class="csp-flag" src="' + src(c) + '" alt="' + c + '" title="' + name(c).replace(/"/g, "&quot;") +
      '" width="' + Math.round(h * 4 / 3) + '" height="' + h + '" loading="lazy" decoding="async">';
  }

  function sortedCodes() {
    var rest = CODES.filter(function (c) { return TOP.indexOf(c) < 0; })
      .sort(function (a, b) { return name(a).localeCompare(name(b), "sk"); });
    return { top: TOP.slice(), rest: rest };
  }
  function fillSelect(select, value) {
    if (!select) return;
    var cur = code(value);
    var lists = sortedCodes();
    select.innerHTML = "";
    var none = document.createElement("option");
    none.value = ""; none.textContent = "— nevybraté —";
    select.appendChild(none);
    [["Najčastejšie", lists.top], ["Všetky krajiny", lists.rest]].forEach(function (g) {
      var og = document.createElement("optgroup");
      og.label = g[0];
      g[1].forEach(function (c) {
        var o = document.createElement("option");
        o.value = c; o.textContent = name(c);
        og.appendChild(o);
      });
      select.appendChild(og);
    });
    select.value = cur || "";
    // look like the neighbouring text inputs of the form
    function mimic() {
      var ref = (select.parentNode && select.parentNode.parentNode && select.parentNode.parentNode.querySelector("input:not([type]),input[type=text]")) || document.getElementById("city") || (select.closest("form,section,div") || document).querySelector("input:not([type]),input[type=text]");
      if (!ref) return;
      if (ref.className && !select.className) select.className = ref.className;
      var cs = getComputedStyle(ref);
      ["border", "borderRadius", "backgroundColor", "color", "padding", "fontSize", "fontFamily", "minHeight", "height", "boxSizing", "outline"].forEach(function (k) { select.style[k] = cs[k]; });
      select.style.width = "100%"; select.style.flex = "1 1 auto"; select.style.minWidth = "0";
      select.style.cursor = "pointer";
      select.classList.add("csp-country-select");
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mimic); else setTimeout(mimic, 0);
    // live flag preview next to the select
    var prev = select.parentNode && select.parentNode.querySelector(".csp-flag-preview");
    if (!prev && select.parentNode) {
      var wrap = document.createElement("span");
      wrap.className = "csp-country-wrap";
      select.parentNode.insertBefore(wrap, select);
      wrap.appendChild(select);
      prev = document.createElement("span");
      prev.className = "csp-flag-preview";
      wrap.appendChild(prev);
    }
    function upd() { if (!prev) return; prev.innerHTML = ""; var f = img(select.value, { h: 18 }); if (f) prev.appendChild(f); }
    select.addEventListener("change", upd);
    // keep the preview in sync when page code sets select.value programmatically
    try {
      var desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
      Object.defineProperty(select, "value", {
        configurable: true,
        get: function () { return desc.get.call(this); },
        set: function (v) { desc.set.call(this, code(v) || ""); upd(); }
      });
    } catch (_e) {}
    upd();
  }

  function decorate(root) {
    (root || document).querySelectorAll("[data-flag]").forEach(function (n) {
      var c = n.getAttribute("data-flag");
      n.removeAttribute("data-flag");
      var f = img(c, { h: Number(n.getAttribute("data-flag-h")) || 14 });
      if (f) n.replaceWith(f); else n.remove();
    });
  }

  if (!document.getElementById("csp-flag-style")) {
    var st = document.createElement("style");
    st.id = "csp-flag-style";
    st.textContent = ".csp-flag{display:inline-block;vertical-align:-2px;border-radius:2px;box-shadow:0 0 0 1px rgba(255,255,255,.12);object-fit:cover;margin-right:6px}" +
      ".csp-flag-code{display:inline-block;font-size:.72em;font-weight:800;color:#9aa1a4;margin-right:6px}" +
      ".csp-country-select option,.csp-country-select optgroup{background:#151815;color:#f2f2f3}" + ".csp-country-wrap{display:flex;align-items:center;gap:8px;width:100%}" + ".csp-flag-preview{display:inline-flex;align-items:center;justify-content:center;width:26px;flex:none}.csp-flag-preview .csp-flag{margin:0}";
    (document.head || document.documentElement).appendChild(st);
  }

  global.CSPFlags = { code: code, name: name, img: img, html: html, fillSelect: fillSelect, decorate: decorate, codes: CODES.slice() };
})(window);
