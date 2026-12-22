import { useEffect, useState } from 'react';
import { api } from './api.js';

export default function Terminal({ run }) {
    const [lines, setLines] = useState([]);

    useEffect(() => {
        let after = 0;
        let timer;
        let gone = false;
        const poll = async () => {
            const next = await api(`runs/${run.id}/events?after=${after}`).catch(() => []);
            if (gone) return;
            if (next.length) {
                after = next[next.length - 1].id;
                setLines((old) => [...old, ...next]);
            }
            if (next.length || run.status === 'running' || run.status === 'queued') timer = setTimeout(poll, 1000);
        };
        poll();
        return () => {
            gone = true;
            clearTimeout(timer);
            setLines([]);
        };
    }, [run.id, run.status]);

    return <pre className="terminal" aria-label={`Output of run ${run.id}`}>{lines.map((l) => l.line).join('\n') || 'No output yet.'}</pre>;
}
