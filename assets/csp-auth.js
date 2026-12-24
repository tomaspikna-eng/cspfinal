/*!
 * csp-auth.js — shared Supabase Auth helper for Connect Sports Pro
 *
 * Public Supabase publishable/anon keys are intentionally embedded in the
 * browser. Authorization is enforced by RLS, function ACLs and capability
 * tokens. Private profile fields are never read through the public profiles
 * relation; getCurrentProfile() uses get_my_profile_private().
 */
(function (global) {
  'use strict';
  function ensureCspTranslationLayer(){
    if (global.CSPTranslate || document.querySelector('script[data-csp-translate-loader]')) return;
    var script=document.createElement('script');
    script.src='/assets/csp-translate.js?v=20261102-i18n-1';
    script.defer=true;
    script.setAttribute('data-csp-translate-loader','1');
    document.head.appendChild(script);
  }
  ensureCspTranslationLayer();


  var SUPABASE_URL = 'https://lcmoykaqvvfybtobhtqg.supabase.co';
  var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxjbW95a2FxdnZmeWJ0b2JodHFnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxNjc0ODUsImV4cCI6MjA5ODc0MzQ4NX0.l4-t_EgXOQh_3PjfracM-ECvrky58CP44LGwBgI9TDA';

  var PUBLIC_PROFILE_COLUMNS = 'id,full_name,role,plan,avatar_url,created_at,cover_url,bio,avatar_position_x,avatar_position_y,avatar_zoom';
  var SAFE_MATCH_COLUMNS = [
    'id','tournament_id','round_key','player1_id','player2_id','score1','score2','winner_id','status',
    'created_at','updated_at','player1_reported_score','player1_reported_at','player2_reported_score',
    'player2_reported_at','phase_id','round_number','match_number','bracket_side','next_match_id',
    'loser_next_match_id','player1_source','player2_source','station_id','scheduled_at','called_at',
    'arrival_deadline_at','penalty_1_at','penalty_2_at','penalty_3_at','forfeit_at','late_player_id',
    'penalty_score_awarded','forfeit_reason','match_call_status','player1_ready_at','player2_ready_at',
    'started_at','completed_at','shot_clock_enabled','shot_clock_seconds','post_break_seconds',
    'extension_seconds','extensions_allowed','extensions_used_player1','extensions_used_player2',
    'shot_clock_operator_id','shot_clock_started_at','shot_clock_paused_at','shot_clock_remaining_seconds',
    'shot_clock_current_player_id','match_clock_elapsed_seconds','match_clock_started_at',
    'match_clock_paused_at','match_clock_stopped_at','station_label','tournament_resource_id',
    'tournament_resource_label','result_source','result_submitted_at','pairing_manual_override','player1_timeout_active',
    'player2_timeout_active','player1_timeout_at','player2_timeout_at','group_index','race_to','race_to_key'
  ].join(',');
  var SAFE_RESOURCE_COLUMNS = [
    'id','tournament_id','resource_number','label','resource_type','status','current_match_id','is_active',
    'sort_order','created_at','updated_at','tablet_paired_at','tablet_last_seen_at','tablet_name',
    'operating_mode','automation_enabled'
  ].join(',');
  var SAFE_RELATION_COLUMNS = {
    profiles: PUBLIC_PROFILE_COLUMNS,
    matches: SAFE_MATCH_COLUMNS,
    tournament_resources: SAFE_RESOURCE_COLUMNS
  };

  // A password-recovery link may land on the Site URL instead of /obnova-hesla/
  // when that path is not on the Supabase redirect allow-list. Send it on with
  // its token before the client consumes the hash.
  try {
    var recoveryHash = global.location.hash || '';
    if (/[#&]type=recovery(&|$)/.test(recoveryHash) && !/^\/obnova-hesla\/?$/.test(global.location.pathname)) {
      global.location.replace('/obnova-hesla/' + recoveryHash);
      return;
    }
  } catch (_e) {}

  if (!global.supabase || typeof global.supabase.createClient !== 'function') {
    console.error('[csp-auth] @supabase/supabase-js was not found on window.supabase — make sure the CDN script tag is included BEFORE csp-auth.js.');
    return;
  }

  var REMEMBER_SESSION_KEY = 'csp_remember_session';

  function authStorageTarget() {
    try {
      return global.localStorage.getItem(REMEMBER_SESSION_KEY) === '0'
        ? global.sessionStorage
        : global.localStorage;
    } catch (_e) {
      return global.localStorage;
    }
  }

  var authStorage = {
    getItem: function (key) {
      try { return authStorageTarget().getItem(key); } catch (_e) { return null; }
    },
    setItem: function (key, value) {
      try { authStorageTarget().setItem(key, value); } catch (_e) {}
    },
    removeItem: function (key) {
      try {
        global.localStorage.removeItem(key);
        global.sessionStorage.removeItem(key);
      } catch (_e) {}
    }
  };

  function migrateSupabaseAuthStorage(toPersistent) {
    try {
      var from = toPersistent ? global.sessionStorage : global.localStorage;
      var to = toPersistent ? global.localStorage : global.sessionStorage;
      var keys = [];
      for (var i = 0; i < from.length; i++) {
        var key = from.key(i);
        if (key && /^sb-.*-auth-token$/.test(key)) keys.push(key);
      }
      keys.forEach(function (key) {
        var value = from.getItem(key);
        if (value !== null) to.setItem(key, value);
        from.removeItem(key);
      });
    } catch (_e) {}
  }

  function setRememberMe(remember) {
    try {
      global.sessionStorage.removeItem(REMEMBER_SESSION_KEY); // legacy flag from older builds
      global.localStorage.setItem(REMEMBER_SESSION_KEY, remember ? '1' : '0');
      migrateSupabaseAuthStorage(!!remember);
    } catch (_e) {}
  }

  function getRememberMe() {
    try { return global.localStorage.getItem(REMEMBER_SESSION_KEY) !== '0'; }
    catch (_e) { return true; }
  }

  var client = global.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: authStorage
    }
  });

  /*
   * One auth client per page. Several scripts (csp-social.js, profile and
   * achievement pages, search) used to create their own Supabase clients.
   * Each extra client ran its own token refresh against the same stored
   * session, so a refresh by one client could invalidate the refresh token
   * another client still held, and the user was logged out on the next page
   * load. Every later createClient() call for this project now returns this
   * shared client instead.
   */
  global.__cspSupabaseClient = client;
  (function shareSingleClient() {
    var rawCreateClient = global.supabase.createClient;
    if (rawCreateClient.__cspShared) return;
    var shared = function (url) {
      if (String(url || '').replace(/\/+$/, '') === SUPABASE_URL) return client;
      return rawCreateClient.apply(global.supabase, arguments);
    };
    shared.__cspShared = true;
    try { global.supabase.createClient = shared; } catch (_e) {}
    if (global.supabase.createClient !== shared) {
      // The UMD bundle may expose read-only getters; swap in a copy instead.
      var copy = {};
      for (var key in global.supabase) {
        try { copy[key] = global.supabase[key]; } catch (_e) {}
      }
      copy.createClient = shared;
      try { global.supabase = copy; } catch (_e) {}
    }
  })();

  /*
   * Compatibility guard for legacy static pages using select('*') or a
   * mutation followed by .select(). Capability secrets are deliberately not
   * selectable after the security migration, so wildcard requests must be
   * expanded to the public-safe columns before PostgREST receives them.
   * Explicit column lists are never rewritten.
   */
  (function protectBrowserQueries() {
    var rawFrom = client.from.bind(client);

    function safeRequestedColumns(relation, columns) {
      var safe = SAFE_RELATION_COLUMNS[relation];
      if (!safe) return columns;
      return !columns || String(columns).trim() === '*' ? safe : columns;
    }

    function protectReturningSelect(filter, relation) {
      if (!filter || typeof filter.select !== 'function') return filter;
      var rawReturningSelect = filter.select.bind(filter);
      filter.select = function (columns) {
        return rawReturningSelect(safeRequestedColumns(relation, columns));
      };
      return filter;
    }

    client.from = function (relation) {
      var builder = rawFrom(relation);
      if (!builder || !SAFE_RELATION_COLUMNS[relation]) return builder;

      if (typeof builder.select === 'function') {
        var rawSelect = builder.select.bind(builder);
        builder.select = function (columns, options) {
          return rawSelect(safeRequestedColumns(relation, columns), options);
        };
      }

      ['update', 'insert', 'upsert'].forEach(function (methodName) {
        if (typeof builder[methodName] !== 'function') return;
        var rawMutation = builder[methodName].bind(builder);
        builder[methodName] = function () {
          var filter = rawMutation.apply(null, arguments);
          return protectReturningSelect(filter, relation);
        };
      });

      return builder;
    };
  })();

  function signUp(email, password, captchaToken) {
    return client.auth.signUp({ email: email, password: password, options: captchaToken ? { captchaToken: captchaToken } : undefined });
  }

  function signIn(email, password, captchaToken) {
    return client.auth.signInWithPassword({ email: email, password: password, options: captchaToken ? { captchaToken: captchaToken } : undefined });
  }

  function sendPasswordReset(email, redirectTo, captchaToken) {
    var opts = { redirectTo: redirectTo || (global.location.origin + '/obnova-hesla/') };
    if (captchaToken) opts.captchaToken = captchaToken;
    return client.auth.resetPasswordForEmail(email, opts);
  }

  function updatePassword(password) {
    return client.auth.updateUser({ password: password });
  }

  function signInWithGoogle(redirectTo) {
    return client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: redirectTo || (global.location.origin + '/profil/') }
    });
  }

  function signOut() {
    return client.auth.signOut();
  }

  function getSession() {
    return client.auth.getSession();
  }

  async function getCurrentProfile(knownUser) {
    var user;
    if (knownUser && knownUser.id) {
      user = knownUser;
    } else {
      var sessionResult = await client.auth.getSession();
      var session = sessionResult.data && sessionResult.data.session;
      if (!session) return { data: null, error: null };
      user = session.user;
    }

    /*
     * Preferred path after the 2026-09-16 hardening migration. It returns
     * private data only for auth.uid(). A short fallback keeps deployments
     * backwards-compatible while the DB migration and static release cross.
     */
    var privateResult = await client.rpc('get_my_profile_private');
    if (!privateResult.error) {
      var privateRow = Array.isArray(privateResult.data) ? (privateResult.data[0] || null) : privateResult.data;
      if (privateRow && !privateRow.email && user && user.email) privateRow.email = user.email;
      return { data: privateRow, error: null };
    }

    var code = String(privateResult.error.code || '');
    var message = String(privateResult.error.message || '').toLowerCase();
    var migrationMissing = code === 'PGRST202' || message.indexOf('get_my_profile_private') !== -1;
    if (!migrationMissing) return privateResult;

    var legacyResult = await rawOwnProfileLookup(user.id);
    if (legacyResult.data && !legacyResult.data.email && user.email) legacyResult.data.email = user.email;
    return legacyResult;
  }

  function rawOwnProfileLookup(userId) {
    return client
      .from('profiles')
      .select(PUBLIC_PROFILE_COLUMNS)
      .eq('id', userId)
      .single();
  }

  function friendlyError(error) {
    if (!error || !error.message) return 'Nastala neočakávaná chyba. Skús to znova.';
    var msg = error.message;
    var lower = msg.toLowerCase();
    if (lower.indexOf('invalid login credentials') !== -1) return 'Nesprávny e-mail alebo heslo.';
    if (lower.indexOf('email not confirmed') !== -1) return 'E-mail nie je potvrdený. Skontroluj svoju schránku.';
    if (lower.indexOf('already registered') !== -1 || lower.indexOf('already exists') !== -1 || lower.indexOf('user already registered') !== -1) return 'Tento e-mail je už registrovaný.';
    if (lower.indexOf('rate limit') !== -1) return 'Príliš veľa pokusov. Skús to o chvíľu znova.';
    if (lower.indexOf('captcha') !== -1) return 'Overenie „nie som robot“ zlyhalo alebo vypršalo. Potvrď ho znova.';
    if (lower.indexOf('password') !== -1 && lower.indexOf('least') !== -1) return msg;
    return msg;
  }

  function isDuplicateSignup(data) {
    return !!(data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0);
  }

  function withTimeout(promise, ms, label) {
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        setTimeout(function () {
          reject(new Error((label || 'operation') + ' timed out after ' + ms + 'ms'));
        }, ms);
      })
    ]);
  }

  global.cspAuth = {
    client: client,
    signUp: signUp,
    signIn: signIn,
    signInWithGoogle: signInWithGoogle,
    sendPasswordReset: sendPasswordReset,
    updatePassword: updatePassword,
    signOut: signOut,
    getSession: getSession,
    setRememberMe: setRememberMe,
    getRememberMe: getRememberMe,
    getCurrentProfile: getCurrentProfile,
    friendlyError: friendlyError,
    isDuplicateSignup: isDuplicateSignup,
    withTimeout: withTimeout
  };

  var achievementScript = global.document.createElement('script');
  achievementScript.src = '/assets/csp-achievement-unlock.js?v=20260915-1';
  achievementScript.defer = true;
  achievementScript.onload = function () {
    if (global.cspAchievementUnlock) global.cspAchievementUnlock.bind(client);
  };
  global.document.head.appendChild(achievementScript);

  if (/^\/turnament\/?$/.test(global.location.pathname)) {
    var completedTournamentLayoutScript = global.document.createElement('script');
    completedTournamentLayoutScript.src = '/assets/csp-tournament-completed-layout.js?v=20260915-1';
    completedTournamentLayoutScript.defer = true;
    global.document.head.appendChild(completedTournamentLayoutScript);
  }

  if (/^\/scoreboard\/?$/.test(global.location.pathname)) {
    var dartsFormatScript = global.document.createElement('script');
    dartsFormatScript.src = '/assets/csp-darts-format.js?v=20260915-2';
    dartsFormatScript.defer = true;
    global.document.head.appendChild(dartsFormatScript);

    var dartsAchievementScript = global.document.createElement('script');
    dartsAchievementScript.src = '/assets/csp-darts-achievements.js?v=20260915-1';
    dartsAchievementScript.defer = true;
    global.document.head.appendChild(dartsAchievementScript);
  }

  if (global.Capacitor && global.Capacitor.isNativePlatform && global.Capacitor.isNativePlatform()) {
    var nativePushScript = global.document.createElement('script');
    nativePushScript.src = '/assets/csp-native-push.js?v=20260924-push-2';
    nativePushScript.defer = true;
    global.document.head.appendChild(nativePushScript);
  }
})(window);
