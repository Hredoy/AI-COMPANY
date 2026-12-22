import HolographicCore from './HolographicCore.jsx';
import Icon from './Icon.jsx';

const labels = {
    listening: 'Listening to command', waiting: 'Wake word ready', speaking: 'Speaking',
    ready: 'Reconnecting', muted: 'Microphone muted', stopped: 'Execution stopped', idle: 'Connecting',
};

function Waveform({ activity }) {
    return <div className={'signal-wave signal-'+activity} aria-hidden="true">
        {Array.from({ length: 37 }, (_, i) => <i key={i} style={{
            '--height': (7 + Math.abs(Math.sin(i*1.71)*Math.cos(i*.37))*31)+'px',
            '--delay': (-i*.073)+'s',
        }}/>)}
    </div>;
}

export default function JarvisScreen({ activity, state, heard = '', openChat, openSpecialists }) {
    const reply = [...state.messages].reverse().find(m => m.role === 'jarvis');
    const activeRuns = state.runs.filter(r => ['queued', 'running'].includes(r.status)).length;
    const input = activity === 'listening' ? 'Command capture' : activity === 'waiting' ? 'Wake word listening' : activity === 'ready' ? 'Reconnecting' : 'Inactive';
    const output = activity === 'speaking' ? 'Playing response' : 'Standby';
    const transcript = heard;
    // Saved messages, so earlier commands survive the next one and a reload.
    const commands = state.messages.filter(m => m.role === 'user' && m.source === 'voice').slice(-5).reverse();
    const preview = reply ? Array.from(reply.text || '').slice(0, 600).join('') : '';
    const featured = ['fde', 'cto', 'business-analyst', 'marketing-strategist', 'finance-analyst', 'legal-researcher']
        .map(key => state.specialists?.find(s => s.key === key)).filter(Boolean);
    const latest = state.delegations?.[0];

    return <section className={'jarvis-screen activity-'+activity}>
        <div className="jarvis-stage holo-stage">
            <div className="holo-header">
                <div><div className="holo-eyebrow"><span className="tiny-square"/> VOICE INTERFACE</div>
                    <h1>PAYEL <span>CORE</span></h1></div>
                <div className="holo-header-actions">
                    <div className="holo-status" role="status"><span className="status-dot"/>{labels[activity] || 'Ready'}</div>
                    <button type="button" className="holo-control-link" onClick={() => document.getElementById('jarvis-voice-controls')?.scrollIntoView({ block: 'center' })}>
                        <Icon name="mic" size={15}/> Voice controls
                    </button>
                </div>
            </div>
            <div className="holo-body">
                <div className="holo-rail">
                    <div className="holo-stat"><Icon name="mic" size={19}/><span>Voice input<strong>{input}</strong></span></div>
                    <div className="holo-stat"><Icon name="orbit" size={19}/><span>Voice output<strong>{output}</strong></span></div>
                    <div className="holo-stat"><Icon name="runs" size={19}/><span>Execution<strong>{activeRuns} active runs</strong></span></div>
                    <div className="holo-stat"><Icon name="code" size={19}/><span>PC helper<strong>{state.helper_online ? 'Online' : 'Offline'}</strong></span></div>
                    <button type="button" className="holo-control-link" onClick={openSpecialists}>
                        <Icon name="layers" size={16}/> {state.specialists?.length ?? 0} specialists
                    </button>
                </div>
                <div className="holo-center">
                    <HolographicCore activity={activity}/>
                    <div className="holo-core-label"><span/> PAYEL CORE <span/></div>
                </div>
                <div className="holo-rail holo-transcript">
                    <div className="holo-rail-title"><Icon name="mic" size={16}/> Live transcript</div>
                    <p dir="auto" className={transcript ? 'has-transcript' : ''}>{transcript || (activity === 'waiting'
                        ? 'Say “Payel” to activate.' : activity === 'listening' ? 'Listening for your command…'
                        : activity === 'speaking' ? 'Microphone paused during playback.' : 'Enable the microphone to listen.')}</p>
                    {commands.length > 0 && <>
                        <div className="holo-rail-title">Recent commands</div>
                        <ol className="holo-commands">{commands.map(m => <li key={m.id} dir="auto">{m.text}</li>)}</ol>
                    </>}
                </div>
            </div>
            <div className="holo-signal"><span>VOICE SIGNAL</span><Waveform activity={activity}/><span>{activity === 'speaking' ? 'OUTPUT' : activity === 'listening' ? 'CAPTURE' : activity === 'waiting' ? 'STANDBY' : 'OFFLINE'}</span></div>
        </div>
        <section className="view-panel specialist-preview">
            <div className="panel-heading">
                <div><div className="eyebrow">PAYEL TEAM</div><h2>Specialists</h2></div>
                <button className="text-button" onClick={openSpecialists}>View directory <Icon name="arrow" size={16}/></button>
            </div>
            {latest && <p><b>Latest delegation · {latest.name}</b> · {latest.status}<br/>{latest.reason}</p>}
            <div className="specialist-preview-grid">{featured.map(s => <article key={s.id} className="specialist-card">
                <h3>{s.name === 'fde' || s.name === 'cto' ? s.name.toUpperCase() : s.name}</h3>
                <p>{s.purpose}</p>
            </article>)}</div>
        </section>
        <div className="jarvis-response">
            <div className="panel-heading"><div><div className="eyebrow">LATEST RESPONSE</div><h2>Payel output</h2></div>
                <button className="text-button" onClick={openChat}>Open chat <Icon name="arrow" size={16}/></button>
            </div>
            <p dir="auto">{preview ? preview+(Array.from(reply.text || '').length > 600 ? '…' : '') : 'Your next response will appear here.'}</p>
        </div>
    </section>;
}
