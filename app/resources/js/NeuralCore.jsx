import React from 'react';

// A schematic visualization of the specialist domains. Runtime metrics live in the surrounding panels.
export default function NeuralCore() {
    const points = Array.from({ length: 54 }, (_, i) => {
        const a = i * 2.399963;
        const r = 18 + Math.sqrt(i / 53) * 69;
        return [150 + Math.cos(a) * r, 150 + Math.sin(a) * r];
    });
    return (
        <div className="core-visual" aria-label="Illustration of the JARVIS orchestration core">
            <svg viewBox="0 0 300 300" role="img" aria-hidden="true">
                <defs>
                    <radialGradient id="coreGlow"><stop stopColor="#7df9f0" stopOpacity=".65"/><stop offset=".4" stopColor="#22c8db" stopOpacity=".18"/><stop offset="1" stopColor="#22c8db" stopOpacity="0"/></radialGradient>
                    <linearGradient id="ringLine" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#83fff2"/><stop offset="1" stopColor="#17798f"/></linearGradient>
                    <filter id="glow"><feGaussianBlur stdDeviation="2.5"/></filter>
                </defs>
                <circle cx="150" cy="150" r="146" fill="url(#coreGlow)" opacity=".55"/>
                <g fill="none" stroke="#3f8393" strokeWidth=".65" opacity=".55">
                    {[38, 58, 88, 108, 132].map(r => <circle key={r} cx="150" cy="150" r={r}/>)}
                    <path d="M10 150h280M150 10v280M51 51l198 198M51 249 249 51" strokeDasharray="3 5"/>
                </g>
                <g className="core-rotate" fill="none" stroke="url(#ringLine)">
                    <circle cx="150" cy="150" r="122" strokeWidth="2" strokeDasharray="72 18 14 18 48 35 96 465"/>
                    <circle cx="150" cy="150" r="113" strokeWidth="1" strokeDasharray="2 5"/>
                    <circle cx="150" cy="150" r="100" strokeWidth="3" strokeDasharray="40 14 7 20 80 30 18 50 65 304"/>
                </g>
                <g stroke="#41c8ce" strokeWidth=".7" opacity=".5">
                    {points.flatMap((p, i) => points.slice(i + 1).filter(q => Math.hypot(p[0]-q[0], p[1]-q[1]) < 34).map(q => <line key={i+'-'+q[0]} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]}/>))}
                </g>
                <g fill="#8efaf0">{points.map(([x,y], i) => <circle key={i} cx={x} cy={y} r={i % 7 === 0 ? 2.5 : 1.15} opacity={.5 + (i % 5) / 10}/>)}</g>
                <circle cx="150" cy="150" r="20" fill="#5effe5" filter="url(#glow)" opacity=".8"/>
                <path d="m150 132 15 9v18l-15 9-15-9v-18Z" fill="#123c49" stroke="#a8fff5" strokeWidth="1.5"/>
                <path d="m150 139 9 5v11l-9 5-9-5v-11Z" fill="#8dfbef"/>
                {[0,60,120,180,240,300].map(a => <g key={a} transform={`rotate(${a} 150 150)`}><path d="M147 12h6" stroke="#80e7df" strokeWidth="2"/><circle cx="150" cy="24" r="2" fill="#58d9d0"/></g>)}
            </svg>
        </div>
    );
}
