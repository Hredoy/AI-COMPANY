/* Procedural chibi characters (no assets) + path walkers. Person faces +Z when yaw = 0. */
(function () {
  const T = THREE, HQ = (window.HQ = window.HQ || {});
  const G = {
    torso: new T.CapsuleGeometry(.21, .3, 4, 12), head: new T.SphereGeometry(.29, 24, 18),
    thigh: new T.CapsuleGeometry(.095, .16, 4, 8), shin: new T.CapsuleGeometry(.085, .16, 4, 8), foot: new T.BoxGeometry(.17, .09, .3),
    arm: new T.CapsuleGeometry(.07, .24, 4, 8), hand: new T.SphereGeometry(.075, 10, 8), eye: new T.SphereGeometry(.036, 8, 6),
    hair: new T.SphereGeometry(.315, 24, 14, 0, Math.PI * 2, 0, Math.PI * .56), ball: new T.SphereGeometry(.11, 10, 8), back: new T.CapsuleGeometry(.14, .26, 4, 8),
    glass: new T.TorusGeometry(.075, .012, 6, 14), band: new T.TorusGeometry(.31, .02, 6, 20, Math.PI), cup: new T.CylinderGeometry(.07, .07, .06, 10),
    smile: new T.TorusGeometry(.06, .012, 5, 10, Math.PI), ring: new T.TorusGeometry(.36, .03, 8, 32), tie: new T.BoxGeometry(.07, .26, .03), knot: new T.BoxGeometry(.095, .07, .05), belt: new T.BoxGeometry(.46, .06, .34), collar: new T.BoxGeometry(.12, .05, .07), mic: new T.BoxGeometry(.015, .015, .2)
  };
  const mats = {};
  const M = (hex, r = .65) => mats[hex + ':' + r] || (mats[hex + ':' + r] = new T.MeshStandardMaterial({ color: hex, roughness: r, metalness: .04 }));
  const DARK = new T.MeshBasicMaterial({ color: 0x14141c });
  const damp = (a, b, k) => a + (b - a) * k;
  const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

  class Person {
    constructor(o) {
      this.o = o; this.info = { name: o.name, role: o.role, quote: o.quote };
      const g = this.group = new T.Group(); g.userData.person = this;
      this.pose = 'stand'; this.seed = Math.random() * 10; this.ph = 0; this.walkRate = 9; this.sit = 0;
      const skin = M(o.skin || 0xf1c7a0, .8), shirt = M(o.shirt || 0x7a5cff), pants = M(o.pants || 0x24262c), hairM = M(o.hair || 0x2a1a12, .9);
      const hips = this.hips = new T.Group(); hips.position.y = .6; g.add(hips);
      const torso = new T.Mesh(G.torso, shirt); torso.position.y = .36; hips.add(torso);
      const belt = new T.Mesh(G.belt, M(0x14151a, .5)); belt.position.y = .05; hips.add(belt);
      if (o.tie !== false) { const tc = M(o.tie || 0x1b2a49, .45), tie = new T.Mesh(G.tie, tc); tie.position.set(0, .42, .205); hips.add(tie); const kn = new T.Mesh(G.knot, tc); kn.position.set(0, .56, .2); hips.add(kn); }
      [-1, 1].forEach(sd => { const c = new T.Mesh(G.collar, M(0xffffff, .6)); c.position.set(sd * .075, .68, .17); c.rotation.z = -sd * .55; hips.add(c); });
      const mkLeg = x => {
        const hip = new T.Group(); hip.position.set(x, 0, 0); hips.add(hip);
        const th = new T.Mesh(G.thigh, pants); th.position.y = -.15; hip.add(th);
        const knee = new T.Group(); knee.position.y = -.29; hip.add(knee);
        const sh = new T.Mesh(G.shin, pants); sh.position.y = -.15; knee.add(sh);
        const ft = new T.Mesh(G.foot, M(0x15161a, .4)); ft.position.set(0, -.3, .05); knee.add(ft);
        return { hip, knee };
      };
      const mkArm = x => { const s = new T.Group(); s.position.set(x, .62, 0); hips.add(s); const a = new T.Mesh(G.arm, shirt); a.position.y = -.17; s.add(a); const h = new T.Mesh(G.hand, skin); h.position.y = -.35; s.add(h); return s; };
      this.legL = mkLeg(-.1); this.legR = mkLeg(.1); this.armL = mkArm(-.3); this.armR = mkArm(.3);
      const head = this.head = new T.Group(); head.position.y = .98; hips.add(head);
      head.add(new T.Mesh(G.head, skin));
      [-1, 1].forEach(s => { const e = new T.Mesh(G.eye, DARK); e.position.set(s * .1, .03, .265); e.scale.set(1, 1.3, .6); head.add(e); });
      const sm = new T.Mesh(G.smile, DARK); sm.position.set(0, -.07, .275); sm.rotation.z = Math.PI; head.add(sm);
      const st = o.style || 'short';
      if (st !== 'bald') { const h = new T.Mesh(G.hair, hairM); h.position.y = .02; h.rotation.x = -.22; head.add(h); }
      if (st === 'long') { const b = new T.Mesh(G.back, hairM); b.position.set(0, -.12, -.17); head.add(b); }
      if (st === 'pony') { const b = new T.Mesh(G.back, hairM); b.position.set(0, -.05, -.34); b.rotation.x = .5; b.scale.set(.7, .8, .7); head.add(b); }
      if (st === 'bun') { const b = new T.Mesh(G.ball, hairM); b.position.set(0, .33, -.08); head.add(b); }
      if (o.glasses) [-1, 1].forEach(s => { const gl = new T.Mesh(G.glass, DARK); gl.position.set(s * .1, .03, .285); head.add(gl); });
      if (o.headset) {
        const hb = new T.Mesh(G.band, M(0x222436, .4)); hb.position.y = .02; head.add(hb);
        [-1, 1].forEach(s => { const c = new T.Mesh(G.cup, M(0x22d3ee, .4)); c.rotation.z = Math.PI / 2; c.position.set(s * .3, .0, 0); head.add(c); });
        const mic = new T.Mesh(G.mic, M(0x222436, .4)); mic.position.set(.26, -.08, .12); head.add(mic);
      }
      // highlight ring above head
      const ring = this.ring = new T.Mesh(G.ring, new T.MeshBasicMaterial({ color: new T.Color(0xb6ff3b).multiplyScalar(1), transparent: true, opacity: .95 }));
      ring.rotation.x = Math.PI / 2; ring.position.y = 2.3; ring.visible = false; g.add(ring);
      g.traverse(m => { if (m.isMesh) m.userData.person = this; });
      if (o.scale) g.scale.setScalar(o.scale);
      this.t = { lx: 0, lk: 0, rx: 0, rk: 0, alx: 0, arx: 0, alz: .1, arz: -.1, hy: 0, hip: .6 };
    }
    setPose(p) { this.pose = p; }
    sitDown(chairTop = .42) { this.group.position.y = chairTop - .6 + .05; this.pose = 'type'; this.seated = true; }
    spotlight(on, ms) { this.ring.visible = on; if (on && ms) setTimeout(() => this.ring.visible = false, ms); }
    update(t, dt) {
      const p = this.pose, T_ = this.t, k = 1 - Math.exp(-dt * 11), s = this.seed;
      let hy = Math.sin(t * .6 + s) * .3, hx = 0;
      if (p === 'walk') {
        this.ph += dt * this.walkRate; const w = Math.sin(this.ph);
        Object.assign(T_, { lx: w * .75, rx: -w * .75, lk: Math.max(0, -w) * .9, rk: Math.max(0, w) * .9, alx: -w * .7, arx: w * .7, alz: .08, arz: -.08, hip: .6 + Math.abs(Math.cos(this.ph)) * .04 }); hy = 0;
      } else if (p === 'sit' || p === 'type') {
        const ty = p === 'type';
        Object.assign(T_, { lx: -1.5, rx: -1.5, lk: 1.5, rk: 1.5, alz: .1, arz: -.1, hip: .6 });
        T_.alx = ty ? -1.15 + Math.sin(t * 15 + s) * .09 : -.5; T_.arx = ty ? -1.15 + Math.sin(t * 15 + s + 2) * .09 : -.5;
        if (ty) { hx = .12; hy = Math.sin(t * .8 + s) * .12; }
      } else if (p === 'wave') {
        const sl = this.seated ? -1.5 : 0, sk = this.seated ? 1.5 : 0;
        Object.assign(T_, { lx: sl, rx: sl, lk: sk, rk: sk, alx: 0, alz: .1, arx: 0, arz: -(2.5 + Math.sin(t * 9) * .3), hip: .6 }); hy = 0;
      } else if (p === 'present') {
        const sl = this.seated ? -1.5 : 0, sk = this.seated ? 1.5 : 0;
        Object.assign(T_, { lx: sl, rx: sl, lk: sk, rk: sk, alx: 0, alz: .1, arx: -1.1 + Math.sin(t * 2) * .1, arz: -.5, hip: .6 });
      } else {
        Object.assign(T_, { lx: 0, rx: 0, lk: 0, rk: 0, alx: Math.sin(t * 1.3 + s) * .05, arx: -Math.sin(t * 1.3 + s) * .05, alz: .1, arz: -.1, hip: .6 + Math.sin(t * 2 + s) * .006 });
      }
      this.legL.hip.rotation.x = damp(this.legL.hip.rotation.x, T_.lx, k); this.legR.hip.rotation.x = damp(this.legR.hip.rotation.x, T_.rx, k);
      this.legL.knee.rotation.x = damp(this.legL.knee.rotation.x, T_.lk, k); this.legR.knee.rotation.x = damp(this.legR.knee.rotation.x, T_.rk, k);
      this.armL.rotation.x = damp(this.armL.rotation.x, T_.alx, k); this.armR.rotation.x = damp(this.armR.rotation.x, T_.arx, k);
      this.armL.rotation.z = damp(this.armL.rotation.z, T_.alz, k); this.armR.rotation.z = damp(this.armR.rotation.z, T_.arz, k);
      this.head.rotation.y = damp(this.head.rotation.y, hy, k * .5); this.head.rotation.x = damp(this.head.rotation.x, hx, k);
      this.hips.position.y = damp(this.hips.position.y, T_.hip, k);
      if (this.ring.visible) { this.ring.rotation.z = t * 2; this.ring.position.y = 2.3 + Math.sin(t * 4) * .06; }
    }
  }

  /* Follows a polyline at constant speed; yaw smoothed; optional ping-pong patrol. */
  class Walker {
    constructor(person) { this.p = person; this.path = null; this.s = 0; this.speed = 3.7; this.yaw = 0; this.endYaw = 0; this.delay = 0; this.cb = null; this.patrol = null; this.wait = 0; this.moving = false; this.tan = new T.Vector3(0, 0, 1); }
    place(x, z, yaw) { this.p.group.position.x = x; this.p.group.position.z = z; this.yaw = yaw || 0; this.p.group.rotation.y = this.yaw; }
    get pos() { return this.p.group.position; }
    go(points, o = {}) {
      this.path = points.map(v => v.clone()); this.cum = [0];
      for (let i = 1; i < this.path.length; i++) this.cum.push(this.cum[i - 1] + this.path[i].distanceTo(this.path[i - 1]));
      this.len = this.cum[this.cum.length - 1]; this.s = 0; this.delay = o.delay || 0; this.cb = o.onDone || null; this.endYaw = o.endYaw == null ? this.yaw : o.endYaw; this.moving = this.len > .01; this.speed = o.speed || 3.7;
      if (!this.moving) { this.finish(); }
    }
    skip() { if (this.path) { this.s = this.len; this.delay = 0; } }
    finish() { this.moving = false; this.p.setPose('stand'); const cb = this.cb; this.cb = null; cb && cb(); }
    sample(s) {
      const c = this.cum; let i = 1; while (i < c.length - 1 && c[i] < s) i++;
      const a = this.path[i - 1], b = this.path[i], seg = Math.max(1e-6, c[i] - c[i - 1]), f = Math.min(1, Math.max(0, (s - c[i - 1]) / seg));
      this.tan.subVectors(b, a).setY(0).normalize(); return a.clone().lerp(b, f);
    }
    update(dt) {
      const g = this.p.group;
      if (this.moving) {
        if (this.delay > 0) { this.delay -= dt; return; }
        this.s = Math.min(this.len, this.s + this.speed * dt);
        const pos = this.sample(this.s); g.position.x = pos.x; g.position.z = pos.z;
        const want = Math.atan2(this.tan.x, this.tan.z); this.yaw += angDiff(this.yaw, want) * (1 - Math.exp(-dt * 12));
        this.p.setPose('walk');
        if (this.s >= this.len) this.finish();
      } else {
        this.yaw += angDiff(this.yaw, this.endYaw) * (1 - Math.exp(-dt * 6));
        if (this.patrol) { this.wait -= dt; if (this.wait <= 0) { this.patrol.reverse(); this.go(this.patrol, { speed: this.pspeed || 2, onDone: () => { this.wait = 2 + Math.random() * 4; }, endYaw: 0 }); } }
      }
      g.rotation.y = this.yaw;
    }
  }
  HQ.people = { Person, Walker, M };
})();
