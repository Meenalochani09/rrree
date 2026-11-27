/* ResQLink live layer
   - event-sourced shared data (Supabase REST when configured, otherwise this-browser demo mode)
   - citizen report page, officer approval with nearest-volunteer assignment, volunteer field app
   - escalation timers, roles, Leaflet map, NGO commitments, honest SitRep numbers, offline shell */
(function () {
  const W = window;
  const CFGU = W.RESQ_CONFIG || {};
  const CFG = Object.assign({ SUPABASE_URL: '', SUPABASE_KEY: '', ESCALATE_MIN: 3, ACCEPT_MIN: 3 }, CFGU);
  CFG.PINS = Object.assign({ officer: '1234', volunteer: '1234', ngo: '1234' }, CFGU.PINS || {});
  const REMOTE = !!(CFG.SUPABASE_URL && CFG.SUPABASE_KEY);
  const CID = 'c' + Math.random().toString(36).slice(2, 9);
  const EVK = 'resq_events_v1', OBK = 'resq_evt_outbox', MYK = 'resq_my_cases';
  const J = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const hhmm = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const ACTIVE = ['Assigned', 'Accepted', 'Reached'];
  const UNASSIGNED = ['New', 'Suggested', 'Rejected', 'Cannot Reach'];

  /* ================= ROLE ================= */
  let ROLE = { role: 'none', name: '' };
  const ROUTES = {
    officer: ['dashboard', 'case', 'sim', 'ngo', 'checkin', 'silent', 'report', 'volunteer', 'audit', 'why'],
    volunteer: ['volunteer'], ngo: ['ngo'], citizen: ['citizen'], none: []
  };
  const HOME = { officer: 'dashboard', volunteer: 'volunteer', ngo: 'ngo', citizen: 'citizen', none: 'dashboard' };
  W.isLoggedOut = () => ROLE.role === 'none';
  W.navAllowed = r => (ROUTES[ROLE.role] || []).includes(r);

  /* ================= EVENT STORE ================= */
  let EVENTS = [], RTS = 0, OB = J.get(OBK, []), READY = false;
  const SEEN = new Set(), PEND = {}, OFFV = {}, CLEV = [];
  const findCase = id => C.find(c => c.id === id);

  function hydrate(p) {
    const c = Object.assign({ tags: [], why: [], pos: [], neg: [], dup: null, w: 0, stage: 3, st: 'New', n: 1, tr: 60, cf: 70, ta: '', en: '', km: '', resp: '' }, p);
    c.cf = c.cf || Math.round(30 + c.tr * .65);
    return c;
  }
  function applyEvent(e, quiet) {
    if (!e || !e.id || SEEN.has(e.id)) return false;
    SEEN.add(e.id); EVENTS.push(e);
    switch (e.type) {
      case 'new': {
        if (!findCase(e.caseId)) {
          const c = hydrate(e.patch); c._ts = e.ts; C.push(c);
          (PEND[e.caseId] || []).sort((a, b) => a.ts - b.ts).forEach(p => { if ((c._ts || 0) <= p.ts) { Object.assign(c, p.patch); c._ts = p.ts; } });
          delete PEND[e.caseId];
          if (!quiet && e.cid !== CID && ROLE.role === 'officer') { toast('🚨 New report ' + c.id + ' · ' + c.loc + ', ' + c.district); beep(); }
        }
        break;
      }
      case 'patch': {
        const c = findCase(e.caseId);
        if (c) {
          if ((c._ts || 0) <= e.ts) {
            const pv = c.vol, ps = c.st;
            Object.assign(c, e.patch); c._ts = e.ts;
            if (!quiet && e.cid !== CID) onChange(c, pv, ps);
          }
        } else (PEND[e.caseId] = PEND[e.caseId] || []).push(e);
        break;
      }
      case 'claim': case 'claimstage': CLEV.push(e); rebuildNgo(); break;
      case 'vol': OFFV[e.volId] = !!e.off; break;
      case 'aud': if (e.cid !== CID && e.row) AUD.unshift(e.row); break;
    }
    return true;
  }
  function onChange(c, pv, ps) {
    if (ROLE.role === 'volunteer' && c.vol === ROLE.volId && pv !== c.vol) { toast('🚨 New task assigned: ' + c.id + ' · ' + c.loc); beep(); try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {} }
    if (ROLE.role === 'officer') {
      if (c.st === 'Cannot Reach' && ps !== 'Cannot Reach') { toast('⛔ ' + c.id + ': volunteer cannot reach — reassign'); beep(); }
      else if (c.st === 'Resolved' && ps !== 'Resolved') toast('✔ ' + c.id + ' resolved by field volunteer');
      else if (c.st === 'Accepted' && ps !== 'Accepted') toast('✔ ' + c.id + ' accepted by ' + c.resp);
    }
  }
  function saveCache() { J.set(EVK, EVENTS.slice(-4000)); }
  function emit(e) {
    e.id = 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    e.ts = Date.now(); e.cid = CID; e.by = ROLE.name || ROLE.role;
    applyEvent(e); saveCache(); pushRemote(e); uiChanged();
    return e;
  }
  W.resqEmit = emit;

  /* ---- remote (Supabase REST) ---- */
  const hdr = () => ({ apikey: CFG.SUPABASE_KEY, Authorization: 'Bearer ' + CFG.SUPABASE_KEY, 'Content-Type': 'application/json' });
  async function sbPost(e) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(CFG.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/events', { method: 'POST', headers: Object.assign(hdr(), { Prefer: 'return=minimal' }), body: JSON.stringify({ id: e.id, ts: e.ts, data: e }), signal: ctl.signal });
      if (!r.ok && r.status !== 409) throw new Error('HTTP ' + r.status);
    } finally { clearTimeout(t); }
  }
  async function pushRemote(e) {
    if (!REMOTE) return;
    try { await sbPost(e); setNet(true); } catch (err) { OB.push(e); J.set(OBK, OB); setNet(false); }
  }
  async function flushOB() {
    if (!REMOTE || !OB.length) return;
    while (OB.length) { try { await sbPost(OB[0]); OB.shift(); J.set(OBK, OB); } catch (e) { setNet(false); return; } }
    setNet(true);
  }
  let pulling = false;
  async function pull() {
    if (!REMOTE || pulling) return; pulling = true;
    try {
      const r = await fetch(CFG.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/events?select=data,ts&ts=gte.' + RTS + '&order=ts.asc&limit=1000', { headers: hdr() });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rows = await r.json(); let n = 0;
      rows.forEach(x => { RTS = Math.max(RTS, x.ts); if (applyEvent(x.data, !READY)) n++; });
      if (n) { saveCache(); uiChanged(); }
      setNet(true);
    } catch (e) { setNet(false); } finally { pulling = false; }
  }
  let NETOK = true;
  function setNet(ok) {
    if (ok !== undefined) NETOK = ok; ok = NETOK;
    const el = document.getElementById('net'); if (!el) return;
    if (!REMOTE) { el.className = 'tg Suggested'; el.textContent = '● Demo mode · this browser only'; el.title = 'Add Supabase keys in config.js to share data between devices'; return; }
    el.className = 'tg ' + (ok ? 'Assigned' : 'Suggested');
    el.textContent = ok ? '● Live · shared cloud' + (OB.length ? ' (' + OB.length + ' queued)' : '') : '● Offline · ' + OB.length + ' change(s) saved on device';
    el.title = ok ? 'Synced with the shared database' : 'Changes are kept on this device and will sync automatically';
  }
  addEventListener('storage', ev => {
    if (ev.key !== EVK || !ev.newValue) return;
    try { let n = 0; JSON.parse(ev.newValue).sort((a, b) => a.ts - b.ts).forEach(e => { if (applyEvent(e)) n++; }); if (n) uiChanged(); } catch (e) {}
  });
  addEventListener('online', () => { flushOB(); pull(); });
  let AC = null;
  function beep() { try { AC = AC || new (W.AudioContext || W.webkitAudioContext)(); const o = AC.createOscillator(), g = AC.createGain(); o.connect(g); g.connect(AC.destination); o.frequency.value = 880; g.gain.value = .05; o.start(); o.stop(AC.currentTime + .15); } catch (e) {} }

  /* ---- UI refresh (never while someone is typing) ---- */
  const AUTO = ['dashboard', 'case', 'volunteer', 'report', 'audit', 'ngo', 'checkin'];
  let ut = 0;
  function uiChanged() {
    clearTimeout(ut);
    ut = setTimeout(() => {
      updateTrackers(); setNet();
      const a = document.activeElement;
      const typing = a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && document.getElementById('app').contains(a);
      if (!AUTO.includes(S.cur) || typing || document.getElementById('modal')) return;
      render();
    }, 250);
  }

  /* ================= VOLUNTEERS & ASSIGNMENT ================= */
  const FIRST = ['Karthik', 'Priya', 'Ravi', 'Meena', 'Suresh', 'Anitha', 'Murugan', 'Lakshmi', 'Vijay', 'Divya', 'Selvam', 'Kavya', 'Arun', 'Nithya', 'Prakash'];
  const SKS = [['rescue', 'shelter'], ['medical', 'shelter'], ['food', 'water'], ['water', 'rescue'], ['rescue', 'medical']];
  const NEEDSK = { rescue: ['rescue'], medical: ['medical'], shelter: ['shelter', 'rescue'], food: ['food', 'water'], water: ['water', 'food'] };
  const VOLS = [];
  (function () {
    const sd = i => { const x = Math.sin(i * 9973) * 10000; return x - Math.floor(x); };
    let i = 0;
    Object.entries(DISTRICT_GEO).forEach(([d, g]) => {
      const n = d === 'Chennai' ? 8 : 3;
      for (let k = 0; k < n; k++, i++) VOLS.push({ id: 'V-' + String(100 + i), name: FIRST[i % FIRST.length] + ' ' + String.fromCharCode(65 + (i * 7) % 26), district: d, lat: g[0] + (sd(i) - .5) * .2, lon: g[1] + (sd(i + 500) - .5) * .2, skills: SKS[i % SKS.length] });
    });
  })();
  const volById = id => VOLS.find(v => v.id === id);
  const hav = (a, b, c, d) => { const r = x => x * Math.PI / 180, dl = r(c - a), dn = r(d - b), h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dn / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
  const skillOk = (v, need) => (NEEDSK[need] || ['rescue']).some(s => v.skills.includes(s));
  const busySet = () => new Set(C.filter(c => c.vol && ACTIVE.includes(c.st)).map(c => c.vol));
  function suggest(c, busy, excl) {
    let best = null;
    for (const v of VOLS) {
      if (busy.has(v.id) || OFFV[v.id] || (excl && excl.includes(v.id))) continue;
      const d = hav(c.lat, c.lon, v.lat, v.lon), m = skillOk(v, c.t), key = (m ? 0 : 40) + d;
      if (!best || key < best.key) best = { v, d, key, match: m };
    }
    return best;
  }
  function nearest(c, n) {
    const busy = busySet(), ex = c.excl || [];
    return VOLS.filter(v => !busy.has(v.id) && !OFFV[v.id] && !ex.includes(v.id)).map(v => ({ v, d: hav(c.lat, c.lon, v.lat, v.lon), m: skillOk(v, c.t) })).sort((a, b) => (a.m ? 0 : 40) + a.d - ((b.m ? 0 : 40) + b.d)).slice(0, n);
  }
  const vLabel = v => v.name + ' · ' + v.skills[0];
  function escOf(c) {
    if (!c.live) return c.st === 'Cannot Reach' ? 'blocked' : '';
    const now = Date.now();
    if (c.st === 'Cannot Reach') return 'blocked';
    if ((c.st === 'New' || c.st === 'Suggested') && now - c.createdAt >= CFG.ESCALATE_MIN * 60000) return 'unreviewed';
    if (c.st === 'Assigned' && c.assignedAt && now - c.assignedAt >= CFG.ACCEPT_MIN * 60000) return 'noaccept';
    return '';
  }
  const ESCTXT = { unreviewed: 'no officer decision yet', noaccept: 'volunteer has not accepted', blocked: 'volunteer cannot reach — reassign' };
  W.caseOrder = (a, b) => {
    const rk = c => c.st === 'Resolved' ? 3 : escOf(c) ? 0 : (c.live && UNASSIGNED.includes(c.st)) ? 1 : 2;
    return rk(a) - rk(b) || b.s - a.s;
  };
  function refreshSuggestions() {
    const busy = busySet();
    C.forEach(c => {
      if (UNASSIGNED.includes(c.st)) {
        const s = suggest(c, busy, c.excl || []);
        if (s) { c._sv = s.v.id; c.resp = vLabel(s.v); c.km = s.d.toFixed(1); } else { c._sv = null; c.resp = 'No free volunteer nearby'; c.km = '–'; }
      } else if (c.vol && volById(c.vol)) {
        const v = volById(c.vol); c.resp = vLabel(v); c.km = hav(c.lat, c.lon, v.lat, v.lon).toFixed(1);
      }
      if (c.live) {
        c.w = Math.max(0, Math.round((Date.now() - c.createdAt) / 60000));
        c.tags = (c.tags || []).filter(t => !/^Escalated/.test(t));
        const e = escOf(c); if (e && c.st !== 'Resolved') c.tags.push('Escalated · ' + ESCTXT[e]);
      }
    });
    S.open = C.filter(c => c.st !== 'Resolved').length;
    S.await = C.filter(c => c.st === 'New' || c.st === 'Suggested').length;
  }

  /* ================= OFFICER ACTIONS ================= */
  W.aud = function (a, d, w) {
    const row = [hhmm(), w || (ROLE.role === 'volunteer' ? 'Volunteer ' + ROLE.name : ROLE.role === 'ngo' ? ROLE.name : 'Officer Dispatcher'), a, d];
    AUD.unshift(row);
    if (READY) emit({ type: 'aud', row });
  };
  function assignTo(c, v, d, verb) {
    emit({ type: 'patch', caseId: c.id, patch: { st: 'Assigned', stage: 5, vol: v.id, resp: vLabel(v), km: d.toFixed(1), assignedAt: Date.now() } });
    aud(verb || 'Approved Dispatch', c.id + ' → ' + vLabel(v) + ' (' + d.toFixed(1) + ' km)');
    toast('✔ ' + c.id + ' dispatched: ' + vLabel(v) + ' · ' + d.toFixed(1) + ' km');
  }
  W.act = function (a) {
    const c = cur(); if (!c) return;
    if (a === 'ok') {
      if (ACTIVE.includes(c.st)) return toast('Already assigned to ' + c.resp);
      if (c.st === 'Resolved') return toast('Case already resolved');
      const s = suggest(c, busySet(), c.excl || []);
      if (!s) return toast('⚠ No free volunteer available — case stays in queue');
      assignTo(c, s.v, s.d);
    } else if (a === 'no') {
      emit({ type: 'patch', caseId: c.id, patch: { st: 'Rejected' } }); aud('Rejected AI suggestion', c.id); toast('Suggestion rejected; case kept in queue');
    } else if (a === 'edit') openAlloc(c.id);
    else if (a === 'done') { emit({ type: 'patch', caseId: c.id, patch: { st: 'Resolved', stage: 6, resolvedAt: Date.now() } }); aud('Case Resolved', c.id); toast(c.id + ' confirmed resolved'); }
    render();
  };
  function openAlloc(id) {
    const c = findCase(id); if (!c) return; closeModal();
    const list = nearest(c, 8), d = document.createElement('div'); d.className = 'modal-bg'; d.id = 'modal';
    d.onclick = e => { if (e.target === d) closeModal(); };
    d.innerHTML = '<div class="modal"><h2>✎ Choose volunteer</h2><div class="mu" style="font-size:12px">Nearest free volunteers for <b>' + esc(c.id) + '</b> (' + esc(c.loc) + ')</div><div style="margin-top:10px">' +
      (list.length ? list.map(x => '<div class="volrow" onclick="pickVol(\'' + c.id + '\',\'' + x.v.id + '\')"><b>' + esc(x.v.name) + '</b> <span class="mu">· ' + esc(x.v.district) + '</span><div class="mu" style="font-size:12px">' + x.v.skills.join(', ') + ' · ' + x.d.toFixed(1) + ' km ' + (x.m ? '<span style="color:var(--low)">✔ skill match</span>' : '<span style="color:var(--high)">no skill match</span>') + '</div></div>').join('') : '<div class="mu">No free volunteers.</div>') +
      '</div><div class="row" style="margin-top:12px"><button class="btn" onclick="closeModal()">Cancel</button></div></div>';
    document.body.appendChild(d);
  }
  W.pickVol = function (cid, vid) { const c = findCase(cid), v = volById(vid); closeModal(); if (!c || !v) return; assignTo(c, v, hav(c.lat, c.lon, v.lat, v.lon), 'Edited responder'); render(); };
  W.vAct = function (cid, st) {
    const c = findCase(cid); if (!c) return;
    let patch, msg;
    if (st === 'acc') { patch = { st: 'Accepted', acceptedAt: Date.now() }; msg = 'Task accepted'; }
    else if (st === 'rch') { patch = { st: 'Reached', reachedAt: Date.now() }; msg = 'Marked reached'; }
    else if (st === 'done') { patch = { st: 'Resolved', stage: 6, resolvedAt: Date.now() }; msg = 'Resolved — well done'; }
    else { patch = { st: 'Cannot Reach', stage: 4, excl: (c.excl || []).concat(c.vol ? [c.vol] : []), vol: null }; msg = 'Control room alerted: route blocked'; }
    emit({ type: 'patch', caseId: cid, patch });
    aud('Field responder: ' + patch.st, cid, 'Volunteer ' + (ROLE.name || ''));
    toast('✔ ' + msg); render();
  };
  W.tsetCase = (id, st) => W.vAct(id, st);
  W.broadcastSyncEvent = function () {}; W.pushSync = async () => true; W.flushOutbox = async () => {}; W.fileReport = async () => {};

  /* ================= CREATE / DEDUPE CASES ================= */
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9஀-௿]/g, '');
  W.findDup = function (o) {
    const l = norm(o.loc); if (!l || l.includes('pending')) return null;
    return C.find(c => c.st !== 'Resolved' && c.district === o.district && norm(c.loc) === l && c.t === o.need) || null;
  };
  function newId() { let id; do { id = 'RQ-' + (Math.floor(Math.random() * 9e5) + 1e5); } while (findCase(id)); return id; }
  W.createLiveCase = function (o) {
    const d = o.district || 'Chennai', need = o.need || 'rescue', dup = W.findDup({ district: d, loc: o.loc, need });
    const text = (o.text || '').trim();
    if (dup) {
      const n = (dup.dup ? dup.dup.length : 0) + 1;
      emit({ type: 'patch', caseId: dup.id, patch: { dup: (dup.dup || []).concat([[hhmm(), o.source || 'Report', text.slice(0, 80) || 'Same place, same need']]), tr: Math.min(99, (dup.tr || 60) + 5), s: Math.min(99, dup.s + 2), tags: (dup.tags || []).filter(t => !/^Merged/.test(t)).concat(['Merged x' + (n + 1)]) } });
      aud('Merged duplicate report', dup.id + ' ← ' + (o.source || 'report'), 'ResQLink AI');
      return { id: dup.id, merged: true };
    }
    const geo = DISTRICT_GEO[d] || [13.0827, 80.2707];
    let h = 0; String(o.loc || '').split('').forEach(ch => h = (h * 31 + ch.charCodeAt(0)) >>> 0);
    const hasGeo = o.lat != null && o.lon != null && !isNaN(o.lat);
    const lat = hasGeo ? +o.lat : geo[0] + (((h % 1000) / 1000) - .5) * .08, lon = hasGeo ? +o.lon : geo[1] + ((((h >> 10) % 1000) / 1000) - .5) * .08;
    const base = { rescue: 45, medical: 42, shelter: 30, food: 25, water: 27 }[need] || 30, nn = Math.max(1, +o.n || 1), vul = (o.vul || []).length;
    const score = o.score != null ? o.score : Math.min(99, base + (o.life ? 25 : 0) + (vul ? 20 : 0) + (o.lowBattery ? 15 : 0) + Math.min(nn, 10));
    const tr = o.tr != null ? o.tr : Math.min(95, 55 + (o.phone ? 10 : 0) + (hasGeo ? 15 : 0) + (text.length > 25 ? 5 : 0));
    const id = newId();
    const why = [['Need type: ' + T[need][1], base]].concat(o.life ? [['Immediate life threat', 25]] : [], vul ? [['Vulnerable person present', 20]] : [], o.lowBattery ? [['Last-gasp signal (low battery)', 15]] : [], [['People affected', Math.min(nn, 10)]]);
    const c = {
      id, district: d, s: score, t: need, loc: o.loc || 'Location pending verification', lat, lon, n: nn, tr, cf: o.cf || Math.round(30 + tr * .65),
      sum: (text || T[need][1] + ' needed · ' + nn + ' people · ' + o.loc).slice(0, 110), ta: text || '(no message)', en: text || '(no message)',
      tags: ['LIVE REPORT'].concat(vul ? ['Vulnerable'] : []), st: 'New', stage: 3, w: 0, resp: '', km: '', why,
      pos: [hasGeo ? 'GPS location shared by sender (+15)' : 'Locality given by sender', o.phone ? 'Callback number provided (+10)' : 'No callback number'],
      neg: ['Single report — not yet corroborated'].concat(hasGeo ? [] : ['Pin is a district-level approximation: verify location']),
      demoSource: o.source || 'Citizen report', live: true, createdAt: Date.now(), phone: o.phone || '', reporter: o.name || ''
    };
    emit({ type: 'new', caseId: id, patch: c });
    aud('Citizen report ingested', id + ' · ' + c.loc + ', ' + d + ' · score ' + score, 'ResQLink AI');
    return { id, merged: false };
  };

  /* ================= CITIZEN PAGE ================= */
  const CZ = { need: 'rescue', geo: null };
  const NEEDS = [['rescue', '🆘', 'Rescue', 'மீட்பு'], ['medical', '⚕️', 'Medical', 'மருத்துவம்'], ['shelter', '🏠', 'Shelter', 'தங்குமிடம்'], ['food', '🍚', 'Food', 'உணவு'], ['water', '💧', 'Water', 'குடிநீர்']];
  const STEPS = ['Received', 'Volunteer assigned', 'On the way', 'Volunteer at location', 'Resolved'];
  function stepOf(c) {
    if (!c) return -1;
    if (c.st === 'Resolved') return 4; if (c.st === 'Reached') return 3; if (c.st === 'Accepted') return 2; if (c.st === 'Assigned') return 1; return 0;
  }
  function trackerCard(id) {
    const c = findCase(id);
    if (!c) return '<div class="card trk"><b>' + esc(id) + '</b><div class="mu">Saved on this device — syncing to the control room…</div></div>';
    const st = stepOf(c); let msg;
    if (c.st === 'Resolved') msg = '✔ This request has been marked resolved.';
    else if (c.st === 'Cannot Reach') msg = 'Re-routing — we are finding another volunteer.';
    else if (c.st === 'Rejected') msg = 'Under further verification by the control room.';
    else if (c.st === 'Reached') msg = 'Volunteer ' + esc((volById(c.vol) || {}).name || '') + ' is at your location.';
    else if (c.st === 'Accepted') msg = 'Volunteer ' + esc((volById(c.vol) || {}).name || '') + ' is on the way · about ' + Math.max(3, Math.round(parseFloat(c.km) * 4 || 10)) + ' min.';
    else if (c.st === 'Assigned') msg = 'A volunteer has been assigned and has been notified.';
    else msg = 'Report received. A control-room officer is reviewing it' + (escOf(c) === 'unreviewed' ? ' — escalated for faster review.' : '.');
    return '<div class="card trk"><div class="row"><b style="font-size:16px">' + esc(c.id) + '</b><span class="tg ' + esc(c.st.split(' ')[0]) + '">' + esc(c.st) + '</span><span class="sp"></span><span class="mu" style="font-size:12px">' + esc(c.loc) + ', ' + esc(c.district) + '</span></div>' +
      '<div class="tsteps">' + STEPS.map((s, i) => '<div class="' + (i <= st ? 'on' : '') + '"><i></i>' + s + '</div>').join('') + '</div><div style="margin-top:6px">' + msg + '</div></div>';
  }
  function updateTrackers() { const el = document.getElementById('trk'); if (el) el.innerHTML = J.get(MYK, []).map(trackerCard).join('') || '<div class="mu">Reports you submit on this device will appear here with live status.</div>'; }
  R.citizen = function () {
    return '<div class="czwrap"><div class="czhero"><div class="badge-tn">Tamil Nadu Emergency Help · தமிழ்நாடு அவசர உதவி</div><h1>Request emergency help</h1><p>Tell us where you are and what you need. A control-room officer verifies it and sends the nearest volunteer. <b>If life is in immediate danger, call 112 now.</b></p></div>' +
      '<div class="card czform"><h3>What do you need? · என்ன உதவி தேவை?</h3><div class="needgrid" id="needgrid">' + NEEDS.map(n => '<button type="button" class="needbtn ' + (CZ.need === n[0] ? 'on' : '') + '" onclick="czNeed(\'' + n[0] + '\')"><span>' + n[1] + '</span>' + n[2] + '<small class="ta">' + n[3] + '</small></button>').join('') + '</div>' +
      '<div class="g2f"><div><label for="czD">District · மாவட்டம்</label><select id="czD">' + TN_DISTRICTS.map(d => '<option' + (d === 'Chennai' ? ' selected' : '') + '>' + d + '</option>').join('') + '</select></div>' +
      '<div><label for="czL">Locality / landmark · இடம்</label><input id="czL" placeholder="e.g. Velachery, near bus stand"></div></div>' +
      '<div class="g2f"><div><label for="czN">How many people? · எத்தனை பேர்</label><input id="czN" type="number" min="1" max="500" value="1"></div><div><label for="czP">Phone (optional) · தொலைபேசி</label><input id="czP" inputmode="tel" placeholder="10-digit mobile"></div></div>' +
      '<label>Anyone at higher risk?</label><div class="chkrow"><label><input type="checkbox" id="czV1"> Pregnant</label><label><input type="checkbox" id="czV2"> Elderly / bedridden</label><label><input type="checkbox" id="czV3"> Dialysis / oxygen</label><label><input type="checkbox" id="czV4"> Infant</label><label><input type="checkbox" id="czLife"> <b>Water rising / immediate danger</b></label></div>' +
      '<label for="czM">Message (Tamil or English) · செய்தி</label><textarea id="czM" rows="3" placeholder="Describe the situation…"></textarea>' +
      '<div class="row" style="margin-top:10px"><button type="button" class="btn" onclick="czGeo()" id="czGeoBtn">📍 Share my GPS location</button><span class="mu" id="czGeoSt" style="font-size:12px"></span></div>' +
      '<div id="czErr" class="loginErr"></div><button class="btn p big" style="margin-top:8px" onclick="czSubmit()">Send request ➔</button>' +
      '<div class="mu" style="font-size:11px;margin-top:8px">Prototype: do not use for real emergencies. Call 112 (national emergency) or 1070 / 1077 (state / district control room).</div></div>' +
      '<h3 style="margin-top:16px">Your requests · உங்கள் கோரிக்கைகள்</h3><div id="trk">' + (J.get(MYK, []).map(trackerCard).join('') || '<div class="mu">Reports you submit on this device will appear here with live status.</div>') + '</div></div>';
  };
  W.czNeed = k => { CZ.need = k; document.querySelectorAll('.needbtn').forEach((b, i) => b.classList.toggle('on', NEEDS[i][0] === k)); };
  W.czGeo = function () {
    const st = document.getElementById('czGeoSt');
    if (!navigator.geolocation) { st.textContent = 'GPS not available on this device.'; return; }
    st.textContent = 'Locating…';
    navigator.geolocation.getCurrentPosition(p => { CZ.geo = [p.coords.latitude, p.coords.longitude]; st.textContent = '✔ Location captured (' + p.coords.latitude.toFixed(4) + ', ' + p.coords.longitude.toFixed(4) + ')'; }, () => { st.textContent = 'Could not get location — please type the locality.'; }, { timeout: 8000 });
  };
  W.czSubmit = function () {
    const g = id => document.getElementById(id), err = m => g('czErr').textContent = m;
    const loc = g('czL').value.trim(), phone = g('czP').value.replace(/\D/g, ''), n = Math.floor(+g('czN').value);
    if (!loc) return err('Please enter your locality or landmark.');
    if (phone && phone.length !== 10) return err('Phone number must be 10 digits (or leave it empty).');
    if (!n || n < 1) return err('Enter how many people need help.');
    err('');
    const vul = ['czV1', 'czV2', 'czV3', 'czV4'].filter(i => g(i).checked).map(i => g(i).parentNode.textContent.trim());
    const r = W.createLiveCase({ district: g('czD').value, loc, need: CZ.need, n, vul, life: g('czLife').checked, text: g('czM').value, phone, lat: CZ.geo && CZ.geo[0], lon: CZ.geo && CZ.geo[1], source: 'Citizen web form' });
    const my = J.get(MYK, []).filter(x => x !== r.id); my.unshift(r.id); J.set(MYK, my.slice(0, 10));
    toast(r.merged ? '✔ Added to an existing nearby report: ' + r.id : '✔ Request sent. Your ID: ' + r.id);
    render();
  };

  /* ================= VOLUNTEER FIELD APP ================= */
  function viewVol() {
    if (ROLE.volId) return ROLE.volId;
    if (S.viewVol) return S.viewVol;
    const t = C.find(c => c.vol && ACTIVE.includes(c.st));
    return t ? t.vol : VOLS[0].id;
  }
  const vbtn = (cid, st, label, col, dis) => '<button ' + (dis ? 'disabled ' : '') + 'onclick="vAct(\'' + cid + '\',\'' + st + '\')" class="vb" style="' + col + '">' + label + '</button>';
  R.volunteer = function () {
    const vid = viewVol(), v = volById(vid) || VOLS[0];
    const mine = C.filter(c => c.vol === v.id && ACTIVE.includes(c.st)).sort((a, b) => b.s - a.s);
    const off = !!OFFV[v.id], act1 = mine[0], more = mine.slice(1);
    const sel = ROLE.role === 'officer' ? '<div class="row noprint" style="justify-content:center;margin-bottom:8px"><span class="mu" style="font-size:12px">Officer preview — view as:</span><select style="width:auto" onchange="S.viewVol=this.value;render()">' + VOLS.map(x => '<option value="' + x.id + '"' + (x.id === v.id ? ' selected' : '') + '>' + esc(x.name) + ' · ' + esc(x.district) + (C.some(c => c.vol === x.id && ACTIVE.includes(c.st)) ? ' ●' : '') + '</option>').join('') + '</select></div>' : '';
    let body;
    if (act1) {
      const c = act1, st = c.st;
      const banner = (c.why || []).some(w => /pregnan|infant/i.test(w[0])) ? '⚠ PREGNANT / INFANT' : (c.why || []).some(w => /dialysis|oxygen|bedridden/i.test(w[0])) ? '⚠ MEDICAL-CRITICAL' : c.s >= 80 ? '⚠ CRITICAL LIFE THREAT' : '';
      body = '<div class="vcard"><div class="row" style="justify-content:space-between"><span class="vpill">#' + esc(c.id) + ' • P-' + c.s + '</span><span class="vpill b">➤ ' + esc(c.km) + ' km</span></div>' +
        '<div class="vloc">' + esc(c.loc) + ', ' + esc(c.district) + '</div><div class="vmeta">👥 ~' + c.n + ' people &nbsp; ' + T[c.t][0] + ' ' + T[c.t][1] + '</div>' +
        (c.sum ? '<div class="mu" style="font-size:13px;margin-bottom:10px">' + esc(c.sum) + '</div>' : '') + (banner ? '<div class="vban">' + banner + '</div>' : '') +
        '<a class="vnav" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + c.lat + ',' + c.lon + '">➤ NAVIGATE</a>' +
        (c.phone ? '<a class="vnav alt" href="tel:' + esc(c.phone) + '">📞 CALL CITIZEN</a>' : '') +
        '<div class="mu" style="font-size:13px;font-weight:600;margin-top:8px">Status: <b style="color:#2dd4bf">' + esc(st) + '</b></div></div>' +
        '<div class="vgrid">' + vbtn(c.id, 'acc', '✔ ACCEPT', 'background:#134e4a;border-color:#14b8a6;color:#5eead4', st !== 'Assigned') + vbtn(c.id, 'rch', '📍 REACHED', 'background:#312e81;border-color:#6366f1;color:#c7d2fe', st === 'Assigned' || st === 'Reached') + vbtn(c.id, 'done', '✔ RESOLVED', 'background:#064e3b;border-color:#059669;color:#6ee7b7', st === 'Assigned') + vbtn(c.id, 'cant', '⛔ CANNOT REACH', 'background:#881337;border-color:#e11d48;color:#fecdd3', false) + '</div>' +
        (more.length ? '<div class="vcard" style="background:#11192e"><div class="vtiny">ALSO ASSIGNED TO YOU</div>' + more.map(m => '<div class="vmore"><b>#' + esc(m.id) + '</b> · ' + esc(m.loc) + ' · P-' + m.s + ' · ' + esc(m.st) + '</div>').join('') + '</div>' : '');
    } else {
      const near = C.filter(c => UNASSIGNED.includes(c.st) && hav(c.lat, c.lon, v.lat, v.lon) < 30).length;
      body = '<div class="vcard" style="text-align:center"><div style="font-size:42px">' + (off ? '😴' : '🟢') + '</div><h2 style="margin:6px 0">' + (off ? 'You are off duty' : 'Standing by') + '</h2><p class="mu" style="font-size:13px">' + (off ? 'The control room will not assign you tasks.' : 'No task yet. The control room assigns the nearest suitable volunteer — you will get an alert here.') + '</p><div class="mu" style="font-size:12px">' + near + ' open request(s) within 30 km of you · skills: ' + v.skills.join(', ') + '</div></div>';
    }
    return sel + '<div class="vapp"><div class="row" style="justify-content:space-between;margin-bottom:14px"><h2 style="margin:0;font-size:20px">ResQLink Field <span class="dot ' + (off ? 'off' : '') + '"></span></h2><button class="btn sm" onclick="toggleDuty(\'' + v.id + '\')">' + (off ? 'Go on duty' : 'Go off duty') + '</button></div><div class="mu" style="font-size:12px;margin:-8px 0 12px">' + esc(v.name) + ' · ' + esc(v.district) + ' · ' + esc(v.id) + '</div>' + body + '</div>';
  };
  W.toggleDuty = function (id) { const off = !OFFV[id]; emit({ type: 'vol', volId: id, off }); aud(off ? 'Volunteer off duty' : 'Volunteer on duty', id, 'Volunteer'); render(); };

  /* ================= NGO (shared via events) ================= */
  function rebuildNgo() {
    STOCK = JSON.parse(JSON.stringify(STOCK_DEFAULT)); CLAIMS = [];
    CLEV.slice().sort((a, b) => a.ts - b.ts).forEach(e => {
      if (e.type === 'claim') { const c = Object.assign({}, e.claim); CLAIMS.unshift(c); if (STOCK[c.idx]) STOCK[c.idx].committed += c.qty; }
      else { const c = CLAIMS.find(x => x.id === e.id); if (c) c.stage = e.stage; }
    });
  }
  W.confirmClaim = function (idx) {
    const s = STOCK[idx], left = s.needed - s.committed, g = id => document.getElementById(id), err = m => g('cErr').textContent = m;
    const org = g('cOrg').value.trim(), qty = Math.floor(+g('cQty').value);
    if (!org) return err('Please enter your organisation name.'); if (!qty || qty < 1) return err('Enter a quantity of at least 1.'); if (qty > left) return err('Only ' + left + ' ' + s.unit + ' still needed.');
    LS.set('resq_org', org);
    const c = { id: 'CLM-' + String(Date.now()).slice(-6), idx, org, item: s.item, ward: s.ward, qty, unit: s.unit, hub: s.hub, stage: 0, time: new Date().toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) };
    emit({ type: 'claim', claim: c });
    aud('NGO Stock Claimed', qty + ' ' + s.unit + ' of ' + s.item + ' committed for ' + s.ward + ' · ' + c.id, org);
    closeModal(); toast('✔ ' + qty + ' ' + s.unit + ' committed to ' + s.ward + '. Receipt ' + c.id + ' generated'); render();
  };
  W.advanceClaim = function (k) { const c = CLAIMS[k]; if (!c || c.stage >= 2) return; emit({ type: 'claimstage', id: c.id, stage: c.stage + 1 }); aud('Supply drop ' + CSTAGES[c.stage + 1], c.id + ' · ' + c.item + ' → ' + c.ward, c.org); toast(c.id + ': ' + CSTAGES[c.stage + 1]); render(); };
  W.resetDemo = function () {
    if (REMOTE) return toast('Shared data lives in your Supabase project — clear the "events" table there to reset.');
    if (!confirm('Reset ALL demo data in this browser (cases, claims, dispatches)?')) return;
    ['resq_events_v1', 'resq_stock', 'resq_claims', 'resq_households', MYK, OBK].forEach(k => { try { localStorage.removeItem(k); } catch (e) {} }); location.reload();
  };

  /* ================= SITREP (computed) ================= */
  W.repStats = function () {
    const open = C.filter(c => c.st !== 'Resolved'), byD = {};
    open.forEach(c => byD[c.district] = (byD[c.district] || 0) + 1);
    const Wd = Object.entries(byD).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const cols = { rescue: 'var(--crit)', medical: 'var(--high)', shelter: 'var(--med)', food: 'var(--low)', water: 'var(--blue)' };
    const N = Object.keys(cols).map(k => { const n = open.filter(c => c.t === k).length; return [T[k][1], open.length ? Math.round(n / open.length * 1000) / 10 : 0, cols[k], n]; });
    return { W: Wd.length ? Wd : [['—', 0]], N, total: C.length, live: C.filter(c => c.live).length, merged: C.reduce((a, c) => a + (c.dup ? c.dup.length : 0), 0), resolved: C.length - open.length, open: open.length };
  };

  /* ================= MAP (Leaflet with schematic fallback) ================= */
  const hex = s => s >= 80 ? '#f43f5e' : s >= 60 ? '#fb923c' : s >= 40 ? '#facc15' : '#10b981';
  const MAPD = {}, LM = {}, _svgSW = W.statewideMap, _svgMap = W.map;
  const lmDiv = (id, h) => '<div id="' + id + '" class="lmap" data-lmap="' + id + '" style="height:' + h + 'px"></div>';
  W.statewideMap = function (cases) {
    if (!W.L) return _svgSW(cases);
    MAPD['lm-dash'] = { cases };
    return '<div class="card"><div class="row"><b>Tamil Nadu live incident map</b><span class="sp"></span><span class="mu" style="font-size:11px">OpenStreetMap · ' + cases.length + ' incidents · 🚐 volunteers</span></div>' + lmDiv('lm-dash', 470) + '<div class="mu" style="font-size:11px;margin-top:6px">Synthetic scenarios use district-centre coordinates. Pulsing markers are live citizen reports.</div></div>';
  };
  W.map = function (o) {
    o = o || {};
    if (!W.L || !o.route) return _svgMap(o);
    MAPD['lm-case'] = { c: o.route };
    return lmDiv('lm-case', 300) + '<div class="mu" style="font-size:11px;margin-top:6px">Straight-line distance to the volunteer, not a road route.</div>';
  };
  const vIcon = () => L.divIcon({ html: '🚐', className: 'vemoji', iconSize: [24, 24] });
  function initMaps() {
    if (!W.L) return;
    document.querySelectorAll('[data-lmap]').forEach(el => {
      const id = el.dataset.lmap, d = MAPD[id]; if (!d) return;
      if (LM[id]) { try { LM[id].remove(); } catch (e) {} }
      let map; try { map = L.map(el, { preferCanvas: true }); } catch (e) { return; }
      LM[id] = map;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(map);
      if (id === 'lm-dash') {
        const pts = [], selc = cur();
        d.cases.forEach(c => {
          const idx = C.indexOf(c), sel = idx === S.sel, col = hex(c.s); pts.push([c.lat, c.lon]);
          const m = c.live && c.st !== 'Resolved'
            ? L.marker([c.lat, c.lon], { icon: L.divIcon({ html: '<div class="pulse" style="--c:' + col + '"></div>', className: '', iconSize: [18, 18] }) })
            : L.circleMarker([c.lat, c.lon], { radius: sel ? 11 : 6, color: sel ? '#fff' : '#08111f', weight: sel ? 3 : 1.5, fillColor: col, fillOpacity: .92 });
          m.addTo(map); m.bindTooltip(c.id + ' · ' + c.loc + ', ' + c.district + ' · P' + c.s + ' · ' + c.st); m.on('click', () => W.pick(idx));
        });
        if (selc) {
          L.circleMarker([selc.lat, selc.lon], { radius: 14, color: '#fff', weight: 3, fill: false }).addTo(map);
          const v = volById(selc.vol || selc._sv);
          if (v) { L.marker([v.lat, v.lon], { icon: vIcon() }).addTo(map).bindTooltip(vLabel(v)); L.polyline([[selc.lat, selc.lon], [v.lat, v.lon]], { color: '#06b6d4', weight: 3, dashArray: '6 6' }).addTo(map); }
        }
        const near = S.district !== 'ALL' ? VOLS.filter(v => v.district === S.district && !OFFV[v.id]) : [];
        near.forEach(v => L.marker([v.lat, v.lon], { icon: vIcon(), opacity: busySet().has(v.id) ? .45 : 1 }).addTo(map).bindTooltip(vLabel(v) + (busySet().has(v.id) ? ' (busy)' : ' (free)')));
        if (S.district !== S._lastD) { S.mapView = null; S._lastD = S.district; }
        if (S.mapView) map.setView(S.mapView.c, S.mapView.z);
        else if (S.district !== 'ALL' && pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 11 });
        else map.fitBounds([[8.0, 76.2], [13.6, 80.4]]);
        if (S._lastSel !== S.sel && selc) { map.panTo([selc.lat, selc.lon]); S._lastSel = S.sel; }
        map.on('moveend', () => { const c = map.getCenter(); S.mapView = { c: [c.lat, c.lng], z: map.getZoom() }; });
      } else if (id === 'lm-case') {
        const c = d.c, col = hex(c.s), pts = [[c.lat, c.lon]];
        L.circleMarker([c.lat, c.lon], { radius: 10, color: '#fff', weight: 2, fillColor: col, fillOpacity: .95 }).addTo(map).bindTooltip(c.id + ' · ' + c.loc);
        const v = volById(c.vol || c._sv);
        if (v) { pts.push([v.lat, v.lon]); L.marker([v.lat, v.lon], { icon: vIcon() }).addTo(map).bindTooltip(vLabel(v) + ' · ' + c.km + ' km'); L.polyline(pts, { color: '#06b6d4', weight: 3, dashArray: '6 6' }).addTo(map); }
        pts.length > 1 ? map.fitBounds(pts, { padding: [40, 40] }) : map.setView(pts[0], 13);
      }
      setTimeout(() => { try { map.invalidateSize(); } catch (e) {} }, 60);
    });
  }
  addEventListener('leaflet-ready', () => { try { render(); } catch (e) {} });

  /* ================= ALERT BAR & RENDER HOOKS ================= */
  const _dash = R.dashboard;
  R.dashboard = function () {
    let bar = '';
    if (ROLE.role === 'officer') {
      const esc2 = C.filter(c => c.st !== 'Resolved' && escOf(c)), fresh = C.filter(c => c.live && c.st === 'New').length;
      if (esc2.length) bar = '<div class="alertbar" onclick="pick(C.findIndex(c=>c.id===\'' + esc2[0].id + '\'))"><b>⏰ ' + esc2.length + ' live case(s) need attention</b> — ' + esc2.slice(0, 3).map(c => esc(c.id) + ' (' + ESCTXT[escOf(c)] + ')').join(' · ') + '</div>';
      else if (fresh) bar = '<div class="alertbar info"><b>🔴 ' + fresh + ' new citizen report(s)</b> awaiting your decision</div>';
    }
    return bar + _dash.call(R);
  };
  W.roleGuard = function () {
    if (!W.navAllowed(S.cur)) { S.cur = HOME[ROLE.role] || 'dashboard'; try { history.replaceState(null, '', '#' + S.cur); } catch (e) {} }
    refreshSuggestions();
  };
  W.afterRender = function () {
    initMaps(); updateTrackers(); setNet();
    const rb = document.getElementById('roleb');
    if (rb) rb.textContent = ({ officer: '🛡 Officer', volunteer: '🚐 Volunteer', ngo: '📦 NGO', citizen: '🆘 Citizen' }[ROLE.role] || '') + (ROLE.name && ROLE.role !== 'citizen' ? ' · ' + ROLE.name : '');
    const off = ROLE.role === 'officer';
    ['hbNgo', 'hbRep'].forEach(i => { const e = document.getElementById(i); if (e) e.style.display = off ? '' : 'none'; });
    const so = document.getElementById('signOutBtn'); if (so) { so.style.display = ROLE.role === 'none' ? 'none' : ''; so.textContent = ROLE.role === 'citizen' ? '← Back to sign in' : '⏻ Sign out'; }
    const nv = document.getElementById('nav'); if (nv) nv.style.display = (ROUTES[ROLE.role] || []).length < 2 ? 'none' : '';
    document.title = (S.await ? '(' + S.await + ') ' : '') + 'ResQLink · Tamil Nadu Emergency Response';
  };

  /* ================= LOGIN ================= */
  let LTAB = 'officer';
  function drawLogin() {
    const tabs = document.getElementById('roleTabs'), f = document.getElementById('loginFields'); if (!tabs) return;
    tabs.innerHTML = [['officer', '🛡 Officer'], ['volunteer', '🚐 Volunteer'], ['ngo', '📦 NGO']].map(t => '<button type="button" class="' + (LTAB === t[0] ? 'on' : '') + '" onclick="loginTab(\'' + t[0] + '\')">' + t[1] + '</button>').join('');
    const pin = '<label class="lbl">Demo PIN</label><input type="password" id="lgPin" placeholder="Demo PIN: ' + esc(CFG.PINS[LTAB]) + '" autocomplete="off" onkeydown="if(event.key===\'Enter\')doLogin()">';
    f.innerHTML = LTAB === 'officer' ? '<label class="lbl">Officer / dispatcher badge</label><input id="lgName" value="TN-STATE-CMD-01">' + pin
      : LTAB === 'volunteer' ? '<label class="lbl">Volunteer</label><select id="lgName">' + Object.keys(DISTRICT_GEO).map(d => '<optgroup label="' + d + '">' + VOLS.filter(v => v.district === d).map(v => '<option value="' + v.id + '">' + esc(v.name) + ' (' + v.id + ')</option>').join('') + '</optgroup>').join('') + '</select>' + pin
        : '<label class="lbl">Organisation</label><input id="lgName" placeholder="e.g. Red Cross Chennai" value="' + esc(LS.get('resq_org', '') || '') + '">' + pin;
    document.getElementById('loginErr').textContent = '';
  }
  W.loginTab = t => { LTAB = t; drawLogin(); };
  function setRole(r) {
    ROLE = r; try { sessionStorage.setItem('resq_role', JSON.stringify(r)); } catch (e) {}
    document.getElementById('loginOverlay').style.display = 'none';
  }
  W.doLogin = function () {
    const nm = document.getElementById('lgName').value.trim(), pin = document.getElementById('lgPin').value, err = document.getElementById('loginErr');
    if (!nm) return err.textContent = 'Please fill in the first field.';
    if (pin !== CFG.PINS[LTAB]) return err.textContent = 'Incorrect PIN.';
    if (LTAB === 'volunteer') { const v = volById(nm); setRole({ role: 'volunteer', name: v.name, volId: v.id }); }
    else setRole({ role: LTAB, name: nm });
    toast('Signed in as ' + ROLE.role);
    location.hash = HOME[ROLE.role]; render();
  };
  W.login = () => { LTAB = 'officer'; drawLogin(); };
  W.logout = function () {
    try { sessionStorage.removeItem('resq_role'); sessionStorage.removeItem('resq_auth'); } catch (e) {}
    ROLE = { role: 'none', name: '' }; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} document.getElementById('loginOverlay').style.display = 'grid'; LTAB = 'officer'; drawLogin(); render();
  };
  W.enterCitizen = function () { setRole({ role: 'citizen', name: '' }); location.hash = 'citizen'; render(); };

  /* ================= INIT ================= */
  try { OUTBOXCLEAN(); } catch (e) {}
  function OUTBOXCLEAN() { if (typeof OUTBOX !== 'undefined') OUTBOX.length = 0; LS.del && LS.del('resq_outbox'); const b = document.getElementById('syncb'); if (b) b.remove(); }
  J.get(EVK, []).sort((a, b) => a.ts - b.ts).forEach(e => applyEvent(e, true));
  drawLogin();
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem('resq_role') || 'null'); } catch (e) {}
  if (saved && saved.role) { ROLE = saved; document.getElementById('loginOverlay').style.display = 'none'; }
  else if (/^#citizen/.test(location.hash)) { ROLE = { role: 'citizen', name: '' }; document.getElementById('loginOverlay').style.display = 'none'; }
  else document.getElementById('loginOverlay').style.display = 'grid';
  W.addEventListener('hashchange', () => { if (/^#citizen/.test(location.hash) && ROLE.role === 'none') { setRole({ role: 'citizen', name: '' }); render(); } });
  READY = true;
  let sig = '';
  setInterval(() => {
    const s = C.filter(c => c.st !== 'Resolved' && escOf(c)).map(c => c.id + escOf(c)).join(',');
    if (s !== sig) { sig = s; uiChanged(); }
  }, 5000);
  if (REMOTE) { pull(); setInterval(pull, 3000); setInterval(flushOB, 10000); }
  setNet();
  render();
  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
