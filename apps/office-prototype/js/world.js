/* CODERSTUFF HQ 3D world — built from the client's floor plan (1 unit ≈ 1 m, building 26 × 18).
   x → east, z → south (toward the camera). Rooms, walls with door gaps, a walkway graph for Aria's escorts, camera director, post. */
(function () {
  const T = THREE, HQ = (window.HQ = window.HQ || {}), D = window.HQ_DATA;
  const { Person, Walker } = HQ.people, { std, neon, box, TX, F, hex } = HQ.props;
  const W = HQ.world = { ok: false, R: {}, hosts: {}, staff: {}, racks: [], cbs: [], low: false, mode: 'overview' };
  try { W.low = localStorage.getItem('hq_quality') === 'low'; } catch (e) {}
  const canvas = document.getElementById('bg');
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas, antialias: W.low, alpha: false, powerPreference: 'high-performance' }); } catch (e) { return; }
  W.ok = true;
  const DPR = Math.min(devicePixelRatio || 1, W.low ? 1.25 : 1.5); renderer.setPixelRatio(DPR);
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1;
  if (!W.low) { renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; }
  const BGC = new T.Color(0xe4eaf2); renderer.setClearColor(BGC, 1);
  const scene = W.scene = new T.Scene(); scene.background = BGC; scene.fog = new T.FogExp2(0xe4eaf2, .0035);
  const camera = W.camera = new T.PerspectiveCamera(50, 1, .1, 700);
  const V = (x, y, z) => new T.Vector3(x, y, z);

  scene.add(new T.HemisphereLight(0xffffff, 0xd9c7ad, 1.7));
  const sun = new T.DirectionalLight(0xfff4e2, 2.0); sun.position.set(-12, 30, 22); sun.target.position.set(0, 0, 0); scene.add(sun, sun.target);
  if (!W.low) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 16, bottom: -16, near: 5, far: 90 }); sun.shadow.bias = -.0004; sun.shadow.normalBias = .04; }

  /* ================= floor-plan rooms (x0,x1,z0,z1) ================= */
  const RM = {
    lobby: [-13, -4.5, -4.5, -1.0], support: [-13, -4.5, -1.0, 2.6], director: [-13, -6.5, 2.6, 9],
    server: [-4.5, -1.4, -6.6, -3.0], tech: [-2.6, 5.0, -3.0, 4.15], marketing: [-2.6, 3.5, 4.15, 9],
    meeting: [6.5, 13, -3.0, 2.4], ceo: [6.5, 13, 2.4, 9], accounts: [6.5, 13, -9, -3.0]
  };
  Object.entries(RM).forEach(([id, [x0, x1, z0, z1]]) => { W.R[id] = { id, x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, col: D.rooms[id].color }; });
  W.extras = [['stairs', -13, -4.5, -9, -4.5], ['kitchen', -1.4, 3.5, -7.6, -3.0], ['wc', -1.4, 3.5, -9, -7.6], ['wc', 3.5, 6.5, -9, -4], ['wc', -6.5, -4.5, 4.7, 9], ['wc', 3.5, 6.5, 4.8, 9], ['lift', -4.5, -1.4, -9, -6.6]];
  const R = W.R;
  const persons = [], walkers = [], pickables = [];
  function addPerson(o, x, z, yaw, pose) { const p = new Person(o); p.group.position.set(x, 0, z); p.group.rotation.y = yaw || 0; if (pose) p.setPose(pose); scene.add(p.group); persons.push(p); pickables.push(p.group); return p; }
  function seatAt(o, x, z, yaw, chair, screen, pose, opt = {}) {
    const p = new Person(o), ws = F.workstation(p, { chair, screen, noDesk: opt.noDesk, sx: opt.sx, hx: opt.hx, hr: opt.hr }); ws.position.set(x, 0, z); ws.rotation.y = yaw; scene.add(ws); persons.push(p); pickables.push(p.group); if (pose) p.setPose(pose); return p;
  }

  /* ================= outside ================= */
  const ground = new T.Mesh(new T.PlaneGeometry(900, 900), new T.MeshStandardMaterial({ color: 0xcdd4dd, roughness: .95 })); ground.rotation.x = -Math.PI / 2; ground.position.y = -.25; ground.receiveShadow = true; scene.add(ground);
  const gridH = new T.GridHelper(900, 300, 0xaab3c0, 0xbcc4cf); gridH.position.y = -.24; gridH.material.transparent = true; gridH.material.opacity = .5; scene.add(gridH);
  const cityU = { uBg: { value: BGC } };
  const cityMat = new T.ShaderMaterial({ uniforms: cityU,
    vertexShader: `varying vec3 vW,vNn; varying float vS,vLY; float hh(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      void main(){ mat4 m=modelMatrix*instanceMatrix; vec4 w=m*vec4(position,1.); vW=w.xyz; vNn=normalize(mat3(m)*normal); vS=hh(instanceMatrix[3].xz); vLY=position.y; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform vec3 uBg; varying vec3 vW,vNn; varying float vS,vLY; float hh(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      void main(){ vec3 n=vNn; float side=step(abs(n.y),.5); vec2 g=abs(n.x)>.5?vec2(vW.z,vW.y):vec2(vW.x,vW.y); vec2 s=g*vec2(.9,.55); vec2 cell=floor(s), f=fract(s);
        float on=step(.74,hh(cell+vS*17.))*step(.2,f.x)*step(f.x,.8)*step(.25,f.y)*step(f.y,.75);
        vec3 col=mix(vec3(.80,.85,.91)-.06*vS,vec3(.48,.60,.76),side*on*.8); col+=side*step(.485,vLY)*.1; col*=abs(n.x)>.5?.88:(n.y>.5?1.05:1.); float d=distance(vW,cameraPosition); col=mix(col,uBg,smoothstep(60.,300.,d)); gl_FragColor=vec4(col,1.); }` });
  const tw = []; for (let x = -200; x <= 200; x += 9) for (let z = -300; z <= 100; z += 9) { if (Math.abs(x) < 34 && z > -34 && z < 34) continue; tw.push([x + (Math.random() - .5) * 3, z + (Math.random() - .5) * 3]); }
  const city = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), cityMat, tw.length), dm = new T.Object3D();
  tw.forEach((p, i) => { const dist = Math.hypot(p[0], p[1]), h = 10 + Math.random() * 30 + dist * .16 * Math.random() * 2, w = 4 + Math.random() * 4; dm.position.set(p[0], -.25 + h / 2, p[1]); dm.scale.set(w, h, w); dm.updateMatrix(); city.setMatrixAt(i, dm.matrix); });
  city.frustumCulled = false; scene.add(city);

  /* ================= building shell ================= */
  const floorTex = TX.wood(); floorTex.repeat.set(26 / 4, 18 / 4);
  const floor = new T.Mesh(new T.BoxGeometry(26.6, .2, 18.6), new T.MeshStandardMaterial({ map: floorTex, roughness: .5, metalness: 0 })); floor.position.set(0, -.1, 0); floor.receiveShadow = true; scene.add(floor);
  function overlay(x0, x1, z0, z1, color, op = 1, y = .012) { const m = new T.Mesh(new T.PlaneGeometry(x1 - x0, z1 - z0), new T.MeshStandardMaterial({ color, roughness: .8, transparent: op < 1, opacity: op })); m.rotation.x = -Math.PI / 2; m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); m.receiveShadow = true; scene.add(m); return m; }
  // tiled service areas + soft room rugs
  W.extras.forEach(([k, x0, x1, z0, z1]) => { if (k === 'wc' || k === 'kitchen' || k === 'lift') overlay(x0, x1, z0, z1, k === 'kitchen' ? 0xe9ecf0 : 0xdfe3e9); });
  overlay(-4.5, -1.4, -6.6, -3.0, 0xd4d8df);
  const rugs = { lobby: [-11.4, -6.0, -3.6, -.9], support: [-12.6, -4.9, -.7, 2.3], tech: [-2.3, 4.8, -2.5, 3.9], marketing: [-2.3, 3.2, 4.4, 8.8], meeting: [6.8, 12.7, -2.8, 2.1], ceo: [6.8, 12.7, 2.7, 8.8], director: [-12.7, -6.8, 2.9, 8.8], accounts: [6.8, 12.7, -8.7, -3.3] };
  Object.entries(rugs).forEach(([id, r]) => overlay(r[0], r[1], r[2], r[3], new T.Color(R[id].col).lerp(new T.Color(0xffffff), .78), .55, .014));
  // walls
  const WH = 2.8, WT = .14, HALF = .95, wallMat = std(0xf7f8fa, .9), railMat = std(0xc9ced6, .5), frameMat = std(0xaeb5c0, .5);
  const glass = new T.MeshStandardMaterial({ color: 0xdbe8f5, transparent: true, opacity: .22, roughness: .1, metalness: .2, depthWrite: false });
  function wall(x0, z0, x1, z1, o = {}) {
    const type = o.type || 'glass', hz = z0 === z1, a = hz ? x0 : z0, b = hz ? x1 : z1, c = hz ? z0 : x0, gaps = (o.gaps || []).slice().sort((p, q) => p[0] - q[0]);
    let pcs = [[a, b]]; gaps.forEach(([g0, g1]) => { pcs = pcs.flatMap(([p0, p1]) => (g1 <= p0 || g0 >= p1) ? [[p0, p1]] : [[p0, g0], [g1, p1]].filter(q => q[1] - q[0] > .01)); });
    const put = (len, h, t, mid, y, m) => { const mesh = hz ? box(len, h, t, m, mid, y, c, scene) : box(t, h, len, m, c, y, mid, scene); return mesh; };
    pcs.forEach(([p0, p1]) => { const len = p1 - p0, mid = (p0 + p1) / 2;
      if (type === 'solid') put(len, WH, WT, mid, WH / 2, wallMat);
      else { put(len, HALF, WT, mid, HALF / 2, wallMat); put(len, WH - HALF, WT * .5, mid, (HALF + WH) / 2, glass); put(len, .04, WT + .02, mid, WH, railMat); } });
    gaps.forEach(([g0, g1]) => { const m = (g0 + g1) / 2, l = g1 - g0; put(l + .1, .05, WT + .03, m, 2.2, frameMat); put(.05, 2.2, WT + .03, g0, 1.1, frameMat); put(.05, 2.2, WT + .03, g1, 1.1, frameMat); });
  }
  // exterior
  wall(-13, -9, 13, -9, { type: 'solid' }); wall(-13, -9, -13, 9, { type: 'solid' }); wall(13, -9, 13, 9, { type: 'solid' }); wall(-13, 9, 13, 9);
  // west block
  wall(-13, -4.5, -4.5, -4.5, { type: 'solid' });                         // reception back wall (stairs behind)
  wall(-4.5, -9, -4.5, -1.0, { type: 'glass', gaps: [[-2.8, -1.4]] });       // reception east wall + door
  wall(-13, -1.0, -4.5, -1.0);                                              // reception | support
  wall(-4.5, -1.0, -4.5, 2.6, { gaps: [[-.1, 1.1]] });                       // support east wall + door
  wall(-13, 2.6, -4.5, 2.6);                                                // support | director
  wall(-6.5, 2.6, -6.5, 9, { gaps: [[3.2, 4.4]] });                          // director east wall + door
  wall(-6.5, 4.7, -4.5, 4.7, { type: 'solid' });                             // wc (west) north wall
  wall(-4.5, 4.7, -4.5, 9, { type: 'solid' });                               // wc (west) east wall
  // server / kitchen / top
  wall(-4.5, -6.6, -1.4, -6.6, { type: 'solid' }); wall(-1.4, -9, -1.4, -3.0, { type: 'solid' });
  wall(-4.5, -3.0, -1.4, -3.0, { type: 'glass', gaps: [[-4.0, -3.1]] });      // server south wall + door
  wall(-1.4, -3.0, 3.5, -3.0, { type: 'solid', gaps: [[.5, 1.9]] });         // kitchen south wall + door
  wall(-1.4, -7.6, 3.5, -7.6, { type: 'solid' }); wall(3.5, -9, 3.5, -3.0, { type: 'solid' }); wall(3.5, -4, 6.5, -4, { type: 'solid' });
  // central: marketing + toilet
  wall(-2.6, 4.15, 3.5, 4.15); wall(-2.6, 4.15, -2.6, 9, { gaps: [[5.0, 6.2]] }); wall(3.5, 4.15, 3.5, 9, { type: 'solid' }); wall(3.5, 4.8, 6.5, 4.8, { type: 'solid' });
  // east wall of corridor / doors
  wall(6.5, -9, 6.5, 9, { type: 'glass', gaps: [[-3.95, -3.0], [-2.7, -1.5], [2.8, 3.95]] });
  wall(6.5, -3.0, 13, -3.0); wall(6.5, 2.4, 13, 2.4);
  /* stairs + lift */
  { const st = F.stairs(); st.position.set(-12.2, 0, -7.0); scene.add(st); const lf = new T.Mesh(new T.PlaneGeometry(2.4, 2.2), std(0xc9ced6, .3, .8)); lf.position.set(-2.95, 1.2, -6.5); scene.add(lf); box(.04, 2.2, .06, frameMat, -2.95, 1.2, -6.5, scene); }

  /* ================= lights ================= */
  Object.values(R).forEach(r => { const l = new T.PointLight(0xfff1de, 9, 12, 2); l.position.set(r.cx, 2.7, r.cz); scene.add(l); r.light = l; r.lightBase = 9; r.lightTarget = 9; });

  /* ================= textures for screens ================= */
  const SC = { code1: TX.code(3), code2: TX.code(11), code3: TX.code(21), chart: TX.chart(2), chart2: TX.chart(8), design: TX.design(), mail: TX.mail(), tickets: TX.tickets() };
  const S = k => SC[k].tex, pal = [0x2b2e35, 0x7b828e, 0xdadde3];

  /* ================= Reception ================= */
  { const r = R.lobby; const logo = TX.logo('CODERSTUFF </>', '#2563ff');
    const lp = new T.Mesh(new T.PlaneGeometry(6.2, 1.55), new T.MeshBasicMaterial({ map: logo.tex, transparent: true })); lp.position.set(-8.4, 1.75, -4.4); scene.add(lp);
    const rec = F.reception(TX.label('CODERSTUFF', '#2563ff', 'RECEPTION').tex); rec.scale.x = .55; rec.position.set(-11.0, 0, -2.1); rec.rotation.y = Math.PI / 2; scene.add(rec); W.recOrb = rec.userData.orb;
    const sofa = F.sofa(); sofa.scale.setScalar(.85); sofa.position.set(-8.0, 0, -3.7); scene.add(sofa);
    [[-12.5, -4.1], [-4.9, -4.1], [-12.5, -1.4]].forEach(([x, z]) => { const p = F.plant(1.0); p.position.set(x, 0, z); scene.add(p); });
    const sam = new Person(D.staff.lobby[0]); sam.group.position.set(-8.0, -.1, -3.5); sam.group.rotation.y = 0; scene.add(sam.group); sam.setPose('sit'); sam.seated = true; persons.push(sam); pickables.push(sam.group); }
  /* ================= Support (Executive Room row) ================= */
  { const r = R.support, st = D.staff.support, scr = ['tickets', 'mail', 'code1', 'tickets', 'mail', 'code2']; W.staff.support = [];
    st.forEach((o, i) => { W.staff.support.push(seatAt(o, -12.0 + i * 1.38, 1.1, 0, pal[i % 3], S(scr[i]), null, { sx: .8, hx: -.9, hr: .35 })); }); W.hosts.support = W.staff.support[0];
    const bs = F.bigScreen(TX.stats().tex, 3.6, 1.7, r.col); bs.rotation.y = Math.PI / 2; bs.position.set(-12.9, 1.9, -.1); scene.add(bs);
    const pl = F.plant(1.0); pl.position.set(-4.9, 0, -.5); scene.add(pl); }
  /* ================= Director ================= */
  { const r = R.director, st = D.staff.director;
    const dir = new Person(st[0]); const ch = F.chair(0); ch.position.set(0, 0, -.2); const g = new T.Group(); g.add(ch, dir.group); g.position.set(-9.0, 0, 5.9); scene.add(g); dir.sitDown(.44); dir.setPose('sit'); persons.push(dir); pickables.push(dir.group);
    const desk = F.desk(); desk.scale.x = 1.5; desk.position.set(-9.0, 0, 6.85); scene.add(desk); const lp = F.laptop(); lp.position.set(-9.0, .79, 6.85); lp.rotation.y = Math.PI; scene.add(lp);
    const asst = addPerson(st[1], -11.6, 4.6, .4, 'stand'); W.staff.director = [dir, asst]; W.hosts.director = dir;
    const sofa = F.sofa(); sofa.scale.setScalar(.85); sofa.position.set(-11.2, 0, 3.4); scene.add(sofa);
    const cab = F.cabinet(2.0, 1.4); cab.position.set(-12.7, 0, 7.4); cab.rotation.y = Math.PI / 2; scene.add(cab); const pl = F.plant(1.1); pl.position.set(-7.2, 0, 8.4); scene.add(pl); }
  /* ================= Server room (stack) ================= */
  { const r = R.server, st = D.staff.server[0];
    D.stack.forEach((s, i) => { const rk = F.rack(s.color, TX.label(s.name.toUpperCase(), hex(s.color), null, true).tex); rk.scale.setScalar(.5); rk.position.set(-3.85 + (i % 3) * .9, 0, i < 3 ? -6.1 : -4.75); scene.add(rk); rk.traverse(m => { if (m.isMesh) m.userData.rack = i; }); pickables.push(rk); W.racks.push(rk); });
    const adm = addPerson(st, -2.0, -4.0, Math.PI * .8, 'present'); W.staff.server = [adm]; W.hosts.server = adm; }
  /* ================= Kitchen ================= */
  { const c = F.counter(3.6); c.position.set(.9, 0, -7.2); scene.add(c); const fr = F.fridge(); fr.position.set(3.0, 0, -7.1); scene.add(fr);
    [-.2, .7, 1.6].forEach(x => { const s = F.stool(); s.position.set(x, 0, -6.45); scene.add(s); });
    const tb = F.coffeeTable(); tb.position.set(2.3, 0, -4.6); tb.scale.setScalar(.9); scene.add(tb); [[1.6, -4.6], [3.0, -4.6]].forEach(([x, z]) => { const ch = F.chair(1); ch.position.set(x, 0, z); ch.rotation.y = x < 2.3 ? Math.PI / 2 : -Math.PI / 2; scene.add(ch); });
    addPerson(D.staff.kitchen[0], .6, -5.5, .3, 'stand'); const pl = F.plant(.9); pl.position.set(-.8, 0, -3.6); scene.add(pl); }
  /* ================= Tech (Work Station Area) ================= */
  { const r = R.tech, st = D.staff.tech, scr = ['code1', 'code2', 'design', 'chart', 'code3', 'mail', 'code1', 'chart', 'design', 'code2', 'mail'], xs = [-1.35, .35, 2.05, 3.75]; W.staff.tech = [];
    const spots = []; xs.forEach(x => spots.push([x, -1.2, 0])); xs.forEach(x => spots.push([x, 1.5, Math.PI])); [-1.25, .45, 2.15].forEach(x => spots.push([x, 2.7, 0]));
    spots.forEach((p, i) => { if (!st[i]) return; W.staff.tech.push(seatAt(st[i], p[0], p[1], p[2], pal[i % 3], S(scr[i]), null, { sx: .9, hx: p[2] ? .95 : -.95, hr: p[2] ? -.45 : .45 })); }); W.hosts.tech = W.staff.tech[0];
    const s1 = F.standScreen(SC.code3.tex, 1.5, .9); s1.position.set(5.5, 0, -1.0); s1.rotation.y = -.5; scene.add(s1);
    const pl = F.plant(1.0); pl.position.set(-2.1, 0, -2.5); scene.add(pl); const pl2 = F.plant(1.0); pl2.position.set(4.7, 0, 3.6); scene.add(pl2);
    const cs = F.bigScreen(SC.chart2.tex, 1.5, .9, r.col); cs.position.set(2.8, 1.9, -2.92); scene.add(cs); const cs2 = F.bigScreen(SC.code2.tex, 1.5, .9, r.col); cs2.position.set(-.5, 1.9, -2.92); scene.add(cs2); }
  /* ================= Marketing / Sales ================= */
  { const r = R.marketing, st = D.staff.marketing, scr = ['chart', 'mail', 'design', 'chart2', 'design', 'mail'], xs = [-.8, .8, 2.4]; W.staff.marketing = []; const spots = [];
    xs.forEach(x => spots.push([x, 5.1, 0])); xs.forEach(x => spots.push([x, 8.0, Math.PI]));
    spots.forEach((p, i) => { W.staff.marketing.push(seatAt(st[i], p[0], p[1], p[2], pal[(i + 1) % 3], S(scr[i]), null, { sx: .9, hx: p[2] ? .95 : -.95, hr: p[2] ? -.45 : .45 })); }); W.hosts.marketing = W.staff.marketing[0];
    const bd = F.board(TX.board().tex); bd.scale.setScalar(.75); bd.rotation.y = -Math.PI / 2; bd.position.set(3.4, 1.6, 7.0); scene.add(bd);
    [[-2.1, 8.4], [-1.3, 8.5]].forEach(([x, z], i) => { const b = F.beanbag([0xe11d63, 0x7a5cff][i]); b.position.set(x, 0, z); b.scale.setScalar(.8); scene.add(b); }); }
  /* ================= Conference (Project Studio) ================= */
  { const r = R.meeting, st = D.staff.meeting, cx = 8.9, cz = -.45;
    const tb = F.longTable(2.3, 3.4); tb.position.set(cx, 0, cz); scene.add(tb);
    const g1 = new T.Mesh(new T.IcosahedronGeometry(.45, 1), new T.MeshBasicMaterial({ color: new T.Color(0xf59e0b), wireframe: true })), g2 = new T.Mesh(new T.OctahedronGeometry(.25), new T.MeshBasicMaterial({ color: new T.Color(0x2563ff), wireframe: true })); g1.position.set(cx, 1.5, cz); g2.position.copy(g1.position); scene.add(g1, g2); W.holo = { userData: { spin: [g1, g2] } };
    const a = seatAt(st[0], cx - 1.55, cz - .3, Math.PI / 2, pal[0], null, 'sit', { noDesk: true }), b = seatAt(st[1], cx + 1.55, cz + .5, -Math.PI / 2, pal[1], null, 'sit', { noDesk: true }); a.setPose('sit'); b.setPose('sit'); W.staff.meeting = [a, b]; W.hosts.meeting = a;
    [[-1.55, -1.3, 90], [-1.55, .7, 90], [1.55, -1.3, -90], [1.55, -.3, -90], [1.55, 1.2, -90]].forEach(([dx, dz, yaw]) => { const c = F.chair(pal[1] ? 1 : 0); c.position.set(cx + dx, 0, cz + dz); c.rotation.y = yaw * Math.PI / 180 + Math.PI; scene.add(c); });
    const sc = F.bigScreen(TX.kickoff().tex, 3.2, 1.6, r.col); sc.rotation.y = -Math.PI / 2; sc.position.set(12.85, 1.9, cz); scene.add(sc);
    const pl = F.plant(1.1); pl.position.set(12.3, 0, 1.8); scene.add(pl); const pl2 = F.plant(1.0); pl2.position.set(7.0, 0, 1.8); scene.add(pl2); }
  /* ================= MD / CEO ================= */
  { const r = R.ceo, st = D.staff.ceo, cx = 10.6;
    const win = new T.Mesh(new T.PlaneGeometry(5.6, 2.0), new T.MeshBasicMaterial({ map: TX.city().tex })); win.rotation.y = -Math.PI / 2; win.position.set(12.93, 1.7, 6.0); scene.add(win); box(.06, .08, 5.8, frameMat, 12.92, 2.75, 6.0, scene); box(.06, .08, 5.8, frameMat, 12.92, .65, 6.0, scene);
    [9.2, 11.9].forEach(x => { const sf = F.sofa(); sf.scale.setScalar(.85); sf.position.set(x, 0, 3.05); scene.add(sf); });
    const dk = new T.Group(); box(3.6, .1, 1.3, std(0x6b4a30, .35, .1), 0, .8, 0, dk); box(3.4, .72, 1.1, std(0x4d3422, .5), 0, .4, 0, dk); box(3.2, .06, .04, neon(0xe8b04a, 1), 0, .5, .56, dk);
    const nm = new T.Mesh(new T.PlaneGeometry(1.2, .3), new T.MeshBasicMaterial({ map: TX.label('M. U. HOSSEN', '#e8b04a', 'FOUNDER & CEO', true).tex, transparent: true })); nm.position.set(0, .86, .5); nm.rotation.x = -.5; dk.add(nm); dk.position.set(cx, 0, 7.3); scene.add(dk);
    const ceo = new Person(st[0]); const ch = F.chair(0); ch.position.set(0, 0, -.2); ch.scale.set(1.2, 1.35, 1.2); const g = new T.Group(); g.add(ch, ceo.group); g.position.set(cx, 0, 6.3); scene.add(g); ceo.sitDown(.46); ceo.setPose('sit'); persons.push(ceo); pickables.push(ceo.group);
    const lp = F.laptop(); lp.position.set(cx + .7, .86, 7.2); lp.rotation.y = Math.PI; scene.add(lp);
    const asst = addPerson(st[1], 12.2, 5.0, -.7, 'stand'); W.staff.ceo = [ceo, asst]; W.hosts.ceo = ceo;
    const cab = F.cabinet(2.0, 1.5); cab.position.set(6.8, 0, 6.2); cab.rotation.y = -Math.PI / 2; scene.add(cab); const pl = F.plant(1.2); pl.position.set(7.2, 0, 8.4); scene.add(pl); const pl2 = F.plant(1.0); pl2.position.set(12.4, 0, 8.4); scene.add(pl2); }
  /* ================= Accounts & HR ================= */
  { const r = R.accounts, st = D.staff.accounts, scr = ['chart', 'mail', 'design', 'chart2']; W.staff.accounts = [];
    [[8.4, -7.7, 0], [10.9, -7.7, 0], [8.4, -4.5, Math.PI], [10.9, -4.5, Math.PI]].forEach((p, i) => W.staff.accounts.push(seatAt(st[i], p[0], p[1], p[2], pal[i % 3], S(scr[i]), null, { sx: .9, hx: p[2] ? .95 : -.95, hr: p[2] ? -.45 : .45 }))); W.hosts.accounts = W.staff.accounts[0];
    const cab = F.cabinet(2.4, 1.6); cab.position.set(12.6, 0, -6.4); cab.rotation.y = -Math.PI / 2; scene.add(cab); const pl = F.plant(1.0); pl.position.set(7.1, 0, -3.5); scene.add(pl); }
  /* ================= guide + visitor + hallway life ================= */
  W.aria = new Walker(new Person({ name: D.aria.name, role: D.aria.role, quote: D.aria.quote, skin: 0xf0c3a0, hair: 0x2a1a12, shirt: 0xffffff, tie: 0x0f766e, pants: 0x24262c, style: 'pony', headset: true }));
  W.visitor = new Walker(new Person({ name: 'You', role: 'Visitor', quote: 'Looking around…', skin: 0xe0ac86, hair: 0x15110e, shirt: 0xcfe3f5, tie: 0x1b2a49, pants: 0x1f2a44, style: 'short' }));
  [W.aria, W.visitor].forEach(w => { scene.add(w.p.group); persons.push(w.p); walkers.push(w); pickables.push(w.p.group); });
  const HOME_A = V(-12.2, 0, -2.1), HOME_V = V(-9.2, 0, -2.1);
  W.aria.place(HOME_A.x, HOME_A.z, Math.PI / 2); W.visitor.place(HOME_V.x, HOME_V.z, -Math.PI / 2); W.visitor.p.group.visible = false;
  { const p = new Person(D.staff.hall[0]); scene.add(p.group); persons.push(p); pickables.push(p.group); const w = new Walker(p); walkers.push(w); w.patrol = [V(5.6, 0, -3.0), V(5.6, 0, 2.6)]; w.pspeed = 1.5; w.place(5.6, 2.6, 0); w.wait = 1; }

  /* ================= walkway graph ================= */
  const N = { H0: V(-3.55, 0, -2.1), H1: V(-3.55, 0, .5), H2: V(-3.55, 0, 3.8), H3: V(-3.55, 0, 5.6), N1: V(1.2, 0, -2.1), N2: V(5.6, 0, -2.1), E1: V(5.6, 0, -3.45), E2: V(5.6, 0, 3.35) };
  const EDGES = [['H0', 'H1'], ['H1', 'H2'], ['H2', 'H3'], ['H0', 'N1'], ['N1', 'N2'], ['N2', 'E1'], ['N2', 'E2']];
  // room attachments: hub + points from hub into the room (last = standing spot)
  const ATT = {
    lobby: ['H0', [V(-4.5, 0, -2.1), V(-6.0, 0, -2.1), V(-9.2, 0, -2.1)]],
    support: ['H1', [V(-4.5, 0, .5), V(-5.6, 0, .5), V(-5.6, 0, -.25), V(-8.4, 0, -.25)]],
    server: ['H0', [V(-3.55, 0, -3.0), V(-3.55, 0, -3.8)]],
    tech: ['N1', []],
    marketing: ['H3', [V(-2.6, 0, 5.6), V(-1.8, 0, 5.6), V(-1.8, 0, 7.0)]],
    director: ['H2', [V(-6.5, 0, 3.8), V(-8.3, 0, 3.8), V(-8.3, 0, 4.9)]],
    meeting: ['N2', [V(6.5, 0, -2.1), V(7.6, 0, -2.1), V(8.9, 0, -2.2)]],
    ceo: ['E2', [V(6.5, 0, 3.35), V(8.0, 0, 3.35), V(8.0, 0, 5.8)]],
    accounts: ['E1', [V(6.5, 0, -3.45), V(7.5, 0, -3.45), V(9.4, 0, -3.45)]]
  };
  const END_YAW = { lobby: -Math.PI / 2, support: 0, server: Math.PI, tech: 0, marketing: Math.PI / 2, director: 0, meeting: 0, ceo: Math.PI / 2, accounts: Math.PI };
  function hubPath(a, b) {
    const dist = {}, prev = {}, q = Object.keys(N); q.forEach(k => dist[k] = Infinity); dist[a] = 0;
    while (q.length) { q.sort((x, y) => dist[x] - dist[y]); const u = q.shift(); if (u === b) break; EDGES.forEach(([p, r]) => { const v = p === u ? r : r === u ? p : null; if (!v || !q.includes(v)) return; const d = dist[u] + N[u].distanceTo(N[v]); if (d < dist[v]) { dist[v] = d; prev[v] = u; } }); }
    const out = []; for (let u = b; u; u = prev[u]) out.unshift(N[u].clone()); return out;
  }
  W.pathFor = (from, to) => { const [ha, ea] = ATT[from], [hb, eb] = ATT[to]; const pts = [...ea.slice().reverse().map(p => p.clone()), ...hubPath(ha, hb), ...eb.map(p => p.clone())]; return pts.filter((p, i) => !i || p.distanceTo(pts[i - 1]) > .01); };

  /* ================= shadows ================= */
  scene.traverse(m => { if (m.isMesh && m.material && m.material.isMeshStandardMaterial && !m.material.transparent) { m.castShadow = true; m.receiveShadow = true; } });
  persons.forEach(p => p.group.traverse(m => { if (m.isMesh && m.material.isMeshStandardMaterial) { m.castShadow = true; m.receiveShadow = false; } }));

  /* ================= camera director ================= */
  const camPos = V(0, 40, 36), camLook = V(0, 0, 0), tPos = V(0, 24.5, 20.5), tLook = V(0, 0, .5);
  let follow = false, panelK = 0, panelT = 0, yaw = 0, pitch = 0, zoom = 1, tyaw = 0, tpitch = 0, tzoom = 1, tSmooth = 1.7, drag = null; const mouse = { x: 0, y: 0 };
  const fwd = V(0, 0, -1), Y = V(0, 1, 0);
  W.shots = { overview: () => [V(0, 24.5, 20.5), V(0, 0, .5)] };
  W.roomShot = id => { const r = R[id], size = Math.max(r.w * .62, r.d * 1.15), dist = Math.max(9, size + 5.5); if (id === 'lobby') return [V(-8.2, 9.5, 3.4), V(-8.2, .8, -2.6)]; return [V(r.cx, dist * .78, r.cz + dist * .62), V(r.cx, .8, r.cz)]; };
  W.setShot = (name, smooth) => { const s = name in W.shots ? W.shots[name]() : W.roomShot(name); tPos.copy(s[0]); tLook.copy(s[1]); follow = false; tyaw = tpitch = 0; tzoom = 1; tSmooth = smooth || 1.7; W.mode = name; };
  W.setPanel = on => { panelT = on ? 1 : 0; };
  W.setFollow = on => { follow = on; if (on) tSmooth = 3.2; };
  W.snap = () => { camPos.copy(tPos); camLook.copy(tLook); };
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0, yaw: tyaw, pitch: tpitch }; });
  addEventListener('pointerup', e => { if (drag && drag.moved < 6 && e.target === canvas) { const pk = W.pick(e.clientX, e.clientY); W.onClick && W.onClick(pk, e); } drag = null; });
  addEventListener('pointermove', e => {
    mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = -(e.clientY / innerHeight * 2 - 1);
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy)); if (!follow) { tyaw = Math.max(-1, Math.min(1, drag.yaw - dx * .004)); tpitch = Math.max(-.35, Math.min(.4, drag.pitch + dy * .003)); } }
    else if (e.target === canvas) { const now = performance.now(); if (now - (W._ht || 0) > 60) { W._ht = now; const pk = W.pick(e.clientX, e.clientY); W.onHover && W.onHover(pk, e.clientX, e.clientY); } }
  });
  canvas.addEventListener('wheel', e => { if (follow) return; tzoom = Math.max(.5, Math.min(1.35, tzoom + e.deltaY * .0008)); e.preventDefault(); }, { passive: false });
  const ray = new T.Raycaster(), ndc = new T.Vector2();
  W.pick = (cx, cy) => { ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight * 2 - 1)); ray.setFromCamera(ndc, camera); const hits = ray.intersectObjects(pickables, true); for (const h of hits) { if (!h.object.isMesh) continue; if (h.object.userData.person) return { type: 'person', person: h.object.userData.person }; if (h.object.userData.rack != null) return { type: 'rack', i: h.object.userData.rack }; } return null; };
  W.project = v => { const p = v.clone().project(camera); return { x: (p.x * .5 + .5) * innerWidth, y: (-p.y * .5 + .5) * innerHeight, vis: p.z < 1 }; };
  W.onFrame = cb => W.cbs.push(cb);

  /* ================= guided walking ================= */
  W.zone = 'lobby';
  function offsetPoly(pts, d) { return pts.map((p, i) => { const a = pts[i - 1] || p, b = pts[i + 1] || p; const n1 = a === p ? null : V(-(p.z - a.z), 0, p.x - a.x).normalize(), n2 = b === p ? null : V(-(b.z - p.z), 0, b.x - p.x).normalize(); const n = n1 && n2 ? n1.add(n2).normalize() : (n1 || n2 || V(1, 0, 0)); return p.clone().addScaledVector(n, d); }); }
  W.guide = (from, to) => new Promise(res => {
    if (from === to) return res();
    const path = W.pathFor(from, to); W.visitor.p.group.visible = true;
    const toLobby = to === 'lobby', endA = toLobby ? [V(-11.2, 0, -2.1), HOME_A] : [], LAT = .42;
    const pa = [W.aria.pos.clone().setY(0), ...offsetPoly(path, LAT), ...endA], pv = [W.visitor.pos.clone().setY(0), ...offsetPoly(path, -LAT)];
    const yA = toLobby ? Math.PI / 2 : END_YAW[to], yV = END_YAW[to];
    if (pa.length > 1) { const d0 = pa[1].clone().sub(pa[0]).setY(0); if (d0.lengthSq() > .01) fwd.copy(d0.normalize()); }
    let done = 0; const fin = () => { if (++done === 2) { W.zone = to; res(); } };
    W.aria.go(pa, { onDone: fin, endYaw: yA, speed: 3 }); W.visitor.go(pv, { delay: .5, onDone: fin, endYaw: yV, speed: 3 });
    W.drawRoute(path);
  });
  W.skipWalk = () => { W.aria.skip(); W.visitor.skip(); };
  W.walking = () => W.aria.moving || W.visitor.moving;
  const routeMat = new T.MeshBasicMaterial({ color: new T.Color(0x2563ff), transparent: true, opacity: .85 }); let routeMesh = null;
  W.drawRoute = path => { W.clearRoute(); const pts = path.map(p => V(p.x, .07, p.z)); if (pts.length < 2) return; const crv = new T.CatmullRomCurve3(pts, false, 'catmullrom', .02); routeMesh = new T.Mesh(new T.TubeGeometry(crv, 120, .04, 6, false), routeMat); scene.add(routeMesh); };
  W.clearRoute = () => { if (routeMesh) { scene.remove(routeMesh); routeMesh.geometry.dispose(); routeMesh = null; } };
  W.setActiveRoom = id => { Object.values(R).forEach(r => { r.lightTarget = id == null ? r.lightBase : (r.id === id ? r.lightBase * 1.5 : r.lightBase * .8); }); };
  W.hostWave = id => { const h = W.hosts[id]; if (!h) return; const prev = h.pose; h.setPose('wave'); setTimeout(() => h.setPose(prev), 3200); };
  W.selectRack = i => { W.rackSel = i; };
  W.spotlight = p => { persons.forEach(x => x.spotlight(false)); if (p) p.spotlight(true, 5000); };

  /* ================= post ================= */
  const rt = new T.WebGLRenderTarget(4, 4, { samples: 4, type: T.HalfFloatType });
  const post = new T.ShaderMaterial({ uniforms: { tD: { value: rt.texture }, uR: { value: new T.Vector2(1, 1) }, uT: { value: 0 } }, depthTest: false, depthWrite: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `uniform sampler2D tD; uniform vec2 uR; uniform float uT; varying vec2 vUv;
      float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      vec3 br(vec2 uv){ return max(texture2D(tD,uv).rgb-vec3(1.6),0.); }
      void main(){ vec2 d=vUv-.5; float r=length(d); vec3 col=texture2D(tD,vUv).rgb; col.r=texture2D(tD,vUv+d*.0012*r*2.).r; col.b=texture2D(tD,vUv-d*.0012*r*2.).b;
        vec3 bl=vec3(0.); for(int i=0;i<8;i++){ float a=float(i)*.7854; vec2 o=vec2(cos(a),sin(a)); bl+=br(vUv+o*.005)+br(vUv+o*.014)*.7+br(vUv+o*.03)*.45; } bl/=8.; col+=bl*.5;
        col=(col*(2.51*col+.03))/(col*(2.43*col+.59)+.14); col=clamp(col,0.,1.);
        col*=1.-smoothstep(.55,1.,r*1.2)*.16; col=pow(col,vec3(.4545)); col+=(h(vUv*uR+fract(uT))-.5)*.015; gl_FragColor=vec4(col,1.); }` });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), post); quad.frustumCulled = false; const qScene = new T.Scene(); qScene.add(quad); const qCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); rt.setSize(Math.floor(w * DPR), Math.floor(h * DPR)); post.uniforms.uR.value.set(w * DPR, h * DPR); camera.aspect = w / h; camera.updateProjectionMatrix(); lastVO = ''; }
  addEventListener('resize', resize);

  /* ================= loop ================= */
  const clock = new T.Clock(); let lastT = 0, ledAcc = 0, lastVO = '';
  const tmpOff = V(0, 0, 0), right = V(1, 0, 0); resize();
  function frame() {
    const t = clock.getElapsedTime(), dt = Math.min(.08, t - lastT); lastT = t;
    walkers.forEach(w => w.update(dt)); persons.forEach(p => p.update(t, dt)); HQ.props.tickLive(dt, t);
    if (W.recOrb) W.recOrb.rotation.y = t; if (W.holo) { W.holo.userData.spin[0].rotation.y = t * .6; W.holo.userData.spin[1].rotation.y = -t * .9; W.holo.userData.spin[1].rotation.x = t * .5; }
    Object.values(R).forEach(r => { r.light.intensity += (r.lightTarget - r.light.intensity) * (1 - Math.exp(-dt * 3)); });
    ledAcc += dt; const doLed = ledAcc > .16; if (doLed) ledAcc = 0;
    W.racks.forEach((rk, i) => { const u = rk.userData; if (doLed) { for (let k = 0; k < 28; k++) { const on = Math.random() > .22; u.led.setColorAt(k, on ? (Math.random() > .93 ? new T.Color(0xffffff) : u.col.clone()) : new T.Color(0x14162a)); } u.led.instanceColor.needsUpdate = true; } const sel = W.rackSel === i; u.glow.material.opacity += ((sel ? .22 + Math.sin(t * 5) * .06 : 0) - u.glow.material.opacity) * .15; });
    let dPos, dLook, k = tSmooth;
    if (follow) { const ar = W.aria; if (ar.moving && ar.tan.lengthSq() > 0) fwd.lerp(ar.tan, 1 - Math.exp(-dt * 2.2)).normalize(); dPos = V(ar.pos.x - fwd.x * 6, 4.8, ar.pos.z - fwd.z * 6); dLook = V(ar.pos.x + fwd.x * 2, 1.0, ar.pos.z + fwd.z * 2); k = 3.2; }
    else { dPos = tPos.clone(); dLook = tLook.clone(); }
    const a = 1 - Math.exp(-dt * k); camPos.lerp(dPos, a); camLook.lerp(dLook, a);
    const ds = 1 - Math.exp(-dt * 4); yaw += (tyaw - yaw) * ds; pitch += (tpitch - pitch) * ds; zoom += (tzoom - zoom) * ds;
    const idle = W.mode === 'overview' && !follow ? Math.sin(t * .12) * .3 : (follow || drag ? 0 : mouse.x * -.05);
    tmpOff.copy(camPos).sub(camLook).multiplyScalar(zoom).applyAxisAngle(Y, yaw + idle); right.crossVectors(Y, tmpOff).normalize(); tmpOff.applyAxisAngle(right, pitch + (follow || drag ? 0 : mouse.y * .02));
    camera.position.copy(camLook).add(tmpOff); camera.lookAt(camLook);
    panelK += (panelT - panelK) * (1 - Math.exp(-dt * 4)); const w = innerWidth, h = innerHeight, mob = w < 800;
    const ox = mob ? 0 : Math.round(panelK * Math.min(460, w * .42) * .5), oy = mob ? Math.round(panelK * h * .27) : 0, key = ox + ':' + oy;
    if (key !== lastVO) { lastVO = key; if (ox || oy) camera.setViewOffset(w, h, ox, oy, w, h); else camera.clearViewOffset(); }
    W.cbs.forEach(cb => cb(t, dt));
    post.uniforms.uT.value = t;
    if (W.low) renderer.render(scene, camera); else { renderer.setRenderTarget(rt); renderer.render(scene, camera); renderer.setRenderTarget(null); renderer.render(qScene, qCam); }
    requestAnimationFrame(frame);
  }
  W.setShot('overview'); W.snap(); camPos.set(0, 42, 38); frame();
})();
