import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import Approvals from './Approvals.jsx';
import Computer from './Computer.jsx';
import Login from './Login.jsx';
import Skills from './Skills.jsx';
import Memory from './Memory.jsx';
import Icon from './Icon.jsx';
import NeuralCore from './NeuralCore.jsx';
import Voice from './Voice.jsx';
import JarvisScreen from './JarvisScreen.jsx';
import QueueHealth from './QueueHealth.jsx';
import Specialists from './Specialists.jsx';
import { pageUrl, readRoute } from './routes.js';
import { Chat, Tasks, Runs, Settings } from './WorkspaceViews.jsx';

const navigation = [
    ['Payel', 'orbit'], ['Overview', 'grid'], ['Chat', 'chat'], ['Tasks', 'tasks'], ['Runs', 'runs'], ['Approvals', 'layers'], ['Skills', 'bolt'],
    ['Specialists', 'layers'], ['Computer', 'code'], ['Memory', 'memory'], ['Settings', 'settings'],
];

const disciplines = [
    { name: 'Software engineering', skills: 'Architecture · Code · QA', icon: 'code', color: 'cyan', prompt: 'Help me with a software engineering task. ' },
    { name: 'Marketing', skills: 'Campaigns · Growth', icon: 'marketing', color: 'violet', prompt: 'Help me develop a marketing plan for ' },
    { name: 'Finance', skills: 'Budgets · Analysis', icon: 'finance', color: 'amber', prompt: 'Help me analyze the finances of ' },
    { name: 'Business analysis', skills: 'Requirements · Strategy', icon: 'chart', color: 'blue', prompt: 'Help me analyze the business requirements for ' },
    { name: 'Legal research', skills: 'Research · Contracts', icon: 'legal', color: 'rose', prompt: 'Help me research the legal considerations for ' },
    { name: 'FDE orchestration', skills: 'Integration · Planning', icon: 'orbit', color: 'mint', prompt: 'Help me plan a forward deployed engineering workflow for ' },
];

export default function Company() {
    const [state, setState] = useState(null);
    const [signedOut, setSignedOut] = useState(false);
    const [error, setError] = useState('');
    const [route, setRoute] = useState(() => readRoute(window.location));
    const { page: tab, runId } = route;
    const [voiceActivity, setVoiceActivity] = useState('idle');
    const [voiceHeard, setVoiceHeard] = useState('');
    const [draft, setDraft] = useState('');

    const load = useCallback(async () => {
        try {
            setState(await api('state'));
            setSignedOut(false);
            setError('');
        } catch (e) {
            if (e.status === 401) { setSignedOut(true); setState(null); }
            else setError(e.message);
        }
    }, []);

    const busy = !!state?.runs.some((r) => r.status === 'queued' || r.status === 'running');

    useEffect(() => {
        load();
        const timer = setInterval(load, busy ? 1000 : 3000);
        return () => clearInterval(timer);
    }, [load, busy]);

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

    useEffect(() => {
        const restore = () => setRoute(readRoute(window.location));
        window.addEventListener('popstate', restore);
        return () => window.removeEventListener('popstate', restore);
    }, []);

    const navigate = (page, id = null) => {
        const url = pageUrl(page, id);
        if (window.location.pathname + window.location.search !== url) window.history.pushState({}, '', url);
        setRoute({ page, runId: id });
        window.scrollTo({ top: 0 });
    };
    const command = (text = '') => { setDraft(text); navigate('Chat'); };
    const openRun = id => navigate('Runs', id);
    const setRunId = id => navigate('Runs', id);
    if (signedOut) return <Login onDone={load} />;
    if (!state) return <div className="boot-screen"><Icon name="orbit" size={36}/><p>{error || 'Connecting to workspace…'}</p></div>;

    const waiting = state.actions.filter((a) => a.status === 'waiting').length;
    const proposed = (state.specialists ?? []).filter((s) => !s.usable).length;

    return (
        <div className="app-shell">
            <aside className="sidebar">
                <div className="brand"><div className="brand-mark"><Icon name="orbit" size={29}/></div><div><strong>PAYEL</strong><span>COMPANY OS</span></div></div>
                <div className="workspace-switch"><div className="workspace-avatar">P</div><div><strong>{state.workspace.name}</strong><span>Private workspace</span></div></div>
                <div className="nav-caption">WORKSPACE</div>
                <nav className="side-nav" aria-label="Workspace navigation">
                    {navigation.map(([name, icon]) => <a key={name} href={pageUrl(name)} aria-current={tab === name ? 'page' : undefined} onClick={e => {
                        if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); navigate(name); }
                    }}><Icon name={icon}/><span>{name}</span>{name === 'Memory' && state.pending_memories > 0 && <b className="nav-count">{state.pending_memories}</b>}{name === 'Approvals' && waiting > 0 && <b className="nav-count">{waiting}</b>}{name === 'Specialists' && proposed > 0 && <b className="nav-count">{proposed}</b>}</a>)}
                </nav>
                <div className="sidebar-bottom">
                    <div className="sidebar-status"><span className={'status-dot '+(state.workspace.killed || state.workspace.paused_reason ? 'warn' : '')}/>{state.workspace.killed ? 'Execution stopped' : state.workspace.paused_reason ? 'Queue paused' : 'Workspace online'}</div>
                    <button className="logout" onClick={() => act('logout')}><Icon name="logout" size={18}/> Log out</button>
                </div>
            </aside>
            <main className="main-area">
                <div className="topbar">
                    <div className="breadcrumb"><span>Workspace</span><span className="slash">/</span><strong>{tab}</strong></div>
                    <div className="top-actions"><button className="mobile-logout" onClick={() => act('logout')} aria-label="Log out"><Icon name="logout" size={17}/></button><span className="live-indicator"><span className={'status-dot '+(state.workspace.killed ? 'warn' : '')}/>{state.workspace.killed ? 'Stopped' : 'Live workspace'}</span>
                        <button className="stop-control" onClick={() => act('kill', { on: !state.workspace.killed })}><Icon name="stop" size={17}/>{state.workspace.killed ? 'Release stop' : 'Kill switch'}</button></div>
                </div>
                <div className="page-content">
                    {state.workspace.killed && <p className="banner" role="alert">Kill switch is on. Nothing will run.</p>}
                    {state.workspace.paused_reason && <p className="banner" role="alert">{state.workspace.paused_reason} <button onClick={() => act('resume')}>Resume</button></p>}
                    {error && <p className="banner" role="alert">{error}</p>}
                    {tab === 'Payel' && <JarvisScreen activity={voiceActivity} heard={voiceHeard} state={state} openChat={() => navigate('Chat')} openSpecialists={() => navigate('Specialists')}/>}
                    {tab === 'Overview' && <Overview state={state} navigate={navigate} command={command} openRun={openRun}/>}
                    {tab === 'Chat' && <><PageHeading eyebrow="COMMUNICATION" title="Payel console" subtitle="Send a request and follow the conversation."/><Chat state={state} act={act} draft={draft} setDraft={setDraft}/></>}
                    {tab === 'Tasks' && <><PageHeading eyebrow="EXECUTION" title="Task registry" subtitle="Review requests, results and available run profiles."/><div className="view-panel"><Tasks state={state} act={act} openRun={openRun}/></div></>}
                    {tab === 'Runs' && <><PageHeading eyebrow="EXECUTION" title="Run monitor" subtitle="Inspect execution status and live output."/><QueueHealth/><div className="view-panel"><Runs state={state} act={act} runId={runId} setRunId={setRunId}/></div></>}
                    {tab === 'Approvals' && <><PageHeading eyebrow="PERMISSIONS" title="Approvals" subtitle="Review what agents propose before it happens."/><div className="view-panel"><Approvals state={state} act={act}/></div></>}
                    {tab === 'Specialists' && <><PageHeading eyebrow="ORCHESTRATION" title="Payel specialists" subtitle="See who Payel delegates to, why, and what they are working on."/><Specialists state={state} act={act} openRun={openRun}/></>}
                    {tab === 'Skills' && <><PageHeading eyebrow="GROWTH" title="Skills" subtitle="Versions of how your agents work. Nothing changes without a test and your click."/><div className="view-panel"><Skills state={state}/></div></>}
                    {tab === 'Computer' && <><PageHeading eyebrow="DESKTOP" title="Computer helper" subtitle="One step at a time, each approved by you on the desktop."/><div className="view-panel"><Computer state={state}/></div></>}
                    {tab === 'Memory' && <><PageHeading eyebrow="KNOWLEDGE" title="Memory library" subtitle="Manage saved context and reference documents."/><div className="view-panel"><Memory/></div></>}
                    {tab === 'Settings' && <><PageHeading eyebrow="CONFIGURATION" title="Workspace settings" subtitle="Configure the default execution profile."/><div className="view-panel"><Settings state={state} act={act}/></div></>}
                    <Voice state={state} reload={load} onActivity={setVoiceActivity} onHeard={setVoiceHeard} compact={tab !== 'Payel'}/>
                </div>
            </main>
        </div>
    );
}

function PageHeading({ eyebrow, title, subtitle }) {
    return <div className="page-heading"><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></div>;
}

function Overview({ state, navigate, command, openRun }) {
    const active = state.runs.filter(r => ['queued', 'running'].includes(r.status));
    const completed = state.tasks.filter(t => t.status === 'done').length;
    const review = state.tasks.filter(t => t.status === 'needs_info').length;
    const metrics = [
        ['Active runs', active.length, 'runs', 'cyan', 'Queued or running'],
        ['Tasks recorded', state.tasks.length, 'tasks', 'violet', 'Recent task window'],
        ['Completed', completed, 'tasks', 'mint', 'Within recent tasks'],
        ['Needs input', review + state.pending_memories, 'memory', 'amber', 'Tasks & memory review'],
    ];
    return <>
        <PageHeading eyebrow="SYSTEM OVERVIEW" title="Command center" subtitle="Your AI workspace, execution activity and specialist workflows."/>
        <section className="core-panel">
            <div className="core-copy">
                <div className="core-kicker"><span className="tiny-square"/> ORCHESTRATION INTERFACE</div>
                <h2>Payel core</h2>
                <p>Direct your workspace from a single console. Submit a request, track execution and review results.</p>
                <button className="primary-button" onClick={() => command()} disabled={state.workspace.killed}><Icon name="bolt" size={18}/> New command <Icon name="arrow" size={17}/></button>
            </div>
            <div className="core-graphic"><NeuralCore/><span className="graphic-caption">CORE SCHEMATIC · 01</span></div>
        </section>
        <section className="metrics-grid" aria-label="Workspace metrics">
            {metrics.map(([label, value, icon, color, note]) => <button className={'metric-card '+color} key={label} onClick={() => navigate(label === 'Active runs' ? 'Runs' : label === 'Needs input' && !review ? 'Memory' : 'Tasks')}>
                <div className="metric-top"><span className="icon-tile"><Icon name={icon} size={19}/></span><Icon name="arrow" size={15} className="metric-arrow"/></div>
                <strong>{value.toString().padStart(2, '0')}</strong><span className="metric-label">{label}</span><small>{note}</small>
            </button>)}
        </section>
        <div className="lower-grid">
            <section className="panel activity-panel">
                <div className="panel-heading"><div><div className="eyebrow">EXECUTION LOG</div><h2>Recent activity</h2></div><button className="text-button" onClick={() => navigate('Tasks')}>All tasks <Icon name="arrow" size={15}/></button></div>
                {state.tasks.length ? <div className="activity-list">{state.tasks.slice(0, 5).map(t => {
                    const run = state.runs.find(r => r.task_id === t.id);
                    return <button className="activity-row" key={t.id} onClick={() => run ? openRun(run.id) : navigate('Tasks')}>
                        <span className="activity-icon"><Icon name="tasks" size={18}/></span>
                        <span className="activity-title"><strong>{t.title}</strong><small>Task #{t.id}{t.category ? ' · '+t.category : ''}</small></span>
                        <span className={'status-pill '+String(t.status).replaceAll('_','-')}>{String(t.status).replaceAll('_',' ')}</span>
                    </button>;
                })}</div> : <div className="empty-state"><Icon name="tasks" size={25}/><p>No tasks recorded yet.</p><button className="text-button" onClick={() => command()}>Submit a command <Icon name="arrow" size={15}/></button></div>}
            </section>
            <section className="panel disciplines-panel">
                <div className="panel-heading"><div><div className="eyebrow">CAPABILITY MAP</div><h2>Specialist domains</h2></div><Icon name="layers" className="muted-icon"/></div>
                <p className="panel-description">Choose a domain to prepare a command.</p>
                <div className="domain-grid">{disciplines.map(d => <button className={'domain '+d.color} key={d.name} onClick={() => command(d.prompt)}><span className="domain-icon"><Icon name={d.icon} size={19}/></span><span className="domain-copy"><strong>{d.name}</strong><small>{d.skills}</small></span></button>)}</div>
            </section>
        </div>
        <div className="workspace-foot"><span><span className="status-dot"/> Workspace telemetry</span><span>Codex runs today <b>{state.usage.codex_today}{state.usage.cap ? ` / ${state.usage.cap}` : ''}</b></span></div>
    </>;
}
