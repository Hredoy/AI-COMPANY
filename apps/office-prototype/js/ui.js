/* UI layer: Aria's dialog, room panels (booking, support, stack, services, CEO), minimap, labels, tooltips. */
(function () {
  const HQ = (window.HQ = window.HQ || {}), D = window.HQ_DATA, $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const hexc = n => '#' + n.toString(16).padStart(6, '0');
  const ui = HQ.ui = { state: { name: '' } };
  let typing = null;

  /* ---------- toast + bubbles + tooltip ---------- */
  ui.toast = (msg, ms = 2600) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms); };
  const bubbles = [];
  ui.bubble = (person, text, ms = 3600) => {
    const el = document.createElement('div'); el.className = 'bubble'; el.innerHTML = `<b>${esc(person.info.name)}</b>${esc(text)}`; $('#labels').appendChild(el);
    const b = { el, person, until: performance.now() + ms }; bubbles.push(b);
  };
  ui.tip = (html, x, y) => { const t = $('#tip'); if (!html) { t.classList.remove('show'); return; } t.innerHTML = html; t.style.left = Math.min(innerWidth - 220, x + 16) + 'px'; t.style.top = (y + 14) + 'px'; t.classList.add('show'); };

  /* ---------- Aria dialog ---------- */
  const dlg = () => $('#dialog');
  ui.say = (text, o = {}) => new Promise(res => {
    const d = dlg(); d.classList.remove('hidden'); $('#dopts').innerHTML = ''; $('#dform').hidden = true; const el = $('#dtext'); el.textContent = ''; clearInterval(typing);
    $('#dname').innerHTML = `${esc(HQ_ARIA.name)} <small>${esc(HQ_ARIA.role)}</small>`;
    let i = 0; const done = () => { clearInterval(typing); el.textContent = text; d.onclick = null; res(); };
    typing = setInterval(() => { el.textContent = text.slice(0, ++i); if (i >= text.length) done(); }, 16); d.onclick = done;
  });
  const HQ_ARIA = D.aria;
  ui.hideDialog = () => { clearInterval(typing); dlg().classList.add('hidden'); };
  ui.askName = () => new Promise(res => {
    const f = $('#dform'), inp = f.querySelector('input'); f.hidden = false; inp.value = ''; setTimeout(() => inp.focus(), 50);
    const finish = v => { f.hidden = true; f.onsubmit = null; res(v); };
    f.onsubmit = e => { e.preventDefault(); finish(inp.value.trim().slice(0, 24)); }; f.querySelector('.skip').onclick = () => finish('');
  });
  ui.options = (list, extra) => new Promise(res => {
    const box = $('#dopts'); box.innerHTML = '';
    list.concat(extra || []).forEach((o, i) => { const b = document.createElement('button'); b.className = 'opt' + (o.ghost ? ' ghost' : ''); b.style.animationDelay = i * 60 + 'ms'; b.innerHTML = `<span>${o.icon || ''}</span>${esc(o.label)}`; b.onclick = () => res(o); box.appendChild(b); });
  });
  ui.menu = async (lead) => {
    await ui.say(lead);
    const here = HQ.state.room; const extra = [];
    if (here !== 'lobby') extra.push({ id: 'lobby', icon: '🛎', label: 'Take me back to reception', ghost: true });
    extra.push({ id: 'look', icon: '👀', label: 'I’ll look around by myself', ghost: true });
    return ui.options(D.menu, extra);
  };

  /* ---------- panel ---------- */
  ui.panelOpen = false;
  ui.closePanel = silent => { $('#panel').classList.remove('open'); ui.panelOpen = false; HQ.world.ok && HQ.world.setPanel(false); if (!silent) HQ.onPanelClosed && HQ.onPanelClosed(); };
  ui.openPanel = room => {
    const r = D.rooms[room]; $('#panelTitle').innerHTML = `<span class="pi" style="--c:${hexc(r.color)}">${r.icon}</span>${esc(r.name)}`;
    $('#panel').style.setProperty('--accent', hexc(r.color)); const body = $('#panelBody'); body.innerHTML = ''; body.scrollTop = 0;
    ({ meeting: meeting, support: support, server: server, tech: services, marketing: services, ceo: ceo, director: ceo, accounts: accounts })[room](body, room);
    $('#panel').classList.add('open'); ui.panelOpen = true; HQ.world.ok && HQ.world.setPanel(true);
  };
  const tabs = (el, names, render, start = 0) => {
    el.innerHTML = `<div class="tabs">${names.map((n, i) => `<button data-i="${i}">${esc(n)}</button>`).join('')}</div><div class="tabbody"></div>`;
    const body = el.querySelector('.tabbody'), btns = [...el.querySelectorAll('.tabs button')];
    const go = i => { btns.forEach((b, j) => b.classList.toggle('on', i === j)); body.innerHTML = ''; render(i, body); }; btns.forEach((b, i) => b.onclick = () => go(i)); go(start);
  };
  const field = (label, html) => `<label class="fld"><span>${label}</span>${html}</label>`;

  /* chat widget */
  function chat(el, cfg) {
    el.innerHTML = `<div class="chat"><div class="msgs"></div><div class="chips">${cfg.suggestions.map(s => `<button>${esc(s)}</button>`).join('')}</div><form><input placeholder="Type a message…" maxlength="200"><button class="btn">Send</button></form></div>`;
    const msgs = el.querySelector('.msgs'), inp = el.querySelector('input');
    const add = (t, me) => { const m = document.createElement('div'); m.className = 'msg ' + (me ? 'me' : 'bot'); m.textContent = t; msgs.appendChild(m); msgs.scrollTop = 1e6; return m; };
    const ask = q => { if (!q.trim()) return; add(q, true); const w = add('…', false); w.classList.add('typing'); setTimeout(() => { w.classList.remove('typing'); const l = q.toLowerCase(); const hit = cfg.qa.find(x => x.k.some(k => l.includes(k))); w.textContent = hit ? hit.a : cfg.fallback; msgs.scrollTop = 1e6; }, 650 + Math.random() * 500); };
    add(cfg.intro, false); el.querySelectorAll('.chips button').forEach(b => b.onclick = () => ask(b.textContent));
    el.querySelector('form').onsubmit = e => { e.preventDefault(); ask(inp.value); inp.value = ''; };
  }

  /* ---------- Project Studio: booking wizard ---------- */
  function meeting(body) {
    const st = { step: 0, types: [], budget: '', timeline: '', name: ui.state.name || '', email: '', company: '', notes: '', slot: null };
    const days = []; { const d = new Date(); while (days.length < 5) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) days.push(new Date(d)); } }
    const times = ['10:00', '12:00', '15:00', '17:00'], steps = ['Project', 'Scope', 'You', 'Slot', 'Confirm'];
    const prev = store.get('hq_bookings', []);
    function draw() {
      const s = st.step; let h = `<div class="steps">${steps.map((n, i) => `<i class="${i === s ? 'on' : i < s ? 'done' : ''}"><b>${i + 1}</b>${n}</i>`).join('')}</div>`;
      if (s === 0) h += `<p class="lead">Elena & Hiro will shape your project. What are you looking to build?</p><div class="chipset">${D.projectTypes.map(t => `<button class="chip ${st.types.includes(t) ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>`;
      if (s === 1) h += `<p class="lead">Rough scope helps us prepare.</p><h4>Budget</h4><div class="chipset">${D.budgets.map(t => `<button class="chip ${st.budget === t ? 'on' : ''}" data-b="${esc(t)}">${esc(t)}</button>`).join('')}</div><h4>Timeline</h4><div class="chipset">${D.timelines.map(t => `<button class="chip ${st.timeline === t ? 'on' : ''}" data-l="${esc(t)}">${esc(t)}</button>`).join('')}</div>`;
      if (s === 2) h += `<p class="lead">Who should we talk to?</p>${field('Name', `<input id="f-name" value="${esc(st.name)}" maxlength="60">`)}${field('Work email', `<input id="f-email" type="email" value="${esc(st.email)}" maxlength="80">`)}${field('Company (optional)', `<input id="f-co" value="${esc(st.company)}" maxlength="60">`)}${field('Anything else?', `<textarea id="f-notes" rows="3" maxlength="500">${esc(st.notes)}</textarea>`)}`;
      if (s === 3) h += `<p class="lead">Pick a 45-minute discovery call.</p><div class="slots">${days.map((d, di) => `<div class="day"><b>${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</b>${times.map(t => `<button class="slot ${st.slot && st.slot[0] === di && st.slot[1] === t ? 'on' : ''}" data-d="${di}" data-t="${t}">${t}</button>`).join('')}</div>`).join('')}</div>`;
      if (s === 4) { const d = days[st.slot[0]]; h += `<div class="review"><h4>Review</h4><dl><dt>Project</dt><dd>${esc(st.types.join(', '))}</dd><dt>Budget</dt><dd>${esc(st.budget || '—')}</dd><dt>Timeline</dt><dd>${esc(st.timeline || '—')}</dd><dt>Contact</dt><dd>${esc(st.name)} · ${esc(st.email)}${st.company ? ' · ' + esc(st.company) : ''}</dd><dt>Call</dt><dd>${d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} at ${st.slot[1]}</dd></dl></div>`; }
      h += `<div class="nav2">${s > 0 ? '<button class="btn ghost" data-nav="-1">Back</button>' : '<span></span>'}<button class="btn" data-nav="1" ${ok() ? '' : 'disabled'}>${s === 4 ? 'Confirm booking' : 'Continue'}</button></div><p class="err" id="err"></p>`;
      if (s === 0 && prev.length) h += `<div class="mini"><h4>Your bookings</h4>${prev.slice(-3).reverse().map(b => `<div class="row"><b>${esc(b.ref)}</b><span>${esc(b.when)}</span></div>`).join('')}</div>`;
      body.innerHTML = h; wire();
    }
    const ok = () => { const s = st.step; return s === 0 ? st.types.length > 0 : s === 1 ? !!(st.budget && st.timeline) : s === 2 ? !!(st.name.trim() && /^\S+@\S+\.\S+$/.test(st.email)) : s === 3 ? !!st.slot : true; };
    function wire() {
      body.querySelectorAll('[data-t].chip').forEach(b => b.onclick = () => { const t = b.dataset.t; st.types = st.types.includes(t) ? st.types.filter(x => x !== t) : st.types.concat(t); draw(); });
      body.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { st.budget = b.dataset.b; draw(); }); body.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { st.timeline = b.dataset.l; draw(); });
      body.querySelectorAll('.slot').forEach(b => b.onclick = () => { st.slot = [+b.dataset.d, b.dataset.t]; draw(); });
      const sync = () => { const g = id => body.querySelector(id); if (g('#f-name')) { st.name = g('#f-name').value; st.email = g('#f-email').value; st.company = g('#f-co').value; st.notes = g('#f-notes').value; const nb = body.querySelector('[data-nav="1"]'); if (nb) nb.disabled = !ok(); } };
      body.querySelectorAll('input,textarea').forEach(i => i.oninput = sync);
      body.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => { sync(); const n = +b.dataset.nav; if (n > 0 && !ok()) return; if (st.step === 4 && n > 0) return confirm(); st.step += n; draw(); body.scrollTop = 0; });
    }
    function confirm() {
      const d = days[st.slot[0]], [hh, mm] = st.slot[1].split(':'); d.setHours(+hh, +mm, 0, 0); const ref = 'CS-' + new Date().getFullYear() + '-' + String(Math.floor(1000 + Math.random() * 9000)), when = d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const all = store.get('hq_bookings', []); all.push({ ref, when, ...st, slot: null }); store.set('hq_bookings', all);
      const p2 = n => String(n).padStart(2, '0'), fmt = x => `${x.getFullYear()}${p2(x.getMonth() + 1)}${p2(x.getDate())}T${p2(x.getHours())}${p2(x.getMinutes())}00`, e = new Date(d.getTime() + 45 * 60000);
      const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//CODERSTUFF//HQ//EN\r\nBEGIN:VEVENT\r\nUID:${ref}@coderstuff.example\r\nDTSTAMP:${fmt(new Date())}\r\nDTSTART:${fmt(d)}\r\nDTEND:${fmt(e)}\r\nSUMMARY:CODERSTUFF discovery call (${ref})\r\nDESCRIPTION:${st.types.join(', ')}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
      body.innerHTML = `<div class="success"><div class="check">✓</div><h3>You’re booked, ${esc(st.name.split(' ')[0])}!</h3><p>Reference <b>${ref}</b><br>${esc(when)} · 45 min</p><p class="mut">Elena will email ${esc(st.email)} with the agenda. (Demo — nothing was sent.)</p><div class="nav2"><a class="btn" id="ics" download="${ref}.ics">Add to calendar</a><button class="btn ghost" id="again">Book another</button></div></div>`;
      $('#ics').href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })); $('#again').onclick = () => meeting(body);
      HQ.world.ok && HQ.world.hostWave('meeting'); ui.toast('Booking confirmed · ' + ref);
    }
    draw();
  }

  /* ---------- Support Center ---------- */
  function support(body) {
    tabs(body, ['New ticket', 'FAQ', 'Status', 'Live chat'], (i, el) => {
      if (i === 0) {
        const mine = store.get('hq_tickets', []);
        el.innerHTML = `<form id="tk" novalidate>${field('Name', `<input name="n" value="${esc(ui.state.name)}" maxlength="60">`)}${field('Email', `<input name="e" type="email" maxlength="80">`)}<div class="two">${field('Category', '<select name="c"><option>Bug / outage</option><option>Access</option><option>Billing</option><option>Feature request</option><option>Other</option></select>')}${field('Priority', '<select name="p"><option>Normal</option><option>High</option><option>Critical</option></select>')}</div>${field('What’s happening?', '<textarea name="d" rows="4" maxlength="800"></textarea>')}<button class="btn" type="submit">Open ticket</button><p class="err" id="err"></p></form>${mine.length ? `<div class="mini"><h4>Your tickets</h4>${mine.slice(-4).reverse().map(t => `<div class="row"><b>${esc(t.id)}</b><span>${esc(t.c)} · ${esc(t.p)}</span></div>`).join('')}</div>` : ''}`;
        el.querySelector('#tk').onsubmit = e => { e.preventDefault(); const f = e.target; if (!f.n.value.trim() || !/^\S+@\S+\.\S+$/.test(f.e.value) || f.d.value.trim().length < 8) { el.querySelector('#err').textContent = 'Please add your name, a valid email and a short description.'; return; } const id = 'TCK-' + Math.floor(10000 + Math.random() * 89999), all = store.get('hq_tickets', []); all.push({ id, c: f.c.value, p: f.p.value }); store.set('hq_tickets', all); el.innerHTML = `<div class="success"><div class="check">✓</div><h3>Ticket ${id} created</h3><p>Farhana’s team will reply within ${f.p.value === 'Critical' ? '1 hour' : f.p.value === 'High' ? '4 hours' : '1 business day'}. (Demo — nothing was sent.)</p><button class="btn ghost" id="more">Open another</button></div>`; el.querySelector('#more').onclick = () => support(body); HQ.world.ok && HQ.world.hostWave('support'); ui.toast('Ticket created · ' + id); };
      }
      if (i === 1) { el.innerHTML = D.faq.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join(''); }
      if (i === 2) { el.innerHTML = `<div class="status">${D.status.map(([n, s], k) => `<div class="srv"><span class="dot ${s}"></span><b>${esc(n)}</b><em>${s === 'ok' ? 'Operational' : 'Degraded'}</em><div class="bars">${Array.from({ length: 30 }, (_, j) => `<i class="${s === 'warn' && j > 26 ? 'w' : (j * 7 + k * 13) % 29 === 0 ? 'w' : ''}"></i>`).join('')}</div></div>`).join('')}</div><p class="mut">30-day uptime · 99.98% overall (demo data)</p>`; }
      if (i === 3) chat(el, { ...D.supportBot });
    });
  }

  /* ---------- Server room: tech stack ---------- */
  let serverSel = 0;
  function server(body) {
    const render = () => {
      const s = D.stack[serverSel], c = hexc(s.color);
      body.innerHTML = `<p class="lead">Marcus keeps six racks humming. Pick one — or click a rack in the room.</p><div class="racks">${D.stack.map((x, i) => `<button class="rk ${i === serverSel ? 'on' : ''}" data-i="${i}" style="--c:${hexc(x.color)}"><i></i>${esc(x.name)}</button>`).join('')}</div>
      <div class="rackdet" style="--c:${c}"><div class="rh"><h3>${esc(s.name)}</h3><span><b>${s.projects}</b> projects</span></div>${s.items.map(([n, v]) => `<div class="bar"><span>${esc(n)}</span><div><i style="width:0" data-w="${v}"></i></div><em>${v}%</em></div>`).join('')}</div>
      <div class="uptime"><div><b>99.99%</b><span>Platform uptime</span></div><div><b>&lt; 200ms</b><span>Median API latency</span></div><div><b>24/7</b><span>On-call coverage</span></div></div>
      <div class="nav2"><button class="btn" id="goquote">Plan my stack with Elena →</button></div>`;
      requestAnimationFrame(() => body.querySelectorAll('.bar i').forEach(i => i.style.width = i.dataset.w + '%'));
      body.querySelectorAll('.rk').forEach(b => b.onclick = () => ui.selectRack(+b.dataset.i)); body.querySelector('#goquote').onclick = () => HQ.go('meeting');
      HQ.world.ok && HQ.world.selectRack(serverSel);
    };
    ui._renderServer = render; render();
  }
  ui.selectRack = i => { serverSel = i; if (HQ.state.room === 'server' && ui._renderServer) { if (!ui.panelOpen) ui.openPanel('server'); else ui._renderServer(); } };

  /* ---------- Services (Engineering / Marketing) ---------- */
  function services(body, room) {
    const list = D.services[room], order = ['tech', 'marketing', 'support'], next = order[order.indexOf(room) + 1];
    body.innerHTML = `<div class="tabs dept"><button class="${room === 'tech' ? 'on' : ''}" data-r="tech">Engineering</button><button class="${room === 'marketing' ? 'on' : ''}" data-r="marketing">Marketing</button><button data-r="support">Support</button></div>
      <p class="lead">${room === 'tech' ? 'Nusrat’s engineers build the product.' : 'Daniel’s studio gets it in front of the right people.'} Tap a service to meet the person behind it.</p>
      <div class="svc">${list.map((s, i) => `<button class="sc" data-i="${i}"><span class="si">${s.icon}</span><b>${esc(s.title)}</b><p>${esc(s.text)}</p><div class="tags">${s.tags.map(t => `<em>${esc(t)}</em>`).join('')}</div></button>`).join('')}</div>
      <div class="nav2"><button class="btn ghost" id="quote">Get a quote</button><button class="btn" id="next">Next: ${esc(D.rooms[next].short)} →</button></div>`;
    body.querySelectorAll('.dept button').forEach(b => b.onclick = () => b.dataset.r !== room && HQ.go(b.dataset.r));
    body.querySelectorAll('.sc').forEach(b => b.onclick = () => { const s = list[+b.dataset.i], w = HQ.world.ok && HQ.world.staff[room], p = w && w[s.who % w.length]; body.querySelectorAll('.sc').forEach(x => x.classList.toggle('on', x === b)); if (p) { HQ.world.spotlight(p); ui.bubble(p, p.info.quote, 4200); ui.toast(`${p.info.name} — ${p.info.role}`); } });
    body.querySelector('#quote').onclick = () => HQ.go('meeting'); body.querySelector('#next').onclick = () => HQ.go(next);
  }

  /* ---------- CEO office ---------- */
  function ceo(body, room) {
    const C = room === 'director' ? D.director : D.ceo, who = D.staff[room][0], nm = who.name.split(' ').filter(Boolean), ini = (nm[0][0] + nm[nm.length - 1][0]).toUpperCase();
    body.innerHTML = `<div class="ceo"><div class="portrait">${esc(ini)}</div><div><h3>${esc(who.name)}</h3><span class="mut">${esc(who.role)}</span></div></div><p class="lead">${esc(C.welcome)}</p><div class="stats4">${C.stats.map(([v, l]) => `<div><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div><div id="ctabs"></div>`;
    tabs($('#ctabs'), [room === 'director' ? 'Ask the Director' : 'Ask the CEO', 'Request a meeting'], (i, el) => {
      if (i === 0) chat(el, { intro: room === 'director' ? 'Ask me about dedicated teams, time zones or how we deliver.' : 'Ask me anything — vision, pricing, partnerships, careers.', suggestions: C.suggestions, qa: C.qa, fallback: C.fallback });
      else {
        el.innerHTML = `<form id="cm" novalidate>${field('Name', `<input name="n" value="${esc(ui.state.name)}" maxlength="60">`)}${field('Email', '<input name="e" type="email" maxlength="80">')}${field('Topic', '<select name="t"><option>Partnership</option><option>Investment / equity</option><option>Press</option><option>Enterprise engagement</option><option>Something else</option></select>')}<div class="two">${field('Preferred date', '<input name="d" type="date">')}${field('Time', '<select name="h"><option>Morning</option><option>Afternoon</option><option>Evening</option></select>')}</div>${field('Message', '<textarea name="m" rows="3" maxlength="600"></textarea>')}<button class="btn" type="submit">Request meeting</button><p class="err" id="err"></p></form>`;
        el.querySelector('#cm').onsubmit = e => { e.preventDefault(); const f = e.target; if (!f.n.value.trim() || !/^\S+@\S+\.\S+$/.test(f.e.value)) { el.querySelector('#err').textContent = 'Please add your name and a valid email.'; return; } const all = store.get('hq_ceo', []); all.push({ n: f.n.value, t: f.t.value }); store.set('hq_ceo', all); el.innerHTML = `<div class="success"><div class="check">✓</div><h3>Request sent</h3><p>The office will confirm within one business day. (Demo — nothing was sent.)</p></div>`; HQ.world.ok && HQ.world.hostWave(room); ui.toast('Meeting request sent'); };
      }
    });
  }

  /* ---------- Accounts & HR ---------- */
  function accounts(body) {
    tabs(body, ['Careers', 'Billing'], (i, el) => {
      if (i === 0) {
        el.innerHTML = `<p class="lead">Sabina and Oliver are hiring. Pick a role to apply.</p><div class="svc">${D.careers.map((c, k) => `<button class="sc" data-i="${k}"><b>${esc(c.role)}</b><p>${esc(c.team)} · ${esc(c.type)}</p></button>`).join('')}</div><form id="ap" novalidate hidden>${field('Applying for', '<input name="r" readonly>')}${field('Name', `<input name="n" value="${esc(ui.state.name)}" maxlength="60">`)}${field('Email', '<input name="e" type="email" maxlength="80">')}${field('Portfolio / LinkedIn link', '<input name="l" maxlength="160">')}<button class="btn" type="submit">Send application</button><p class="err" id="err"></p></form>`;
        const f = el.querySelector('#ap'); el.querySelectorAll('.sc').forEach(b => b.onclick = () => { f.hidden = false; f.r.value = D.careers[+b.dataset.i].role; el.querySelectorAll('.sc').forEach(x => x.classList.toggle('on', x === b)); f.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
        f.onsubmit = e => { e.preventDefault(); if (!f.n.value.trim() || !/^\S+@\S+\.\S+$/.test(f.e.value)) { el.querySelector('#err').textContent = 'Please add your name and a valid email.'; return; } const all = store.get('hq_apps', []); all.push({ r: f.r.value, n: f.n.value }); store.set('hq_apps', all); el.innerHTML = `<div class="success"><div class="check">✓</div><h3>Application sent</h3><p>Thanks ${esc(f.n.value.split(' ')[0])} — Sabina’s team will reply within a week. (Demo — nothing was sent.)</p></div>`; HQ.world.ok && HQ.world.hostWave('accounts'); ui.toast('Application received'); };
      } else {
        el.innerHTML = D.billing.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('') + `<h4>Billing request</h4><form id="bl" novalidate>${field('Invoice / project reference', '<input name="r" maxlength="40">')}${field('Email', '<input name="e" type="email" maxlength="80">')}${field('How can Accounts help?', '<textarea name="m" rows="3" maxlength="500"></textarea>')}<button class="btn" type="submit">Send to Accounts</button><p class="err" id="err"></p></form>`;
        el.querySelector('#bl').onsubmit = e => { e.preventDefault(); const f = e.target; if (!/^\S+@\S+\.\S+$/.test(f.e.value) || f.m.value.trim().length < 5) { el.querySelector('#err').textContent = 'Please add a valid email and a short message.'; return; } el.innerHTML = `<div class="success"><div class="check">✓</div><h3>Request sent</h3><p>Nasrin’s team replies within one business day. (Demo — nothing was sent.)</p></div>`; ui.toast('Billing request sent'); };
      }
    });
  }

  /* ---------- minimap + labels ---------- */
  ui.buildMap = () => {
    const W = HQ.world, sx = x => (x + 13) * 9 + 3, sz = z => (z + 9) * 9 + 3, svg = $('#mapsvg'); let h = `<rect class="hall" x="3" y="3" width="234" height="162" rx="4"/>`;
    W.extras.forEach(([k, x0, x1, z0, z1]) => { h += `<rect class="ex" x="${sx(x0)}" y="${sz(z0)}" width="${(x1 - x0) * 9}" height="${(z1 - z0) * 9}"/>`; });
    Object.values(W.R).forEach(r => { h += `<g class="mr" data-r="${r.id}" style="--c:${hexc(r.col)}" tabindex="0" role="button" aria-label="${esc(D.rooms[r.id].name)}"><rect x="${sx(r.x0) + .5}" y="${sz(r.z0) + .5}" width="${r.w * 9 - 1}" height="${r.d * 9 - 1}" rx="3"/><text x="${sx(r.cx)}" y="${sz(r.cz) + 4}" text-anchor="middle">${D.rooms[r.id].icon}</text></g>`; });
    h += `<circle id="mdot" r="4.5" cx="120" cy="72"/>`; svg.innerHTML = h;
    svg.querySelectorAll('.mr').forEach(g => { g.onclick = () => HQ.goOrWalk(g.dataset.r); g.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') HQ.goOrWalk(g.dataset.r); }; });
    HQ.world.onFrame(() => { const a = HQ.world.aria.pos; $('#mdot').setAttribute('cx', sx(a.x)); $('#mdot').setAttribute('cy', sz(a.z)); });
  };
  ui.buildLabels = () => {
    const box = $('#labels'), W = HQ.world, items = Object.values(W.R).map(r => ({ id: r.id, v: new THREE.Vector3(r.cx, 3.2, r.cz), t: D.rooms[r.id].icon + ' ' + D.rooms[r.id].short, c: hexc(r.col) }));
    items.forEach(it => { const el = document.createElement('button'); el.className = 'rlabel'; el.style.setProperty('--c', it.c); el.textContent = it.t; el.onclick = () => HQ.goOrWalk(it.id); box.appendChild(el); it.el = el; });
    W.onFrame(() => {
      const cur = HQ.state.room, mode = W.mode;
      items.forEach(it => { const p = W.project(it.v); it.el.style.transform = `translate(${p.x}px,${p.y}px) translate(-50%,-100%)`; it.el.style.display = p.vis && !(mode !== 'overview' && it.id === cur) ? '' : 'none'; it.el.classList.toggle('active', it.id === cur); it.el.classList.toggle('dim', mode !== 'overview' && it.id !== cur); });
      const now = performance.now();
      for (let i = bubbles.length - 1; i >= 0; i--) { const b = bubbles[i]; if (now > b.until) { b.el.remove(); bubbles.splice(i, 1); continue; } const p = W.project(b.person.group.position.clone().setY(2.6)); b.el.style.transform = `translate(${p.x}px,${p.y}px) translate(-50%,-100%)`; }
    });
  };
  ui.setCurrent = room => { $('#where').textContent = room === 'lobby' ? 'Reception' : D.rooms[room].name; document.querySelectorAll('#mapsvg .mr').forEach(g => g.classList.toggle('cur', g.dataset.r === room)); };
  ui.walkbar = (on, text) => { const w = $('#walkbar'); w.hidden = !on; if (on) $('#walktext').textContent = text; };
})();
