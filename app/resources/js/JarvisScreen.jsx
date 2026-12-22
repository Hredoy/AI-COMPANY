import NeuralCore from './NeuralCore.jsx';
import Icon from './Icon.jsx';

export default function JarvisScreen({ activity, state, openChat }) {
    const labels = { listening: 'Command active', waiting: 'Waiting for JARVIS', speaking: 'Speaking', ready: 'Reconnecting', muted: 'Microphone muted', stopped: 'Execution stopped', idle: 'Connecting' };
    const reply = [...state.messages].reverse().find(m => m.role === 'jarvis');
    const preview = reply ? Array.from(reply.text || '').slice(0, 240).join('') : '';
    return <section className={'jarvis-screen activity-'+activity}>
        <div className="jarvis-stage">
            <div className="stage-caption"><span className="tiny-square"/> VOICE INTERFACE</div>
            <div className="jarvis-orb"><NeuralCore/><div className="orb-wave" aria-hidden="true">{Array.from({ length: 19 }, (_, i) => <i key={i} style={{ '--bar': i }}/>)}</div></div>
            <h1>JARVIS</h1>
            <div className="stage-status" role="status"><span className="status-dot"/>{labels[activity] || 'Ready'}</div>
            <p>Speak to your workspace or open chat to type.</p>
        </div>
        <div className="jarvis-response">
            <div className="panel-heading"><div><div className="eyebrow">LATEST RESPONSE</div><h2>JARVIS output</h2></div>
                <button className="text-button" onClick={openChat}>Open chat <Icon name="arrow" size={16}/></button>
            </div>
            <p dir="auto">{preview ? preview+(Array.from(reply.text).length > 240 ? '…' : '') : 'Your next response will appear here.'}</p>
        </div>
    </section>;
}
