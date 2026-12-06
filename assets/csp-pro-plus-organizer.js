/*!
 * csp-pro-plus-organizer.js — organizer panel on the PRO+ profile:
 * own tournaments, leagues and series with quick-create actions.
 */
"use strict";
(function () {
  const $ = id => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const publicId = query.get("view") === "public" ? query.get("id") : null;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function fmtDate(v) {
    if (!v) return "";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("sk-SK", { day: "numeric", month: "numeric", year: "numeric" }).format(d);
  }
  const STATUS = {
    active: ["Naživo", "live"], draft: ["Príprava", "draft"], completed: ["Ukončený", ""],
    archived: ["Archív", ""], published: ["Zverejnená", "live"]
  };
  function pill(status) {
    const [label, cls] = STATUS[status] || [status || "", ""];
    return el("span", "org-pill" + (cls ? " " + cls : ""), label);
  }
  function row(href, title, sub, status) {
    const a = el("a", "org-row");
    a.href = href;
    const copy = el("span");
    copy.append(el("b", "", title || "Bez názvu"), el("small", "", sub));
    a.append(copy, pill(status));
    return a;
  }
  function empty(root, html) {
    const d = el("div", "org-empty");
    d.innerHTML = html;
    root.replaceChildren(d);
  }

  async function waitForClient() {
    for (let i = 0; i < 40; i++) {
      if (window.cspAuth && window.cspAuth.client) return window.cspAuth.client;
      await new Promise(r => setTimeout(r, 100));
    }
    return null;
  }

  async function load() {
    const tRoot = $("orgTournaments"), sRoot = $("orgSeries");
    if (!tRoot || !sRoot) return;
    const client = await waitForClient();
    if (!client) { empty(tRoot, "Turnaje sa nepodarilo načítať."); empty(sRoot, ""); return; }

    let ownerId = publicId;
    if (!ownerId) {
      const { data } = await client.auth.getUser();
      ownerId = data && data.user && data.user.id;
    }
    if (!ownerId) return;

    let tq = client.from("tournaments")
      .select("id,name,status,date,venue,city,started_at,completed_at,created_at")
      .eq("owner_id", ownerId).neq("status", "archived")
      .order("created_at", { ascending: false }).limit(40);
    let lq = client.from("leagues").select("id,name,season_name,status,starts_on").eq("owner_id", ownerId).order("created_at", { ascending: false }).limit(10);
    let sq = client.from("event_series").select("id,title,status,total_rounds,created_at").eq("owner_id", ownerId).order("created_at", { ascending: false }).limit(10);
    if (publicId) { tq = tq.in("status", ["active", "completed"]); lq = lq.neq("status", "draft"); }

    const [tRes, lRes, sRes] = await Promise.all([tq, lq, sq]);

    // Tournaments
    const tournaments = tRes.error ? [] : (tRes.data || []);
    if (tRes.error) console.warn("[organizer] tournaments", tRes.error);
    const rank = { active: 0, draft: 1, completed: 2 };
    tournaments.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) ||
      new Date(b.completed_at || b.started_at || b.created_at) - new Date(a.completed_at || a.started_at || a.created_at));
    const count = s => tournaments.filter(t => t.status === s).length;
    if ($("orgLive")) $("orgLive").textContent = count("active");
    if ($("orgDraft")) $("orgDraft").textContent = count("draft");
    if ($("orgDone")) $("orgDone").textContent = count("completed");

    if (!tournaments.length) {
      empty(tRoot, publicId ? "Zatiaľ žiadne verejné turnaje." : 'Zatiaľ nemáš žiadny turnaj. <a href="/turnament/">Vytvor prvý →</a>');
    } else {
      tRoot.replaceChildren(...tournaments.slice(0, 6).map(t => {
        const where = [t.venue, t.city].filter(Boolean).join(", ");
        const sub = [fmtDate(t.date || t.started_at || t.created_at), where].filter(Boolean).join(" · ");
        return row(`/turnament/?id=${encodeURIComponent(t.id)}`, t.name, sub, t.status);
      }));
    }

    // Leagues + series
    const leagues = lRes.error ? [] : (lRes.data || []);
    const series = sRes.error ? [] : (sRes.data || []);
    if (lRes.error) console.warn("[organizer] leagues", lRes.error);
    if (sRes.error) console.warn("[organizer] series", sRes.error);
    if ($("orgLeagues")) $("orgLeagues").textContent = leagues.length + series.length;
    const items = [
      ...series.map(s => row(`/seria/?id=${encodeURIComponent(s.id)}`, s.title, `Séria${s.total_rounds ? " · " + s.total_rounds + " kôl" : ""}`, s.status)),
      ...leagues.map(l => row(`/ligy/?id=${encodeURIComponent(l.id)}`, l.name, ["Liga", l.season_name, fmtDate(l.starts_on)].filter(Boolean).join(" · "), l.status))
    ].slice(0, 5);
    if (!items.length) empty(sRoot, publicId ? "Zatiaľ žiadne ligy ani série." : 'Zatiaľ žiadna liga ani séria. <a href="/ligy/">Založ ligu →</a>');
    else sRoot.replaceChildren(...items);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load);
  else load();
})();
