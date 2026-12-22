import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

export default function Computer({ state }) {
    const [tasks, setTasks] = useState([]);
    const [goal, setGoal] = useState('');
    const [error, setError] = useState('');

    const load = useCallback(() => api('computer').then(setTasks).catch((e) => setError(e.message)), []);

    useEffect(() => {
        load();
        const timer = setInterval(load, 2000);
        return () => clearInterval(timer);
    }, [load]);

    const act = async (path, body = {}) => {
        setError('');
        try {
            await api(path, body);
            await load();
            return true;
        } catch (e) {
            setError(e.message);
            return false;
        }
    };

    return (
        <section>
            {error && <p className="banner" role="alert">{error}</p>}
            <p role="status"><span className={'status-dot '+(state.helper_online ? '' : 'warn')}/> <b>Helper {state.helper_online ? 'online' : 'offline'}</b></p>
            <p>Start the helper on this PC with <code>python helper\\helper.py</code>. It asks for a key press before every step:
                F9 approve, F10 refuse, F12 stop.</p>
            <form onSubmit={async (e) => { e.preventDefault(); if (await act('computer', { goal })) setGoal(''); }}>
                <label>What should it do?<textarea rows="3" maxLength="2000" required value={goal} onChange={(e) => setGoal(e.target.value)}/></label>
                <button className="primary-button" disabled={state.workspace.killed}>Send to the helper</button>
            </form>
            {tasks.map((t) => (
                <article className="task-card" key={t.id}>
                    <div className="task-meta"><span className="eyebrow">TASK #{t.id}</span><span className="status-pill">{t.status}</span></div>
                    <h3 dir="auto">{t.goal}</h3>
                    {t.result && <p dir="auto">{t.result}</p>}
                    <ol>{t.steps.map((s) => <li key={s.id} dir="auto">{s.proposal || s.status} {s.outcome && <b>· {s.outcome}</b>} {s.note}</li>)}</ol>
                    {['planned', 'queued', 'running'].includes(t.status) && <button className="danger" onClick={() => act(`computer/${t.id}/stop`)}>Stop</button>}
                </article>
            ))}
        </section>
    );
}
