import { useEffect, useRef } from 'react';

const TAU = Math.PI * 2;
const sin = Math.sin, cos = Math.cos;

function rotation(ax, ay, az) {
    const cx = cos(ax), sx = sin(ax), cy = cos(ay), sy = sin(ay), cz = cos(az), sz = sin(az);
    return ([x0, y0, z0]) => {
        const y = y0*cx-z0*sx, z1 = y0*sx+z0*cx;
        const x = x0*cy+z1*sy, z = -x0*sy+z1*cy;
        return [x*cz-y*sz, x*sz+y*cz, z];
    };
}

function sphereLines() {
    const lines = [];
    for (let i = 1; i < 19; i++) {
        const lat = -Math.PI/2 + i*Math.PI/19;
        lines.push(Array.from({ length: 97 }, (_, j) => {
            const a = j*TAU/96;
            return [cos(lat)*cos(a), sin(lat), cos(lat)*sin(a)];
        }));
    }
    for (let i = 0; i < 32; i++) {
        const lon = i*TAU/32;
        lines.push(Array.from({ length: 49 }, (_, j) => {
            const a = -Math.PI/2 + j*Math.PI/48;
            return [cos(a)*cos(lon), sin(a), cos(a)*sin(lon)];
        }));
    }
    return lines;
}

const lines = sphereLines();
const nodes = Array.from({ length: 88 }, (_, i) => {
    const y = 1 - 2*(i+.5)/88;
    const r = Math.sqrt(1-y*y);
    const a = i*2.39996323;
    return [r*cos(a), y, r*sin(a)];
});

function paint(ctx, t, mode) {
    const speaking = mode === 'speaking';
    const listening = mode === 'listening';
    const live = speaking || listening || mode === 'waiting';
    const energy = speaking ? .8 + .2*sin(t*13)*cos(t*7) : listening ? .65 + .12*sin(t*5) : .35;
    const radius = 166 + (speaking ? 4*sin(t*9) : listening ? 2*sin(t*3) : 0);
    const ax = .24 + .12*sin(t*.18);
    const ay = t*(live ? .19 : .085);
    const az = -.12;
    const project = ([x,y,z]) => {
        const perspective = 1/(1-z/1600);
        return [300+x*perspective, 300+y*perspective, z];
    };
    ctx.clearRect(0, 0, 600, 600);
    const glow = ctx.createRadialGradient(300,300,25,300,300,288);
    glow.addColorStop(0, 'rgba(35,218,255,'+(.12+energy*.12)+')');
    glow.addColorStop(.6, 'rgba(23,119,233,.10)');
    glow.addColorStop(1, 'rgba(4,22,66,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0,0,600,600);

    function ring(index, front) {
        const tilt = [.98, -.91, 1.18][index];
        const spin = t*(.07 + index*.025) + index*1.9;
        const r = [215, 236, 250][index];
        const transform = rotation(tilt, .23*sin(spin), spin*.24+index*.8);
        const pts = Array.from({ length: 181 }, (_, i) => {
            const a = i*TAU/180;
            return transform([r*cos(a), r*sin(a), 0]);
        });
        ctx.beginPath();
        let pen = false;
        for (const p of pts) {
            const visible = front ? p[2] >= 0 : p[2] < 0;
            const [x,y] = project(p);
            if (visible) { if (pen) ctx.lineTo(x,y); else ctx.moveTo(x,y); }
            pen = visible;
        }
        ctx.strokeStyle = index === 1 ? 'rgba(153,125,255,'+(front ? .58 : .23)+')' : 'rgba(87,222,255,'+(front ? .68 : .25)+')';
        ctx.lineWidth = index === 0 ? 1.6 : 1;
        ctx.setLineDash(index === 2 ? [2,5] : []);
        ctx.stroke();
        ctx.setLineDash([]);
        if (front) {
            const p = pts[(Math.floor(t*12)+index*57)%180];
            if (p[2] >= 0) {
                const [x,y] = project(p);
                ctx.shadowColor = '#75eaff'; ctx.shadowBlur = 14;
                ctx.fillStyle = '#b9faff'; ctx.beginPath(); ctx.arc(x,y,3,0,TAU); ctx.fill();
                ctx.shadowBlur = 0;
            }
        }
    }
    for (let i=0;i<3;i++) ring(i,false);

    const shell = ctx.createRadialGradient(244,225,12,300,300,radius*1.2);
    shell.addColorStop(0, 'rgba(93,238,255,.35)');
    shell.addColorStop(.36, 'rgba(18,95,164,.38)');
    shell.addColorStop(.74, 'rgba(10,39,92,.76)');
    shell.addColorStop(1, 'rgba(5,22,59,.92)');
    ctx.beginPath(); ctx.arc(300,300,radius*1.015,0,TAU); ctx.fillStyle = shell; ctx.fill();
    ctx.strokeStyle = 'rgba(87,217,255,.75)'; ctx.lineWidth = 1.4;
    ctx.shadowColor = '#29cfff'; ctx.shadowBlur = 12+energy*12; ctx.stroke(); ctx.shadowBlur = 0;

    const transformed = rotation(ax, ay, az);
    for (const front of [false,true]) {
        ctx.beginPath();
        for (const line of lines) {
            let pen = false;
            for (const v of line) {
                const p = transformed(v);
                const visible = front ? p[2] >= 0 : p[2] < 0;
                const [x,y] = project(p.map(k=>k*radius));
                if (visible) { if (pen) ctx.lineTo(x,y); else ctx.moveTo(x,y); }
                pen = visible;
            }
        }
        ctx.lineWidth = front ? .85 : .6;
        ctx.strokeStyle = front ? 'rgba(91,221,255,'+(.32+energy*.29)+')' : 'rgba(64,148,238,.14)';
        ctx.stroke();
    }
    for (let i=0;i<nodes.length;i++) {
        const p = transformed(nodes[i]);
        if (p[2] < .02) continue;
        const [x,y] = project(p.map(k=>k*radius));
        const alpha = .35 + .55*p[2]*(.75+.25*sin(t*2+i));
        ctx.fillStyle = 'rgba(150,246,255,'+alpha+')';
        ctx.beginPath(); ctx.arc(x,y,i%6===0 ? 2.3 : 1.1,0,TAU); ctx.fill();
    }
    const inner = ctx.createRadialGradient(300,300,0,300,300,62+energy*18);
    inner.addColorStop(0, 'rgba(215,255,255,'+(.65+energy*.25)+')');
    inner.addColorStop(.18, 'rgba(74,234,255,.55)');
    inner.addColorStop(1, 'rgba(35,146,255,0)');
    ctx.fillStyle = inner; ctx.beginPath(); ctx.arc(300,300,85,0,TAU); ctx.fill();
    for (let i=0;i<3;i++) ring(i,true);
}

export default function HolographicCore({ activity }) {
    const canvas = useRef(null);
    const mode = useRef(activity);
    mode.current = activity;
    useEffect(() => {
        const el = canvas.current;
        const ctx = el?.getContext('2d');
        if (!ctx) return;
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
        let frame = 0, last = 0, elapsed = 0, previousMode = null;
        const resize = () => {
            const size = Math.max(1, el.getBoundingClientRect().width);
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            el.width = el.height = Math.round(size*dpr);
            previousMode = null;
        };
        resize();
        const observer = new ResizeObserver(resize);
        observer.observe(el);
        const draw = now => {
            frame = requestAnimationFrame(draw);
            if (document.hidden || (last && now-last < 30)) return;
            if (reduced.matches && previousMode === mode.current) return;
            previousMode = mode.current;
            const dt = last ? Math.min((now-last)/1000,.06) : 0;
            last = now;
            if (!reduced.matches) elapsed += dt;
            ctx.setTransform(el.width/600,0,0,el.height/600,0,0);
            paint(ctx, elapsed, mode.current);
        };
        frame = requestAnimationFrame(draw);
        return () => { cancelAnimationFrame(frame); observer.disconnect(); };
    }, []);
    return <canvas className="holographic-core" ref={canvas} aria-hidden="true"/>;
}
