import Icon from './Icon.jsx';

const label = (type) => type.replaceAll('_', ' ');

/** Shows every argument in full: the click approves exactly what is on screen. */
function Arguments({ json }) {
    return <dl>{Object.entries(JSON.parse(json)).map(([name, value]) => (
        <div key={name}><dt>{name}</dt><dd><pre className="pre-wrap" dir="auto">{typeof value === 'string' ? value : JSON.stringify(value)}</pre></dd></div>
    ))}</dl>;
}

export default function Approvals({ state, act }) {
    const waiting = state.actions.filter((a) => a.status === 'waiting');
    const recent = state.actions.filter((a) => a.status !== 'waiting');

    return (
        <section>
            <h2>Waiting for your approval</h2>
            {!waiting.length && <div className="empty-state"><Icon name="tasks" size={24}/><p>Nothing is waiting.</p></div>}
            {waiting.map((a) => (
                <article className="task-card" key={a.id}>
                    <div className="task-meta"><span className="eyebrow">TASK #{a.task_id} · LEVEL {a.level}</span></div>
                    <h3>{label(a.type)}</h3>
                    {a.reason && <p dir="auto">Reason given by the model: {a.reason}</p>}
                    <Arguments json={a.arguments}/>
                    {a.type === 'delete_document' && <p><b>This removes every version of that document.</b></p>}
                    <p><small>Expires {new Date(a.expires_at).toLocaleString()}. This cannot be undone.</small></p>
                    <div className="row">
                        <button className="danger" disabled={state.workspace.killed} onClick={() => act(`actions/${a.id}/approve`, { hash: a.hash })}>Approve this action</button>
                        <button onClick={() => act(`actions/${a.id}/reject`)}>Reject</button>
                    </div>
                </article>
            ))}

            <h2>Recent actions</h2>
            {!recent.length && <p>No actions yet.</p>}
            {recent.map((a) => (
                <details key={a.id}>
                    <summary>{label(a.type)} · {a.status} · task #{a.task_id}</summary>
                    <Arguments json={a.arguments}/>
                    {a.result && <><b>Result</b><pre className="pre-wrap" dir="auto">{a.result}</pre></>}
                </details>
            ))}

            <h2>Work documents</h2>
            {!state.documents.length && <p>No work documents yet.</p>}
            {state.documents.map((doc) => (
                <details key={doc.id}><summary>{doc.name} <small>#{doc.id}</small></summary><pre className="pre-wrap" dir="auto">{doc.content}</pre></details>
            ))}
        </section>
    );
}
