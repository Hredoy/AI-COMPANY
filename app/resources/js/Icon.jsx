import React from 'react';

const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    chat: <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H5l1.7-3.8A8.5 8.5 0 1 1 21 11.5Z"/>,
    tasks: <><rect x="5" y="4" width="14" height="17" rx="2"/><path d="m8 9 1.5 1.5L12 8m-4 7 1.5 1.5L12 14m2-5h2m-2 6h2"/></>,
    runs: <><path d="m4 7 5 5-5 5m8 0h8"/></>,
    memory: <><path d="M12 5c-2-4-7-1-6 2-4 1-4 6-1 8-1 4 5 6 7 2V5Zm0 0c2-4 7-1 6 2 4 1 4 6 1 8 1 4-5 6-7 2"/><path d="m7 9 2 2m-2 5 2-2m8-5-2 2m2 5-2-2"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="m9 3-.6 2.4-2 .9-2.2-.8-2 3.5 1.8 1.7v2.6l-1.8 1.7 2 3.5 2.2-.8 2 .9L9 21h4l.6-2.4 2-.9 2.2.8 2-3.5-1.8-1.7v-2.6l1.8-1.7-2-3.5-2.2.8-2-.9L13 3Z"/></>,
    bolt: <path d="m13 2-9 12h7l-1 8 10-13h-7l0-7Z"/>,
    arrow: <><path d="M4 12h15m-6-6 6 6-6 6"/></>,
    code: <><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16"/></>,
    chart: <><path d="M4 20V4m0 16h17M8 15l4-5 4 2 5-7"/></>,
    finance: <><circle cx="12" cy="12" r="9"/><path d="M15 8h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v12"/></>,
    legal: <><path d="M12 3v17m-5 0h10M4 8h16M6 8l-3 7h6L6 8Zm12 0-3 7h6l-3-7Z"/></>,
    marketing: <><path d="m4 10 12-5v14L4 14v-4Zm3 5 2 5h3l-2-5m9-6 2-2m-2 8 2 2"/></>,
    orbit: <><circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="11" ry="5" transform="rotate(-35 12 12)"/><ellipse cx="12" cy="12" rx="11" ry="5" transform="rotate(35 12 12)"/></>,
    shield: <><path d="m12 3 8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6l8-3Z"/><path d="m8 12 3 3 5-6"/></>,
    mic: <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10a7 7 0 0 0 14 0m-7 7v5m-4 0h8"/></>,
    logout: <><path d="M10 4H5v16h5m4-12 5 4-5 4m-5-4h10"/></>,
    stop: <><circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" rx="1"/></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/></>,
};

export default function Icon({ name, size = 20, className = '' }) {
    return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.orbit}</svg>;
}
