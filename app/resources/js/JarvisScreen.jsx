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

export default function JarvisScreen({ activity, state, heard = '', openChat }) {
    const reply = [...state.messages].reverse().find(m => m.role === 'jarvis');
    const activeRuns = state.runs.filter(r => ['queued', 'running'].includes(r.status)).length;
    const input = activity === 'listening' ? 'Command capture' : activity === 'waiting' ? 'Wake word listening' : activity === 'ready' ? 'Reconnecting' : 'Inactive';
    const output = activity === 'speaking' ? 'Playing response' : 'Standby';
    const transcript = heard && ['listening','waiting'].includes(activity) ? heard : '';
    const preview = reply ? Array.from(reply.text || '').slice(0, 600).join('') : '';

    return <section className={'jarvis-screen activity-'+activity}>
        <div className="jarvis-stage holo-stage">
            <div className="holo-header">
                <div><div className="holo-eyebrow"><span className="tiny-square"/> VOICE INTERFACE</div>
                    <h1>JARVIS <span>CORE</span></h1></div>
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
                </div>
                <div className="holo-center">
                    <HolographicCore activity={activity}/>
                    <div className="holo-core-label"><span/> JARVIS CORE <span/></div>
                </div>
                <div className="holo-rail holo-transcript">
                    <div className="holo-rail-title"><Icon name="mic" size={16}/> Live transcript</div>
                    <p dir="auto" className={transcript ? 'has-transcript' : ''}>{transcript || (activity === 'waiting'
                        ? 'Say “JARVIS” to activate.' : activity === 'listening' ? 'Listening for your command…'
                        : activity === 'speaking' ? 'Microphone paused during playback.' : 'Enable the microphone to listen.')}</p>
                </div>
            </div>
            <div className="holo-signal"><span>VOICE SIGNAL</span><Waveform activity={activity}/><span>{activity === 'speaking' ? 'OUTPUT' : activity === 'listening' ? 'CAPTURE' : activity === 'waiting' ? 'STANDBY' : 'OFFLINE'}</span></div>
        </div>
        <div className="jarvis-response">
            <div className="panel-heading"><div><div className="eyebrow">LATEST RESPONSE</div><h2>JARVIS output</h2></div>
                <button className="text-button" onClick={openChat}>Open chat <Icon name="arrow" size={16}/></button>
            </div>
            <p dir="auto">{preview ? preview+(Array.from(reply.text || '').length > 600 ? '…' : '') : 'Your next response will appear here.'}</p>
        </div>
    </section>;
}
