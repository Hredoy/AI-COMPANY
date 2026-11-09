/* Canvas textures (screens/signs) + furniture builders. */
(function () {
  const T = THREE, HQ = (window.HQ = window.HQ || {});
  const cache = {}, gc = {};
  const std = (hex, r = .6, m = .1) => cache['s' + hex + r + m] || (cache['s' + hex + r + m] = new T.MeshStandardMaterial({ color: hex, roughness: r, metalness: m }));
  const neon = (hex, k = 1) => cache['n' + hex + k] || (cache['n' + hex + k] = new T.MeshBasicMaterial({ color: new T.Color(hex).multiplyScalar(k) }));
  const BG = (w, h, d) => { const k = w + '_' + h + '_' + d; return gc[k] || (gc[k] = new T.BoxGeometry(w, h, d)); };
  function box(w, h, d, m, x, y, z, p) { const o = new T.Mesh(BG(w, h, d), m); o.position.set(x || 0, y || 0, z || 0); if (p) p.add(o); return o; }
  const MONO = '"JetBrains Mono",ui-monospace,monospace', SANS = '"Space Grotesk",system-ui,sans-serif';
  const hash = n => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };
  const hex = c => '#' + c.toString(16).padStart(6, '0');

  const live = [];                        // animated textures
  function ctex(w, h, draw, interval) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); draw(x, w, h, 0);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
    const o = { tex: t, redraw(time) { draw(x, w, h, time); t.needsUpdate = true; } };
    if (interval) live.push({ o, interval, acc: Math.random() }); return o;
  }
  function screenMat(tex, k = 1.25) { return new T.MeshBasicMaterial({ map: tex, color: new T.Color(k, k, k), side: T.DoubleSide, transparent: true, opacity: .96 }); }

  const TX = {};
  TX.code = seed => ctex(256, 160, (x, w, h, t) => {
    x.fillStyle = '#080a18'; x.fillRect(0, 0, w, h); const off = Math.floor(t * 5);
    const cols = ['#b6ff3b', '#7a5cff', '#22d3ee', '#ff5c8a', '#9aa4d6'];
    for (let i = 0; i < 13; i++) { const r = i + off; let px = 10 + Math.floor(hash(r + seed) * 3) * 12, y = 10 + i * 11.5; for (let k = 0; k < 4; k++) { const ww = 14 + hash(r * 7 + k + seed) * 44; if (px + ww > w - 8) break; x.fillStyle = cols[Math.floor(hash(r * 3 + k + seed) * 5)]; x.globalAlpha = .85; x.fillRect(px, y, ww, 5); px += ww + 6; } }
    x.globalAlpha = 1; x.fillStyle = '#ffffff12'; x.fillRect(0, 0, w, 6);
  }, .18);
  TX.chart = seed => ctex(256, 160, (x, w, h) => {
    x.fillStyle = '#0a0c1c'; x.fillRect(0, 0, w, h); x.strokeStyle = '#ffffff18'; for (let i = 1; i < 5; i++) { x.beginPath(); x.moveTo(10, i * 30); x.lineTo(w - 10, i * 30); x.stroke(); }
    for (let i = 0; i < 9; i++) { const bh = 20 + hash(i + seed) * 90; x.fillStyle = i % 2 ? '#7a5cff' : '#22d3ee'; x.fillRect(18 + i * 26, h - 12 - bh, 16, bh); }
    x.strokeStyle = '#b6ff3b'; x.lineWidth = 3; x.beginPath(); for (let i = 0; i < 9; i++) { const yy = h - 30 - (i * 11 + hash(i * 5 + seed) * 25); i ? x.lineTo(26 + i * 26, yy) : x.moveTo(26, yy); } x.stroke();
  });
  TX.design = () => ctex(256, 160, (x, w, h) => {
    x.fillStyle = '#10122a'; x.fillRect(0, 0, w, h); x.fillStyle = '#7a5cff'; x.fillRect(14, 14, 90, 60); x.fillStyle = '#ff5c8a'; x.beginPath(); x.arc(160, 44, 28, 0, 7); x.fill();
    x.fillStyle = '#ffffff30'; for (let i = 0; i < 4; i++) x.fillRect(14, 88 + i * 14, 150 - i * 20, 6); x.strokeStyle = '#b6ff3b'; x.strokeRect(200, 90, 40, 50);
  });
  TX.mail = () => ctex(256, 160, (x, w, h) => {
    x.fillStyle = '#0b0d1f'; x.fillRect(0, 0, w, h); for (let i = 0; i < 7; i++) { x.fillStyle = i === 1 ? '#22d3ee33' : '#ffffff0d'; x.fillRect(8, 10 + i * 21, w - 16, 18); x.fillStyle = '#22d3ee'; x.fillRect(14, 16 + i * 21, 6, 6); x.fillStyle = '#c7cbe8'; x.fillRect(30, 15 + i * 21, 60 + hash(i) * 90, 5); x.fillStyle = '#6b7096'; x.fillRect(30, 24 + i * 21, 40 + hash(i + 9) * 120, 3); }
  });
  TX.tickets = () => ctex(256, 160, (x, w, h, t) => {
    x.fillStyle = '#081420'; x.fillRect(0, 0, w, h); const cols = ['#22d3ee', '#b6ff3b', '#ffb020', '#ff5c8a'];
    for (let i = 0; i < 6; i++) { const y = 12 + i * 23; x.fillStyle = '#ffffff0d'; x.fillRect(8, y, w - 16, 19); x.fillStyle = cols[Math.floor(hash(i + Math.floor(t / 3)) * 4)]; x.fillRect(12, y + 4, 28, 11); x.fillStyle = '#c7e4f0'; x.fillRect(50, y + 6, 80 + hash(i * 3 + Math.floor(t / 3)) * 120, 5); }
  }, 1.5);
  TX.logo = (text, col, light) => ctex(1024, 256, (x, w, h) => {
    x.clearRect(0, 0, w, h); x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `700 118px ${MONO}`; x.fillStyle = light ? '#fff' : '#14161a'; x.fillText(text, w / 2, h / 2 - 8); x.fillStyle = col; x.fillRect(w / 2 - 120, h / 2 + 62, 240, 8);
  });
  TX.label = (text, col, sub, light) => ctex(512, 128, (x, w, h) => {
    x.clearRect(0, 0, w, h); x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `700 ${text.length > 9 ? 56 : 66}px ${MONO}`; x.fillStyle = light ? '#fff' : '#14161a'; x.fillText(text, w / 2, sub ? 50 : h / 2); if (sub) { x.font = `500 28px ${MONO}`; x.fillStyle = col; x.fillText(sub, w / 2, 100); }
  });
  TX.city = () => ctex(1024, 256, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#a9cdf0'); g.addColorStop(1, '#eaf3fb'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) { const bw = 20 + hash(i) * 50, bh = 40 + hash(i + 3) * 170, bx = i * 26 + hash(i + 7) * 10; x.fillStyle = i % 3 ? '#8fa9c4' : '#a9bdd2'; x.fillRect(bx, h - bh, bw, bh); for (let j = 0; j < bh / 10; j++) for (let k = 0; k < bw / 9; k++) if (hash(i * 100 + j * 10 + k) > .55) { x.fillStyle = '#dcebf8'; x.globalAlpha = .8; x.fillRect(bx + 4 + k * 9, h - bh + 6 + j * 10, 4, 5); } x.globalAlpha = 1; }
  });
  TX.board = () => ctex(512, 256, (x, w, h) => {
    x.fillStyle = '#f4f6ff'; x.fillRect(0, 0, w, h); const cs = ['#ffe066', '#ff8fa3', '#74d7ff', '#b6ff3b', '#c3a6ff'];
    for (let i = 0; i < 14; i++) { x.save(); x.translate(30 + (i % 5) * 96, 28 + Math.floor(i / 5) * 78); x.rotate((hash(i) - .5) * .2); x.fillStyle = cs[i % 5]; x.fillRect(0, 0, 76, 62); x.fillStyle = '#00000040'; x.fillRect(8, 14, 56, 4); x.fillRect(8, 26, 40, 4); x.restore(); }
    x.strokeStyle = '#7a5cff'; x.lineWidth = 4; x.beginPath(); x.moveTo(40, 235); x.bezierCurveTo(150, 190, 250, 250, 480, 200); x.stroke();
  });
  TX.kickoff = () => ctex(1024, 512, (x, w, h) => {
    x.fillStyle = '#0c0c20'; x.fillRect(0, 0, w, h); x.fillStyle = '#ffb020'; x.font = `700 54px ${SANS}`; x.fillText('PROJECT KICKOFF', 40, 80); x.fillStyle = '#9aa4d6'; x.font = `400 26px ${MONO}`; x.fillText('Scope · Timeline · Budget · Team', 40, 122);
    ['Discover', 'Design', 'Build', 'Launch'].forEach((n, i) => { const y = 170 + i * 66; x.fillStyle = '#ffffff10'; x.fillRect(40, y, 944, 44); x.fillStyle = ['#22d3ee', '#7a5cff', '#b6ff3b', '#ff5c8a'][i]; x.fillRect(40 + i * 170, y, 240 + i * 60, 44); x.fillStyle = '#05050a'; x.font = `700 24px ${SANS}`; x.fillText(n, 52 + i * 170, y + 30); });
  });
  TX.stats = () => ctex(1024, 384, (x, w, h, t) => {
    x.fillStyle = '#06141e'; x.fillRect(0, 0, w, h); x.fillStyle = '#22d3ee'; x.font = `700 40px ${MONO}`; x.fillText('SUPPORT · LIVE', 36, 62);
    const items = [['OPEN', 12 + Math.floor(hash(Math.floor(t / 4)) * 9), '#ffb020'], ['SLA', '99.2%', '#b6ff3b'], ['AVG REPLY', (11 + Math.floor(hash(Math.floor(t / 5) + 2) * 6)) + 'm', '#22d3ee']];
    items.forEach((it, i) => { x.fillStyle = '#ffffff0d'; x.fillRect(36 + i * 320, 100, 290, 230); x.fillStyle = it[2]; x.font = `700 90px ${MONO}`; x.fillText(it[1], 52 + i * 320, 240); x.fillStyle = '#9aa4d6'; x.font = `500 28px ${MONO}`; x.fillText(it[0], 52 + i * 320, 300); });
  }, 1);
  TX.wood = () => { if (!TX._wc) { const c = TX._wc = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d'), tones = ['#cfa97c', '#c9a275', '#d3ae82', '#c6a073', '#cca678'];
      for (let r = 0; r < 8; r++) { let px = -hash(r) * 200; while (px < 512) { const len = 150 + hash(r * 9 + px) * 230; x.fillStyle = tones[Math.floor(hash(r * 31 + px * .01) * 5)]; x.fillRect(px, r * 64, len, 63); x.strokeStyle = 'rgba(80,50,25,.07)'; x.lineWidth = 1; for (let g = 0; g < 5; g++) { x.beginPath(); const gy = r * 64 + 8 + g * 11 + hash(r + g) * 4; x.moveTo(px, gy); x.bezierCurveTo(px + len * .3, gy + 3, px + len * .6, gy - 3, px + len, gy); x.stroke(); } x.fillStyle = 'rgba(70,42,20,.22)'; x.fillRect(px + len - 1, r * 64, 2, 63); px += len; } x.fillStyle = 'rgba(70,42,20,.25)'; x.fillRect(0, r * 64 + 62, 512, 2); } }
    const t = new T.CanvasTexture(TX._wc); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; };
  TX.tile = (base, line) => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.fillStyle = base; x.fillRect(0, 0, 128, 128); x.globalAlpha = .28; x.strokeStyle = line; x.lineWidth = 2; x.strokeRect(1, 1, 126, 126); x.globalAlpha = .06; x.fillStyle = line; x.fillRect(0, 0, 128, 128); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 4; return t; };

  /* ---------- furniture ---------- */
  const F = {};
  F.chair = (col = 0) => { const cc = [0x2b2e35, 0x7b828e, 0xdadde3][(col >>> 0) % 3]; col = cc; const g = new T.Group(); box(.52, .08, .5, std(col, .7), 0, .42, 0, g); box(.5, .55, .07, std(col, .7), 0, .72, -.24, g); const p = new T.Mesh(new T.CylinderGeometry(.04, .04, .35, 8), std(0x2a2d44)); p.position.y = .22; g.add(p); const b = new T.Mesh(new T.CylinderGeometry(.28, .28, .04, 12), std(0x2a2d44)); b.position.y = .03; g.add(b); return g; };
  F.laptop = () => { const g = new T.Group(); box(.5, .03, .34, std(0xb9bfd8, .4, .6), 0, 0, 0, g); const lid = box(.5, .32, .02, std(0x9aa1c0, .4, .6), 0, .17, -.15, g); lid.rotation.x = -.18; return g; };
  F.desk = () => { const g = new T.Group(); box(1.7, .07, .85, std(0xd9b88c, .55, .02), 0, .75, 0, g); box(.06, .72, .78, std(0xf4f5f7, .5), -.8, .36, 0, g); box(.06, .72, .78, std(0xf4f5f7, .5), .8, .36, 0, g); box(1.6, .35, .04, std(0xf4f5f7, .5), 0, .5, -.36, g); return g; };
  F.holo = (tex, w = .95, h = .6) => { const g = new T.Group(); const m = new T.Mesh(new T.PlaneGeometry(w, h), screenMat(tex, 1.3)); g.add(m); const e = new T.LineSegments(new T.EdgesGeometry(new T.PlaneGeometry(w, h)), new T.LineBasicMaterial({ color: new T.Color(0x22d3ee).multiplyScalar(1) })); g.add(e); return g; };
  /* workstation: person at origin facing +Z, desk in front */
  F.workstation = (person, o = {}) => {
    const g = new T.Group(); const ch = F.chair(o.chair); ch.position.set(0, 0, -.2); g.add(ch);
    if (!o.noDesk) { const d = F.desk(); d.position.set(0, 0, .95); d.scale.x = o.sx || 1; g.add(d); const lp = F.laptop(); lp.position.set(0, .79, .95); lp.scale.setScalar(Math.min(1, (o.sx || 1) + .1)); g.add(lp); }
    if (o.screen) { const h = F.holo(o.screen); h.position.set(o.hx == null ? -1.05 : o.hx, 1.5, .5); h.rotation.y = o.hr == null ? .45 : o.hr; g.add(h); }
    if (o.lamp !== false && !o.noDesk) { const l = box(.06, .3, .06, std(0x2b2e35), .65, .95, .85, g); const s = new T.Mesh(new T.SphereGeometry(.08, 8, 6), neon(o.lampCol || 0xffd36b, 1)); s.position.set(.65, 1.12, .85); g.add(s); }
    if (person) { g.add(person.group); person.group.position.set(0, 0, 0); person.sitDown(.44); }
    return g;
  };
  F.plant = (s = 1) => { const g = new T.Group(); const pot = new T.Mesh(new T.CylinderGeometry(.3, .22, .45, 10), std(0xe8ecff, .6)); pot.position.y = .22; g.add(pot); for (let i = 0; i < 6; i++) { const l = new T.Mesh(new T.IcosahedronGeometry(.28 + (i % 3) * .05, 0), std(i % 2 ? 0x2f9e5b : 0x3fbf73, .8)); l.position.set(Math.cos(i * 1.05) * .22, .65 + (i % 3) * .2, Math.sin(i * 1.05) * .22); g.add(l); } g.scale.setScalar(s); return g; };
  F.sofa = () => { const g = new T.Group(); box(2.6, .45, 1, std(0xd9dce2, .85), 0, .3, 0, g); box(2.6, .7, .25, std(0xd9dce2, .85), 0, .75, -.4, g); box(.25, .6, 1, std(0xc9cdd5, .85), -1.3, .5, 0, g); box(.25, .6, 1, std(0xc9cdd5, .85), 1.3, .5, 0, g); return g; };
  F.reception = tex => {
    const g = new T.Group(); box(5.6, 1.15, 1.2, std(0xc79a68, .5, .02), 0, .58, 0, g); box(5.8, .08, 1.4, std(0xffffff, .25, .05), 0, 1.17, 0, g); box(5.4, .08, .05, neon(0xb6ff3b, 1), 0, .45, .62, g); box(5.4, .06, .05, neon(0x7a5cff, 1), 0, 1.05, .62, g);
    const sign = new T.Mesh(new T.PlaneGeometry(2.6, .65), new T.MeshBasicMaterial({ map: tex, transparent: true, color: new T.Color(1.3, 1.3, 1.3) })); sign.position.set(0, .66, .62); g.add(sign);
    const lap = F.laptop(); lap.position.set(-1.2, 1.22, -.1); lap.rotation.y = Math.PI; g.add(lap);
    const orb = new T.Mesh(new T.IcosahedronGeometry(.22, 1), new T.MeshBasicMaterial({ color: new T.Color(0xb6ff3b).multiplyScalar(1), wireframe: true })); orb.position.set(1.7, 1.75, 0); g.add(orb); g.userData.orb = orb; return g;
  };
  F.holoTable = () => { const g = new T.Group(); const top = new T.Mesh(new T.CylinderGeometry(1.5, 1.5, .1, 32), std(0xf7f8fa, .25, .05)); top.position.y = .8; g.add(top); const leg = new T.Mesh(new T.CylinderGeometry(.35, .6, .8, 16), std(0x2b2e35)); leg.position.y = .4; g.add(leg); const ring = new T.Mesh(new T.TorusGeometry(1.5, .03, 6, 48), neon(0xffb020)); ring.rotation.x = Math.PI / 2; ring.position.y = .86; g.add(ring);
    const globe = new T.Mesh(new T.IcosahedronGeometry(.62, 1), new T.MeshBasicMaterial({ color: new T.Color(0xffb020).multiplyScalar(1), wireframe: true })); globe.position.y = 1.7; g.add(globe); const globe2 = new T.Mesh(new T.OctahedronGeometry(.35), new T.MeshBasicMaterial({ color: new T.Color(0x7a5cff).multiplyScalar(1), wireframe: true })); globe2.position.y = 1.7; g.add(globe2); g.userData.spin = [globe, globe2]; return g; };
  F.rack = (col, labelTex) => {
    const g = new T.Group(); box(1.3, 3.3, 1, std(0x12142a, .4, .5), 0, 1.65, 0, g); box(1.18, 3.1, .04, std(0x050610), 0, 1.65, .5, g);
    const N = 28, led = new T.InstancedMesh(BG(.14, .05, .02), new T.MeshBasicMaterial({ color: 0xffffff }), N), d = new T.Object3D();
    for (let i = 0; i < N; i++) { d.position.set(-.45 + (i % 2) * .22, .4 + Math.floor(i / 2) * .2, .53); d.updateMatrix(); led.setMatrixAt(i, d.matrix); led.setColorAt(i, new T.Color(col)); } g.add(led);
    for (let i = 0; i < 8; i++) box(.7, .015, .02, std(0x303450), .15, .5 + i * .35, .52, g);
    const plate = new T.Mesh(new T.PlaneGeometry(1.15, .3), new T.MeshBasicMaterial({ map: labelTex, transparent: true, color: new T.Color(1.4, 1.4, 1.4) })); plate.position.set(0, 3.0, .53); g.add(plate);
    const glow = new T.Mesh(new T.PlaneGeometry(1.5, 3.5), new T.MeshBasicMaterial({ color: new T.Color(col).multiplyScalar(1), transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false })); glow.position.set(0, 1.7, .56); g.add(glow);
    g.userData = { led, glow, col: new T.Color(col) }; return g;
  };
  F.board = tex => { const g = new T.Group(); box(3.2, 1.8, .08, std(0xdfe3f5), 0, 0, 0, g); const m = new T.Mesh(new T.PlaneGeometry(3.0, 1.6), new T.MeshBasicMaterial({ map: tex })); m.position.z = .05; g.add(m); return g; };
  F.bigScreen = (tex, w, h, col) => { const g = new T.Group(); box(w + .2, h + .2, .12, std(0x0a0b16, .3, .5), 0, 0, 0, g); const m = new T.Mesh(new T.PlaneGeometry(w, h), screenMat(tex, 1.15)); m.position.z = .07; g.add(m); box(w + .24, .06, .14, neon(col, 1), 0, h / 2 + .13, 0, g); return g; };
  F.shelf = col => { const g = new T.Group(); box(2.2, 2.4, .4, std(0xefe6d8, .7), 0, 1.2, 0, g); for (let r = 0; r < 4; r++) { for (let i = 0; i < 7; i++) box(.2, .3 + (i % 3) * .08, .25, std([0x7a5cff, 0xb6ff3b, 0xff5c8a, 0x22d3ee][(i + r) % 4], .7), -.85 + i * .28, .35 + r * .55 + .15, .05, g); } box(2.2, .06, .44, neon(col, 1), 0, 2.42, 0, g); return g; };
  F.coffeeTable = () => { const g = new T.Group(); const t = new T.Mesh(new T.CylinderGeometry(.6, .6, .08, 20), std(0xffffff, .3)); t.position.y = .45; g.add(t); const l = new T.Mesh(new T.CylinderGeometry(.08, .15, .45, 8), std(0x2a2d44)); l.position.y = .22; g.add(l); return g; };
  F.beanbag = col => { const m = new T.Mesh(new T.SphereGeometry(.5, 14, 10), std(col, .9)); m.scale.y = .6; m.position.y = .3; return m; };

  F.counter = len => { const g = new T.Group(); box(len, .9, .62, std(0xf4f5f7, .6), 0, .45, 0, g); box(len + .04, .05, .68, std(0x2b2e35, .4), 0, .92, 0, g); box(len * .3, .02, .4, std(0xb9bfc9, .3, .7), -len * .25, .955, 0, g); [.0, .22].forEach((dx, i) => { const b = new T.Mesh(new T.CylinderGeometry(.09, .09, .02, 12), std(0x2b2e35)); b.position.set(len * .25 + dx, .955, 0); g.add(b); }); return g; };
  F.fridge = () => { const g = new T.Group(); box(.9, 1.9, .8, std(0xe6e9ee, .35, .4), 0, .95, 0, g); box(.02, .6, .04, std(0x8d949e), .3, 1.1, .42, g); box(.9, .02, .8, std(0xcfd4dc), 0, 1.28, 0, g); return g; };
  F.stool = () => { const g = new T.Group(); const t = new T.Mesh(new T.CylinderGeometry(.22, .22, .06, 14), std(0x2b2e35)); t.position.y = .62; g.add(t); const l = new T.Mesh(new T.CylinderGeometry(.03, .03, .6, 6), std(0x8d949e)); l.position.y = .3; g.add(l); return g; };
  F.stairs = () => { const g = new T.Group(); for (let i = 0; i < 14; i++) box(.55, .17 * (i + 1), 2.0, std(i % 2 ? 0xe6e9ee : 0xd9dde3, .7), i * .55, .085 * (i + 1), 0, g); box(7.7, .06, .05, std(0x2b2e35), 3.85, 1.45, 1.05, g); box(7.7, .06, .05, std(0x2b2e35), 3.85, 1.45, -1.05, g); return g; };
  F.longTable = (w, d) => { const g = new T.Group(); box(w, .08, d, std(0xf7f8fa, .25, .05), 0, .78, 0, g); box(w * .6, .7, d * .5, std(0xd9dde3, .6), 0, .38, 0, g); box(w + .04, .03, d + .04, std(0xc79a68, .5), 0, .74, 0, g); return g; };
  F.cabinet = (w, h) => { const g = new T.Group(); box(w, h, .5, std(0xefe6d8, .7), 0, h / 2, 0, g); box(w - .08, .02, .02, std(0x8d949e), 0, h * .6, .26, g); box(.02, h - .1, .02, std(0x8d949e), 0, h / 2, .26, g); return g; };
  F.standScreen = (tex, w, h) => { const g = new T.Group(); box(.08, 1.5, .08, std(0x2b2e35), 0, .75, 0, g); box(.6, .04, .4, std(0x2b2e35), 0, .02, 0, g); const s = F.bigScreen(tex, w, h, 0x2b2e35); s.position.set(0, 1.5 + h / 2, .06); g.add(s); return g; };
  HQ.props = { std, neon, box, TX, F, screenMat, hex, tickLive(dt, t) { live.forEach(l => { l.acc += dt; if (l.acc >= l.interval) { l.acc = 0; l.o.redraw(t); } }); } };
})();
