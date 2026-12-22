import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import Login from './Login.jsx';
import Terminal from './Terminal.jsx';
import Voice from './Voice.jsx';

export default function App() {
    const [state, setState] = useState(null);
    const [signedOut, setSignedOut] = useState(false);
    const [error, setError] = useState('');
    const [tab, setTab] = useState('Chat');
    const [runId, setRunId] = useState(null);

    const load = useCallback(async () => {
        try {
            setState(await api('state'));
            setSignedOut(false);
        } catch (e) {
            if (e.status === 401) setSignedOut(true);
            else setError(e.message);
        }
    }, []);

    useEffect(() => {
        load();
        const timer = setInterval(load, 3000);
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

    if (signedOut) return <Login onDone={load} />;
    if (!state) return <p>Loading… {error}</p>;

    const { workspace, usage } = state;
    const openRun = (id) => {
        setRunId(id);
        setTab('Runs');
    };

    return (
        <main>
            <header>
                <strong>{workspace.name}</strong>
                <nav>
                    {['Chat', 'Tasks', 'Runs', 'Settings'].map((name) => (
                        <button key={name} aria-current={tab === name ? 'page' : undefined} onClick={() => setTab(name)}>{name}</button>
                    ))}
                </nav>
                <span>Codex today: {usage.codex_today}/{usage.cap}</span>
                <button className="danger" onClick={() => act('kill', { on: !workspace.killed })}>
                    {workspace.killed ? 'Release kill switch' : 'Kill switch'}
                </button>
                <button onClick={() => act('logout')}>Log out</button>
            </header>
            {workspace.killed && <p className="banner" role="alert">Kill switch is on. Nothing will run.</p>}
            {workspace.paused_reason && (
                <p className="banner" role="alert">{workspace.paused_reason} <button onClick={() => act('resume')}>Resume</button></p>
            )}
            {error && <p className="banner" role="alert">{error}</p>}

            {tab === 'Chat' && <Chat state={state} act={act} reload={load} />}
            {tab === 'Tasks' && <Tasks state={state} act={act} openRun={openRun} />}
            {tab === 'Runs' && <Runs state={state} act={act} runId={runId} setRunId={setRunId} />}
            {tab === 'Settings' && <Settings state={state} act={act} />}
        </main>
    );
}

function Chat({ state, act, reload }) {
    const [text, setText] = useState('');
    const send = async (event) => {
        event.preventDefault();
        if (await act('chat', { text })) setText('');
    };

    return (
        <section>
            <ol className="chat">
                {state.messages.map((m) => (
                    <li key={m.id} className={m.role}><b>{m.role === 'user' ? 'You' : 'JARVIS'}</b><p dir="auto">{m.text}</p></li>
                ))}
            </ol>
            <Voice state={state} reload={reload} />
            <form onSubmit={send}>
                <label htmlFor="request">Tell JARVIS what you need</label>
                <textarea id="request" rows="3" value={text} onChange={(e) => setText(e.target.value)} required maxLength="8000" />
                <button>Send</button>
            </form>
        </section>
    );
}

function Tasks({ state, act, openRun }) {
    return (
        <ul>
            {state.tasks.map((task) => {
                const run = state.runs.find((r) => r.task_id === task.id);
                return (
                    <li key={task.id}>
                        <h3>{task.title} <small>{task.status}</small></h3>
                        {task.goal && <p>Goal: {task.goal}<br />Success test: {task.success_test}<br />Priority: {task.priority}{task.deadline && `, due ${task.deadline}`}</p>}
                        {task.result && <details><summary>Result</summary><p dir="auto">{task.result}</p></details>}
                        {run && <button onClick={() => openRun(run.id)}>Show run</button>}
                        {state.profiles.map((p) => (
                            <button key={p.id} onClick={() => act(`tasks/${task.id}/run`, { profile_id: p.id })}>Run with {p.name}</button>
                        ))}
                    </li>
                );
            })}
        </ul>
    );
}

function Runs({ state, act, runId, setRunId }) {
    const run = state.runs.find((r) => r.id === runId) ?? state.runs[0];
    if (!run) return <p>No runs yet.</p>;

    return (
        <section>
            <table>
                <thead><tr><th>Run</th><th>Task</th><th>Profile</th><th>Status</th><th>Tokens in/out</th><th>Started</th></tr></thead>
                <tbody>
                    {state.runs.map((r) => (
                        <tr key={r.id} aria-selected={r.id === run.id}>
                            <td><button onClick={() => setRunId(r.id)}>#{r.id}</button></td>
                            <td>{r.task_id}</td><td>{r.profile}</td><td>{r.status}</td>
                            <td>{r.tokens_in ?? '-'}/{r.tokens_out ?? '-'}</td>
                            <td>{r.started_at ? new Date(r.started_at).toLocaleString() : '-'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {['queued', 'running'].includes(run.status) && <button className="danger" onClick={() => act(`runs/${run.id}/stop`)}>Stop run #{run.id}</button>}
            {run.error && <p className="banner">{run.error}</p>}
            <Terminal key={run.id} run={run} />
        </section>
    );
}

function Settings({ state, act }) {
    return (
        <fieldset>
            <legend>Default profile for background work</legend>
            {state.profiles.filter((p) => p.provider === 'codex').map((p) => (
                <label key={p.id}>
                    <input type="radio" name="default" checked={p.is_default} onChange={() => act(`profiles/${p.id}/default`)} /> {p.name}
                </label>
            ))}
        </fieldset>
    );
}
