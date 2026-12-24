/* CSP – overenie „nie som robot“ (hCaptcha) pre prihlásenie, registráciu a obnovu hesla.
   Token sa posiela do Supabase Auth (captchaToken), ktoré ho overí na serveri. */
(function (global) {
  'use strict';
  var SITEKEY = '3c4a9fbe-87e2-43ce-baea-88bac000121c';
  var queue = [];
  var loading = false;

  function ready() { return !!(global.hcaptcha && typeof global.hcaptcha.render === 'function'); }

  function load() {
    if (ready() || loading) return;
    loading = true;
    global.__cspHcaptchaLoaded = function () {
      var q = queue.slice(); queue.length = 0;
      q.forEach(function (fn) { try { fn(); } catch (e) { console.error('[captcha]', e); } });
    };
    var s = document.createElement('script');
    s.src = 'https://js.hcaptcha.com/1/api.js?render=explicit&onload=__cspHcaptchaLoaded&hl=sk&recaptchacompat=off';
    s.async = true; s.defer = true;
    s.onerror = function () { console.error('[captcha] hCaptcha sa nepodarilo načítať'); };
    document.head.appendChild(s);
  }

  function mount(el) {
    var holder = { id: null, el: el };
    if (!el) return holder;
    var render = function () {
      holder.id = global.hcaptcha.render(el, { sitekey: SITEKEY, theme: 'dark', size: 'invisible' });
    };
    if (ready()) render(); else { queue.push(render); load(); }
    return holder;
  }

  /* Neviditeľný režim: overenie sa spustí až pri odoslaní formulára.
     Úlohu s obrázkami hCaptcha ukáže len pri podozrení na bota. */
  function token(holder) {
    if (!holder || holder.id === null || !ready()) return Promise.resolve('');
    try {
      return global.hcaptcha.execute(holder.id, { async: true })
        .then(function (r) { return (r && r.response) || ''; })
        .catch(function () { return ''; });
    } catch (e) { return Promise.resolve(''); }
  }

  function reset(holder) {
    if (!holder || holder.id === null || !ready()) return;
    try { global.hcaptcha.reset(holder.id); } catch (e) {}
  }

  global.cspCaptcha = { mount: mount, token: token, reset: reset, sitekey: SITEKEY,
    missingMessage: 'Overenie, že nie si robot, sa nepodarilo. Skús to znova.' };
})(window);
