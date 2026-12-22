export const pages = ['Payel', 'Overview', 'Chat', 'Tasks', 'Runs', 'Approvals', 'Specialists', 'Computer', 'Skills', 'Memory', 'Settings'];

export function pageUrl(page, runId = null) {
    const path = page === 'Payel' ? '/' : '/'+page.toLowerCase();
    return page === 'Runs' && runId ? path+'?run='+encodeURIComponent(runId) : path;
}

export function readRoute(location) {
    const part = location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    const page = pages.find(p => p.toLowerCase() === part) || 'Payel';
    const raw = new URLSearchParams(location.search || '').get('run');
    return { page, runId: page === 'Runs' && raw && /^\d+$/.test(raw) ? Number(raw) : null };
}
