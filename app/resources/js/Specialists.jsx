import { useState } from 'react';
import Icon from './Icon.jsx';

export default function Specialists({ state, act, openRun }) {
    const [search, setSearch] = useState('');
    const [request, setRequest] = useState('');
    const [sending, setSending] = useState(false);
    const specialists = (state.specialists ?? []).filter(s => s.usable);
    const proposals = (state.specialists ?? []).filter(s => !s.usable);
    const delegations = state.delegations ?? [];
    const filtered = specialists.filter(s => (s.name+' '+s.purpose+' '+s.skills.join(' ')).toLowerCase().includes(search.toLowerCase()));

    async function send(event) {
        event.preventDefault();
        if (!request.trim() || sending) return;
        setSending(true);
        if (await act('chat', { text: 'Add a specialist for: '+request.trim(), speech_language: localStorage.getItem('speech-language') === 'en-US' ? 'en-US' : 'bn-BD' })) {
            setRequest('');
        }
        setSending(false);
    }

    return <div className="specialist-page">
        <section className="view-panel specialist-chief">
            <div className="icon-tile"><Icon name="orbit"/></div>
            <div><div className="eyebrow">CHIEF OF STAFF</div><h2>Payel</h2>
                <p>Reviews each request, selects a specialist when needed and records the reason.</p></div>
        </section>
        {proposals.length > 0 && <section className="view-panel">
            <div className="eyebrow">WAITING FOR YOUR OK</div><h2>Proposed specialists</h2>
            <p>The model wrote these. Read the whole text: none is used until you approve it.</p>
            {proposals.map(s => <article className="specialist-card" key={s.id}>
                <h3>{s.name}</h3>
                <p dir="auto"><b>When to use</b> · {s.purpose}</p>
                <p><b>Role instructions</b></p><pre className="pre-wrap" dir="auto">{s.instructions}</pre>
                <div className="row">
                    <button className="primary-button" onClick={() => act(`specialists/${s.id}/approve`, { hash: s.hash })}>Approve</button>
                    <button onClick={() => act(`specialists/${s.id}/discard`)}>Discard</button>
                </div>
            </article>)}
        </section>}
        <section className="view-panel">
            <div className="panel-heading"><div><div className="eyebrow">DELEGATION LOG</div><h2>Recent assignments</h2></div></div>
            {delegations.length ? <div className="specialist-log">{delegations.map(d => <article key={d.id}>
                <div><b>{d.name || 'Specialist'}</b> <span className={'status-pill '+d.status}>{d.status}</span>
                    <p>{d.reason || 'Assigned by Payel.'}</p><small>Task #{d.task_id} · Run #{d.id}</small></div>
                <button onClick={() => openRun(d.id)}>View run <Icon name="arrow" size={15}/></button>
            </article>)}</div> : <p>No automatic assignments yet. Send Payel a request to see the routing decision here.</p>}
        </section>
        <section className="view-panel">
            <div className="panel-heading"><div><div className="eyebrow">SPECIALIST DIRECTORY</div><h2>Available specialists · {specialists.length}</h2></div></div>
            <label className="specialist-search">Search specialists
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, responsibility or skill"/>
            </label>
            <div className="specialist-grid">{filtered.map(s => {
                const latest = delegations.find(d => d.specialist_id === s.id);
                return <article className="specialist-card" key={s.id}>
                    <div className="eyebrow">{s.created_by === 'builtin' ? 'BUILT IN' : 'ADDED BY '+s.created_by}</div>
                    <h3>{s.name}</h3><p><b>When to use</b> · {s.purpose}</p>
                    <div className="skill-chips">{s.skills.map(k => <span key={k}>{k}</span>)}</div>
                    <details><summary>Role instructions</summary><p>{s.instructions}</p></details>
                    {latest && <button className="text-button" onClick={() => openRun(latest.id)}>Last run · {latest.status} <Icon name="arrow" size={14}/></button>}
                </article>;
            })}</div>
            {!filtered.length && <p>No matching specialists.</p>}
        </section>
        <section className="view-panel">
            <div className="eyebrow">ADD A SPECIALIST</div><h2>Ask Payel</h2>
            <form onSubmit={send} className="command-form">
                <label htmlFor="specialist-request">Describe the expertise and when to use it</label>
                <textarea id="specialist-request" value={request} onChange={e => setRequest(e.target.value)} rows="3" maxLength="2000" required placeholder="For example, a Laravel payroll specialist who reviews overtime calculations."/>
                <button className="primary-button" disabled={sending || !request.trim()}>{sending ? 'Sending…' : 'Send to Payel'}</button>
            </form>
            <p className="voice-note">Payel can reuse an existing role or create a new one. A new role waits for your approval, and has the same permissions as any other.</p>
        </section>
    </div>;
}
