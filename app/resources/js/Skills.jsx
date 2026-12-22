import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

function Report({ version }) {
    if (!version.test_report) return null;
    const report = JSON.parse(version.test_report);
    if (report.error) return <p>{report.error}</p>;
    return <ul>{report.cases.map((c) => <li key={c.name}>{c.name}: old {c.old ? 'passed' : 'failed'}, new {c.new ? 'passed' : 'failed'}</li>)}</ul>;
}

function Skill({ skill, act, killed }) {
    const [draft, setDraft] = useState(null);
    const canRollBack = skill.versions.some((v) => v.status === 'active' && v.previous_id);
    const runs = skill.cases * 2;

    const save = async (event) => {
        event.preventDefault();
        if (await act(`skills/${skill.key}/versions`, { content: draft })) setDraft(null);
    };

    return (
        <article className="task-card">
            <h3>{skill.key}</h3>
            <p><b>In use now</b></p>
            <pre className="pre-wrap" dir="auto">{skill.active}</pre>
            <div className="row">
                <button onClick={() => setDraft(skill.active)}>Write a new version</button>
                {canRollBack && <button onClick={() => act(`skills/${skill.key}/rollback`)}>Roll back to the previous version</button>}
            </div>
            {draft !== null && (
                <form onSubmit={save}>
                    <label>New text<textarea rows="8" maxLength="4000" value={draft} onChange={(e) => setDraft(e.target.value)} required/></label>
                    <div className="row"><button>Save as proposal</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
                </form>
            )}
            {skill.versions.map((v) => (
                <details key={v.id} open={v.status === 'proposed'}>
                    <summary>Version {v.version} · {v.status}{v.test_status && ` · test ${v.test_status}`}</summary>
                    {v.reason && <p dir="auto">{v.reason}</p>}
                    <pre className="pre-wrap" dir="auto">{v.content}</pre>
                    <Report version={v}/>
                    {v.status === 'proposed' && (
                        <div className="row">
                            <button disabled={killed || v.test_status === 'running' || !skill.cases}
                                onClick={() => window.confirm(`This test uses ${runs} Codex runs today. Start it?`) && act(`skill-versions/${v.id}/test`)}>
                                Test ({runs} runs)
                            </button>
                            <button className="primary-button" disabled={v.test_status !== 'passed'}
                                onClick={() => act(`skill-versions/${v.id}/approve`, { hash: v.hash })}>
                                Approve this text
                            </button>
                        </div>
                    )}
                </details>
            ))}
        </article>
    );
}

export default function Skills({ state }) {
    const [skills, setSkills] = useState([]);
    const [error, setError] = useState('');

    const load = useCallback(() => api('skills').then(setSkills).catch((e) => setError(e.message)), []);

    // Reloaded when runs change, so a finished test shows up.
    useEffect(() => {
        load();
    }, [load, state.runs.map((r) => r.status).join()]);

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
            {skills.map((skill) => <Skill key={skill.key} skill={skill} act={act} killed={state.workspace.killed}/>)}
        </section>
    );
}
