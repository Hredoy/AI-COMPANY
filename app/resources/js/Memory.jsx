import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

const KINDS = ['fact', 'preference', 'identity'];

export default function Memory() {
    const [data, setData] = useState({ pending: [], memories: [], documents: [] });
    const [search, setSearch] = useState('');
    const [old, setOld] = useState(false);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        try {
            setData(await api(`memory?q=${encodeURIComponent(search)}${old ? '&old=1' : ''}`));
        } catch (e) {
            setError(e.message);
        }
    }, [search, old]);

    useEffect(() => {
        load();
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

    const add = async (event) => {
        event.preventDefault();
        const form = event.target;
        if (await act('memory', Object.fromEntries(new FormData(form)))) form.reset();
    };

    const correct = (m) => {
        const content = window.prompt('Correct this memory. The old version is kept as out of date.', m.content);
        if (content && content !== m.content) act(`memory/${m.id}`, { content });
    };

    const upload = async (event) => {
        const file = event.target.files[0];
        if (!file) return;
        const form = new FormData();
        form.append('file', file);
        event.target.value = '';
        await act('documents', form);
    };

    return (
        <section>
            {error && <p className="banner" role="alert">{error}</p>}
            {data.pending.length > 0 && (
                <>
                    <h2>Waiting for your OK</h2>
                    <p>Payel proposed these. They are not used until you keep them.</p>
                    <ul>
                        {data.pending.map((m) => (
                            <li key={m.id}>
                                <p dir="auto">
                                    <b>{m.content}</b> <small>{m.kind}</small>
                                    {m.said && <><br />You said: {m.said}</>}
                                    {m.replaces && <><br />Replaces: {m.replaces}</>}
                                </p>
                                <button onClick={() => act(`memory/${m.id}/approve`)}>Keep</button>
                                <button onClick={() => act(`memory/${m.id}/delete`)}>Discard</button>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            <form onSubmit={add} className="row">
                <label>New memory<input name="content" required maxLength="500" dir="auto" /></label>
                <label>Kind<select name="kind">{KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
                <label>For<select name="department"><option value="">everyone</option><option value="finance">finance only</option><option value="marketing">marketing only</option><option value="sales">sales only</option><option value="legal">legal only</option></select></label>
                <button>Add</button>
            </form>
            <div className="row">
                <label>Search<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
                <label className="inline"><input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} /> Show out-of-date</label>
            </div>
            {!data.memories.length && <p>No memories yet.</p>}
            <ul>
                {data.memories.map((m) => (
                    <li key={m.id} className={m.superseded_at ? 'old' : ''}>
                        <p dir="auto">
                            {m.content} <small>#{m.id} · {m.kind}{m.department && ` · ${m.department} only`}{m.pinned && ' · pinned'} · {m.source_message_id ? 'from chat' : 'added here'}{m.superseded_at && ' · out of date'}</small>
                        </p>
                        {!m.superseded_at && (
                            <>
                                <button onClick={() => correct(m)}>Correct</button>
                                <button aria-pressed={m.pinned} onClick={() => act(`memory/${m.id}/pin`)}>{m.pinned ? 'Unpin' : 'Pin'}</button>
                            </>
                        )}
                        <button onClick={() => window.confirm('Delete this memory and its earlier versions? This cannot be undone.') && act(`memory/${m.id}/delete`)}>Delete</button>
                    </li>
                ))}
            </ul>
            <h2>Reference documents</h2>
            <label>Add a .txt or .md file (up to 200 KB)<input type="file" accept=".txt,.md" onChange={upload} /></label>
            <ul>
                {data.documents.map((doc) => (
                    <li key={doc.name}>
                        {doc.name} <button onClick={() => window.confirm(`Remove ${doc.name}?`) && act('documents/delete', { name: doc.name })}>Remove</button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
