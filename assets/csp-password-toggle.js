/*!
 * csp-password-toggle.js — adds a show/hide button to every password field.
 */
(function () {
  'use strict';
  var EYE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1"/><path d="M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

  function addStyles() {
    if (document.getElementById('csp-pw-toggle-style')) return;
    var st = document.createElement('style');
    st.id = 'csp-pw-toggle-style';
    st.textContent =
      '.csp-pw-wrap{position:relative;display:block}' +
      '.csp-pw-wrap input{width:100%;padding-right:44px!important}' +
      '.csp-pw-btn{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:34px;height:34px;display:flex;align-items:center;justify-content:center;' +
      'background:transparent;border:0;border-radius:8px;color:#80809a;cursor:pointer}' +
      '.csp-pw-btn:hover,.csp-pw-btn:focus-visible{color:#d4a843;background:rgba(212,168,67,.08);outline:none}';
    document.head.appendChild(st);
  }

  function enhance(input) {
    if (input.dataset.pwToggle) return;
    input.dataset.pwToggle = '1';
    var wrap = document.createElement('span');
    wrap.className = 'csp-pw-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'csp-pw-btn';
    btn.setAttribute('aria-label', 'Zobraziť heslo');
    btn.innerHTML = EYE;
    btn.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? EYE_OFF : EYE;
      btn.setAttribute('aria-label', show ? 'Skryť heslo' : 'Zobraziť heslo');
      input.focus();
    });
    wrap.appendChild(btn);
  }

  function run() {
    addStyles();
    Array.prototype.forEach.call(document.querySelectorAll('input[type="password"]'), enhance);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
