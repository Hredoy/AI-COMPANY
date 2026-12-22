export const pages = ['Jarvis', 'Overview', 'Chat', 'Tasks', 'Runs', 'Approvals', 'Skills', 'Memory', 'Settings'];

export function pageUrl(page, runId = null) {
    const path = page === 'Jarvis' ? '/' : '/'+page.toLowerCase();
    return page === 'Runs' && runId ? path+'?run='+encodeURIComponent(runId) : path;
}

export function readRoute(location) {
    const part = location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    const page = pages.find(p => p.toLowerCase() === part) || 'Jarvis';
    const raw = new URLSearchParams(location.search || '').get('run');
    return { page, runId: page === 'Runs' && raw && /^\d+$/.test(raw) ? Number(raw) : null };
}
