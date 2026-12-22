import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import Terminal from './Terminal.jsx';
import Icon from './Icon.jsx';

export function Chat({ state, act, reload, draft, setDraft }) {
    const send = async (event) => {
        event.preventDefault();
        const speechLanguage = localStorage.getItem('speech-language') === 'en-US' ? 'en-US' : 'bn-BD';
        if (await act('chat', { text: draft, speech_language: speechLanguage })) setDraft('');
    };
    return <section className="console-panel view-panel">
        <div className="panel-heading"><div><div className="eyebrow">SESSION</div><h2>Conversation</h2></div><Icon name="chat"/></div>
        <ChatHistory messages={state.messages}/>
        <form onSubmit={send} className="command-form">
            <label htmlFor="request">Command input</label>
            <textarea id="request" rows="4" placeholder="Describe your objective, context and expected result…" value={draft} onChange={e => setDraft(e.target.value)} required maxLength="8000"/>
            <button className="primary-button" disabled={state.workspace.killed || !draft.trim()}><Icon name="bolt" size={17}/> Send command</button>
        </form>

    </section>;
}

function MessageBubble({ message }) {
    const text = message.text || '';
    const characters = Array.from(text);
    const long = characters.length > 420;
    return <li className={'message-bubble '+message.role}>
        <div className="message-author"><span className="message-avatar">{message.role === 'user' ? 'Y' : 'P'}</span><b>{message.role === 'user' ? 'You' : message.speaker ? 'Payel · '+message.speaker : 'Payel'}</b></div>
        <p dir="auto">{long ? characters.slice(0, 420).join('')+'…' : text}</p>
        {long && <details className="message-expand"><summary>Read full message</summary><p dir="auto">{text}</p></details>}
    </li>;
}

function ChatHistory({ messages }) {
    const viewport = useRef(null);
    const atBottom = useRef(true);
    const lastId = messages[messages.length - 1]?.id;
    const older = messages.slice(0, Math.max(0, messages.length - 4));
    const recent = messages.slice(-4);
    useEffect(() => {
        if (viewport.current && atBottom.current) viewport.current.scrollTop = viewport.current.scrollHeight;
    }, [lastId]);
    if (!messages.length) return <div className="empty-state"><Icon name="orbit" size={30}/><p>Start a conversation with Payel.</p></div>;
    return <div className="history-scroll" ref={viewport} onScroll={e => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    }} aria-label="Conversation history">
        {older.length > 0 && <details className="history-archive">
            <summary>Earlier messages <span>{older.length}</span></summary>
            <ol className="chat">{older.map(m => <MessageBubble key={m.id} message={m}/>)}</ol>
        </details>}
        <ol className="chat">{recent.map(m => <MessageBubble key={m.id} message={m}/>)}</ol>
    </div>;
}
export function Tasks({ state, act, openRun }) {
    if (!state.tasks.length) return <div className="empty-state"><Icon name="tasks" size={26}/><p>No tasks recorded yet.</p></div>;
    return <div className="task-list">{state.tasks.filter(t => !t.parent_id).map(task => {
        const steps = state.tasks.filter(t => t.parent_id === task.id).sort((a, b) => a.id - b.id);
        const run = state.runs.find(r => r.task_id === task.id);
        return <article className="task-card" key={task.id}>
            <div className="task-meta"><span className="eyebrow">TASK #{task.id}</span><span className={'status-pill '+String(task.status).replaceAll('_','-')}>{String(task.status).replaceAll('_',' ')}</span></div>
            <h3>{task.title}</h3>
            {task.team && <p><b>{task.team.toUpperCase()} team</b></p>}
            {steps.length > 0 && <ol>{steps.map(s => <li key={s.id}>
                <b>{s.role}</b>: {s.title} <span className={'status-pill '+s.status}>{s.status}</span>
                {s.result && <details><summary>Step result</summary><p dir="auto" className="pre-wrap">{s.result}</p></details>}
            </li>)}</ol>}
            {task.goal && <div className="task-detail"><p><b>Goal</b> {task.goal}</p><p><b>Success test</b> {task.success_test}</p><p><b>Priority</b> {task.priority}{task.deadline && ' · Due '+task.deadline}</p></div>}
            {task.result && <details><summary>Result</summary><p dir="auto" className="pre-wrap">{task.result}</p></details>}
            <div className="row">{run && <button onClick={() => openRun(run.id)}>Show run</button>}
                {state.profiles.map(p => <button key={p.id} disabled={state.workspace.killed} onClick={() => act('tasks/'+task.id+'/run', { profile_id: p.id })}>Run with {p.name}</button>)}
                {!task.team && ['cto', 'coo', 'fde', 'cfo', 'cmo', 'sales', 'legal'].map(lead => <button key={lead} disabled={state.workspace.killed} onClick={() => window.confirm('A team task uses about 4 to 8 Codex runs. Start it?') && act('tasks/'+task.id+'/team', { lead })}>Send to {lead.toUpperCase()} team</button>)}
            </div>
        </article>;
    })}</div>;
}

export function Runs({ state, act, runId, setRunId }) {
    const [olderRun, setOlderRun] = useState(null);
    const [loadError, setLoadError] = useState('');
    const recent = state.runs.find(r => r.id === runId);
    useEffect(() => {
        if (!runId || recent) return;
        let active = true;
        const load = () => api('runs/'+runId).then(r => { if (active) { setOlderRun(r); setLoadError(''); } })
            .catch(e => { if (active) setLoadError(e.message); });
        load();
        const timer = setInterval(load, 3000);
        return () => { active = false; clearInterval(timer); };
    }, [runId, Boolean(recent)]);
    const run = runId ? recent ?? (olderRun?.id === runId ? olderRun : null) : state.runs[0];
    if (runId && !run) return <p role="status">{loadError || 'Loading run…'}</p>;
    if (!run) return <div className="empty-state"><Icon name="runs" size={26}/><p>No runs recorded yet.</p></div>;
    return <section>
        <div className="table-scroll"><table>
            <thead><tr><th>Run</th><th>Task</th><th>Profile</th><th>Status</th><th>Tokens in/out</th><th>Started</th></tr></thead>
            <tbody>{state.runs.map(r => <tr key={r.id} aria-selected={r.id === run.id}>
                <td><button onClick={() => setRunId(r.id)}>#{r.id}</button></td><td>{r.task_id}</td><td>{r.profile}</td>
                <td><span className={'status-pill '+r.status}>{r.status}</span></td><td>{r.tokens_in ?? '-'}/{r.tokens_out ?? '-'}</td>
                <td>{r.started_at ? new Date(r.started_at).toLocaleString() : '-'}</td>
            </tr>)}</tbody>
        </table></div>
        <div className="panel-heading output-heading"><div><div className="eyebrow">RUN #{run.id}</div><h2>Execution output</h2></div>
            {['queued','running'].includes(run.status) && <button className="danger" onClick={() => act('runs/'+run.id+'/stop')}>Stop run</button>}
        </div>
        {run.error && <p className="banner" role="alert">{run.error}</p>}
        <Terminal key={run.id} run={run}/>
    </section>;
}

export function Settings({ state, act }) {
    return <fieldset className="settings-fieldset"><legend>Default profile for background work</legend>
        {state.profiles.filter(p => p.provider === 'codex').map(p => <label className="profile-option" key={p.id}>
            <input type="radio" name="default" checked={p.is_default} onChange={() => act('profiles/'+p.id+'/default')}/> {p.name}
        </label>)}
    </fieldset>;
}
