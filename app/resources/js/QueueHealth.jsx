import { useEffect, useState } from 'react';
import { api } from './api.js';

export default function QueueHealth() {
    const [health, setHealth] = useState(null);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        const load = async () => {
            try {
                const data = await api('queue/health');
                if (active) { setHealth(data); setError(''); }
            } catch (e) {
                if (active) setError(e.message);
            }
        };
        load();
        const timer = setInterval(load, 10000);
        return () => { active = false; clearInterval(timer); };
    }, []);

    if (error) return <p className="banner" role="alert">Queue status unavailable: {error}</p>;
    if (!health) return null;
    return <section className="view-panel" aria-live="polite" style={{ marginBottom: 16 }}>
        <div className="eyebrow">QUEUE HEALTH</div>
        <strong>{health.queued} queued · Runner {health.runner_online ? 'online' : 'unresponsive'}</strong>
        <p>{health.detail}</p>
    </section>;
}
