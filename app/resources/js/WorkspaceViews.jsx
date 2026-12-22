import Terminal from './Terminal.jsx';
import Voice from './Voice.jsx';
import Icon from './Icon.jsx';

export function Chat({ state, act, reload, draft, setDraft }) {
    const send = async (event) => {
        event.preventDefault();
        if (await act('chat', { text: draft })) setDraft('');
    };
    return <section className="console-panel view-panel">
        <div className="panel-heading"><div><div className="eyebrow">SESSION</div><h2>Conversation</h2></div><Icon name="chat"/></div>
        {state.messages.length ? <ol className="chat">{state.messages.map(m => <li key={m.id} className={m.role}>
            <b>{m.role === 'user' ? 'You' : 'JARVIS'}</b><p dir="auto">{m.text}</p>
        </li>)}</ol> : <div className="empty-state"><Icon name="orbit" size={30}/><p>Start a conversation with JARVIS.</p></div>}
        <form onSubmit={send} className="command-form">
            <label htmlFor="request">Command input</label>
            <textarea id="request" rows="4" placeholder="Describe your objective, context and expected result…" value={draft} onChange={e => setDraft(e.target.value)} required maxLength="8000"/>
            <button className="primary-button" disabled={state.workspace.killed || !draft.trim()}><Icon name="bolt" size={17}/> Send command</button>
        </form>
        <Voice state={state} reload={reload}/>
    </section>;
}

export function Tasks({ state, act, openRun }) {
    if (!state.tasks.length) return <div className="empty-state"><Icon name="tasks" size={26}/><p>No tasks recorded yet.</p></div>;
    return <div className="task-list">{state.tasks.map(task => {
        const run = state.runs.find(r => r.task_id === task.id);
        return <article className="task-card" key={task.id}>
            <div className="task-meta"><span className="eyebrow">TASK #{task.id}</span><span className={'status-pill '+String(task.status).replaceAll('_','-')}>{String(task.status).replaceAll('_',' ')}</span></div>
            <h3>{task.title}</h3>
            {task.goal && <div className="task-detail"><p><b>Goal</b> {task.goal}</p><p><b>Success test</b> {task.success_test}</p><p><b>Priority</b> {task.priority}{task.deadline && ' · Due '+task.deadline}</p></div>}
            {task.result && <details><summary>Result</summary><p dir="auto" className="pre-wrap">{task.result}</p></details>}
            <div className="row">{run && <button onClick={() => openRun(run.id)}>Show run</button>}
                {state.profiles.map(p => <button key={p.id} disabled={state.workspace.killed} onClick={() => act('tasks/'+task.id+'/run', { profile_id: p.id })}>Run with {p.name}</button>)}
            </div>
        </article>;
    })}</div>;
}

export function Runs({ state, act, runId, setRunId }) {
    const run = state.runs.find(r => r.id === runId) ?? state.runs[0];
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
