/* Flow controller: landing → reception conversation → guided walk → room panel. */
(function () {
  const HQ = window.HQ, D = window.HQ_DATA, ui = HQ.ui, W = HQ.world, $ = s => document.querySelector(s);
  const S = HQ.state = { room: 'lobby', busy: false, started: false };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  if (!W.ok) { document.body.classList.add('nogl'); $('#glnote').textContent = 'WebGL isn’t available here, so you’ll get the guided office without the 3D walk-through.'; $('#qBtn').hidden = true; $('#minimap').hidden = true; }
  else { ui.buildMap(); ui.buildLabels(); }
  $('#qState').textContent = W.low ? 'Low' : 'High';
  $('#qBtn').onclick = () => { try { localStorage.setItem('hq_quality', W.low ? 'high' : 'low'); } catch (e) {} location.reload(); };

  async function askMenu(lead) {
    if (W.ok) W.setPanel(false);
    const c = await ui.menu(lead); ui.hideDialog();
    if (c.id === 'look') { $('#menuBtn').hidden = false; return; }
    if (c.id === 'lobby') return HQ.go('lobby');
    HQ.go(c.room);
  }
  HQ.go = async room => {
    if (S.busy) return; S.busy = true; ui.closePanel(true); ui.hideDialog(); $('#menuBtn').hidden = false;
    if (W.ok && room !== S.room) {
      ui.walkbar(true, 'Following Aria to ' + (room === 'lobby' ? 'Reception' : D.rooms[room].name)); W.setActiveRoom(null); W.setFollow(true);
      ui.bubble(W.aria.p, room === 'lobby' ? 'Back to reception we go!' : 'Follow me — it’s this way!', 2600);
      await W.guide(S.room, room); W.clearRoute(); W.setFollow(false); ui.walkbar(false);
    }
    S.room = room; ui.setCurrent(room);
    if (W.ok) { W.setShot(room); W.setActiveRoom(room === 'lobby' ? null : room); if (room !== 'lobby') W.hostWave(room); }
    S.busy = false;
    if (room === 'lobby') return askMenu('Welcome back to reception! Where would you like to go?');
    if (W.ok) await wait(1000); if (S.room === room && !S.busy) ui.openPanel(room);
  };
  HQ.goOrWalk = room => { if (!S.started || S.busy) return; if (room === S.room) { room === 'lobby' ? askMenu('How can I help?') : ui.openPanel(room); } else HQ.go(room); };
  HQ.askNext = () => { if (S.busy) return; ui.closePanel(true); askMenu(S.room === 'lobby' ? 'What can I help you with?' : 'Sure! Where would you like to go next?'); };
  $('#menuBtn').onclick = HQ.askNext; $('#panelNext').onclick = HQ.askNext; $('#panelClose').onclick = () => ui.closePanel();
  $('#skipWalk').onclick = () => W.ok && W.skipWalk();
  addEventListener('keydown', e => { if (e.key === 'Escape') { if (ui.panelOpen) ui.closePanel(); else ui.hideDialog(); } });

  if (W.ok) {
    W.onHover = (pk, x, y) => {
      if (!pk) { ui.tip(null); document.body.style.cursor = ''; return; } document.body.style.cursor = 'pointer';
      ui.tip(pk.type === 'person' ? `<b>${esc(pk.person.info.name)}</b><br>${esc(pk.person.info.role)}` : `<b>${esc(D.stack[pk.i].name)} rack</b><br>Click to inspect`, x, y);
    };
    W.onClick = pk => {
      if (!pk || !S.started || S.busy) return;
      if (pk.type === 'rack') { ui.selectRack(pk.i); if (S.room !== 'server') HQ.go('server'); else if (!ui.panelOpen) ui.openPanel('server'); return; }
      const p = pk.person; if (p === W.aria.p) return HQ.askNext(); if (p === W.visitor.p) return ui.bubble(p, 'That’s you!', 2000);
      ui.bubble(p, p.info.quote, 3600);
    };
  }

  /* landing → reception */
  $('#enter').onclick = async () => {
    if (S.started) return; S.started = true; $('#landing').classList.add('out'); setTimeout(() => $('#landing').remove(), 1200);
    if (W.ok) { W.setShot('lobby', 1.1); W.visitor.p.group.visible = true; W.aria.p.setPose('wave'); }
    ui.setCurrent('lobby'); await wait(W.ok ? 1700 : 300);
    await ui.say('Welcome to CODERSTUFF HQ! I’m Aria, your virtual receptionist. 👋'); if (W.ok) W.aria.p.setPose('stand');
    await wait(200); await ui.say('Before we begin — what should I call you?');
    const n = await ui.askName(); ui.state.name = n; if (n && W.ok) W.visitor.p.info.name = n;
    await ui.say((n ? `Lovely to meet you, ${n}! ` : 'No problem! ') + 'What brings you to CODERSTUFF today?');
    const c = await ui.options(D.menu, [{ id: 'look', icon: '👀', label: 'Just looking around', ghost: true }]); ui.hideDialog();
    $('#menuBtn').hidden = false; $('#hint').classList.add('show'); setTimeout(() => $('#hint').classList.remove('show'), 7000);
    if (c.id === 'look') { ui.toast('Click any room label or person to explore'); return; }
    HQ.go(c.room);
  };
  window.__HQ_READY = true;
})();
