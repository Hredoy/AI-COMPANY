import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { pickVoice, sentences } from './speech.js';
import { WakeCapture } from './wake.js';
import Icon from './Icon.jsx';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export default function Voice({ state, reload, onActivity, onHeard, compact = false }) {
    const [language, setLanguage] = useState(() => localStorage.getItem('speech-language') || 'bn-BD');
    const [enabled, setEnabled] = useState(false);
    const [listening, setListening] = useState(false);
    const [active, setActive] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [heard, setHeard] = useState('');
    const [speakerMuted, setSpeakerMuted] = useState(() => localStorage.getItem('jarvis-speaker-muted') === 'true');
    const [status, setStatus] = useState(() => !window.isSecureContext
        ? 'Microphone requires HTTPS or localhost.'
        : !Recognition ? 'Speech recognition is unavailable. Try Chrome or Edge.' : '');
    const session = useRef(null);
    const capture = useRef(new WakeCapture());
    const enabledRef = useRef(false);
    const mutedRef = useRef(speakerMuted);
    const languageRef = useRef(language);
    const speaking = useRef(false);
    const killed = useRef(state.workspace.killed);
    const mounted = useRef(true);
    const restartTimer = useRef(null);
    const startTimer = useRef(null);
    const flushTimer = useRef(null);
    const playback = useRef(0);
    const audioRef = useRef(null);
    const reloadRef = useRef(reload);
    const reply = [...state.messages].reverse().find(m => m.role === 'jarvis');
    const spoken = useRef(reply?.id ?? 0);
    languageRef.current = language;
    killed.current = state.workspace.killed;
    reloadRef.current = reload;

    function stopSession() {
        clearTimeout(restartTimer.current);
        clearTimeout(startTimer.current);
        const current = session.current;
        session.current = null;
        if (current) {
            current.onend = null;
            current.onresult = null;
            current.onerror = null;
            try { current.abort(); } catch {}
        }
        if (mounted.current) setListening(false);
    }

    function cancelRecognition() {
        stopSession();
        clearTimeout(flushTimer.current);
        capture.current.reset();
        if (mounted.current) setHeard('');
        if (mounted.current) setActive(false);
    }

    function setMic(on) {
        enabledRef.current = on;
        if (mounted.current) setEnabled(on);
    }

    function scheduleStart() {
        clearTimeout(restartTimer.current);
        if (mounted.current && enabledRef.current && !speaking.current && !killed.current) {
            restartTimer.current = setTimeout(startRecognition, 500);
        }
    }

    async function sendCommand() {
        const text = capture.current.command.trim();
        cancelRecognition();
        scheduleStart();
        if (!text || killed.current || !mounted.current) return;
        setStatus('Sending command.');
        try {
            await api('chat', { text, source: 'voice', speech_language: languageRef.current === 'en-US' ? 'en-US' : 'bn-BD' });
            await reloadRef.current();
            if (mounted.current && !capture.current.active) setStatus('Command sent. Waiting for JARVIS.');
        } catch (e) {
            if (mounted.current) setStatus(e.message+' · '+text);
        }
    }

    function startRecognition() {
        if (!Recognition || session.current || killed.current || speaking.current || !enabledRef.current) return;
        const current = new Recognition();
        current.lang = languageRef.current;
        current.continuous = true;
        current.interimResults = true;
        capture.current.beginSession();
        current.onstart = () => {
            if (session.current !== current) return;
            clearTimeout(startTimer.current);
            setListening(true);
            if (!capture.current.active) setStatus('Microphone connected. Say JARVIS.');
        };
        current.onresult = event => {
            const transcript = Array.from(event.results, result => result[0].transcript.trim()).join(' ');
            setHeard(transcript.slice(-180));
            const { activated, changed } = capture.current.update(transcript);
            if (!capture.current.active || (!activated && !changed)) return;
            setActive(true);
            setStatus(capture.current.command || 'Wake word heard. Say your command.');
            clearTimeout(flushTimer.current);
            flushTimer.current = setTimeout(() => {
                if (capture.current.command.trim()) sendCommand();
                else {
                    cancelRecognition();
                    setStatus('Wake word timed out. Say JARVIS again.');
                    scheduleStart();
                }
            }, capture.current.command.trim() ? 2200 : 10000);
        };
        current.onerror = event => {
            clearTimeout(startTimer.current);
            if (event.error === 'no-speech' || event.error === 'aborted') return;
            setMic(false);
            cancelRecognition();
            setStatus(event.error === 'not-allowed' || event.error === 'service-not-allowed'
                ? 'Microphone permission denied. Allow it in browser settings.'
                : 'Speech recognition stopped ('+event.error+'). Enable the mic to retry.');
        };
        current.onend = () => {
            if (session.current !== current) return;
            clearTimeout(startTimer.current);
            session.current = null;
            setListening(false);
            scheduleStart();
        };
        session.current = current;
        try {
            current.start();
            if (!capture.current.active) setStatus('Starting microphone…');
            startTimer.current = setTimeout(() => {
                if (session.current !== current) return;
                setMic(false);
                cancelRecognition();
                setStatus('Speech service did not start. Check microphone permissions and browser connectivity, then enable the mic again.');
            }, 10000);
        } catch {
            session.current = null;
            setMic(false);
            cancelRecognition();
            setStatus('Could not start the microphone. Try enabling it again.');
        }
    }

    async function toggleMic() {
        if (enabledRef.current) {
            localStorage.setItem('jarvis-mic-enabled', 'false');
            setMic(false);
            cancelRecognition();
            setStatus('Microphone muted.');
        } else {
            if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !Recognition) {
                setStatus('Microphone needs HTTPS or localhost and a browser with speech recognition.');
                return;
            }
            localStorage.setItem('jarvis-mic-enabled', 'true');
            setMic(true);
            setStatus('Requesting microphone permission…');
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                stream.getTracks().forEach(track => track.stop());
                if (!enabledRef.current || !mounted.current || killed.current) return;
                if (speaking.current) setStatus('Listening resumes after the reply.');
                else startRecognition();
            } catch (error) {
                if (!enabledRef.current || !mounted.current) return;
                setMic(false);
                setStatus(error.name === 'NotAllowedError'
                    ? 'Microphone permission denied. Allow it in browser site settings.'
                    : 'Microphone unavailable ('+error.name+'). Check your audio input device.');
            }
        }
    }

    function activateCommand() {
        if (!enabledRef.current || speaking.current || killed.current) return;
        cancelRecognition();
        capture.current.activate();
        setActive(true);
        setStatus('Command active. Speak now.');
        flushTimer.current = setTimeout(() => {
            if (capture.current.command.trim()) sendCommand();
            else { cancelRecognition(); setStatus('Command timed out.'); scheduleStart(); }
        }, 10000);
        startRecognition();
    }

    function quiet() {
        playback.current++;
        if (audioRef.current) {
            const { audio, url } = audioRef.current;
            audioRef.current = null;
            audio.pause();
            URL.revokeObjectURL(url);
        }
        window.speechSynthesis?.cancel();
        speaking.current = false;
        setPlaying(false);
        scheduleStart();
    }

    async function play(message) {
        if (!message) return;
        quiet();
        const text = message.speech_text || message.text;

        speaking.current = true;
        cancelRecognition();
        const id = ++playback.current;
        const finish = () => {
            if (id !== playback.current || !mounted.current) return;
            if (audioRef.current) {
                URL.revokeObjectURL(audioRef.current.url);
                audioRef.current = null;
            }
            speaking.current = false;
            setPlaying(false);
            scheduleStart();
        };
        setPlaying(true);
        setStatus('Preparing voice reply.');
        const bengali = /\p{Script=Bengali}/u.test(text);
        if (((bengali && state.piper_voice) || state.azure_voice) && (message.id || message.test)) {
            try {
                const token = document.cookie.match(/XSRF-TOKEN=([^;]+)/);
                const res = message.test
                    ? await fetch('/api/voice/test', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg', 'X-XSRF-TOKEN': token ? decodeURIComponent(token[1]) : '' },
                        body: JSON.stringify({ language })
                    })
                    : await fetch('/api/messages/'+message.id+'/speech');
                if (!res.ok) throw new Error('Speech service unavailable');
                const blob = await res.blob();
                if (id !== playback.current || !mounted.current) return;
                const url = URL.createObjectURL(blob);
                const audio = new Audio(url);
                audioRef.current = { audio, url };
                audio.onended = finish;
                audio.onerror = () => {
                    if (id === playback.current) setStatus('Audio playback failed. Try Test voice.');
                    finish();
                };
                await audio.play();
                if (id === playback.current) setStatus('Speaking reply.');
                return;
            } catch {
                if (id !== playback.current || !mounted.current) return;
                if (audioRef.current) {
                    audioRef.current.audio.pause();
                    URL.revokeObjectURL(audioRef.current.url);
                    audioRef.current = null;
                }
                if (bengali && state.piper_voice) {
                    setStatus('Local Bengali voice or playback failed. Check the Piper service and try Test voice.');
                    finish();
                    return;
                }
            }
        }
        if (!window.speechSynthesis) { setStatus('Speech playback is unavailable.'); finish(); return; }
        const voice = pickVoice(window.speechSynthesis.getVoices(), text);
        const lang = bengali ? 'bn-BD' : 'en-US';
        if (!voice && window.speechSynthesis.getVoices().length) {
            setStatus(bengali ? 'Bengali voice unavailable. Check the Piper service.' : 'English voice unavailable.');
            finish();
            return;
        }
        const parts = sentences(text).map(part => {
            const utterance = new SpeechSynthesisUtterance(part);
            utterance.lang = voice?.lang || lang;
            if (voice) utterance.voice = voice;
            return utterance;
        });
        if (!parts.length) { finish(); return; }
        let started = false;
        const watchdog = setTimeout(() => {
            if (!started && id === playback.current) {
                quiet();
                setStatus('Voice playback was blocked. Press Test voice or Play last reply.');
            }
        }, 5000);
        parts[0].onstart = () => {
            started = true;
            clearTimeout(watchdog);
            if (id === playback.current) setStatus('Speaking reply.');
        };
        parts[parts.length - 1].onend = () => { clearTimeout(watchdog); finish(); };
        parts.forEach(part => { part.onerror = event => {
            clearTimeout(watchdog);
            if (id !== playback.current) return;
            setStatus('Voice unavailable ('+event.error+'). Install a matching system voice or configure Azure Speech.');
            finish();
        }; });
        setStatus('Starting voice playback.');
        parts.forEach(part => window.speechSynthesis.speak(part));
    }
    useEffect(() => {
        const id = reply?.id ?? 0;
        if (id > spoken.current && !mutedRef.current && !killed.current) play(reply);
        spoken.current = id;
    }, [reply?.id]);

    useEffect(() => {
        if (state.workspace.killed) {
            setMic(false);
            cancelRecognition();
            quiet();
            setStatus('Execution stopped.');
        }
    }, [state.workspace.killed]);

    useEffect(() => {
        mounted.current = true;
        window.speechSynthesis?.getVoices();
        let valid = true;
        if (Recognition && navigator.permissions?.query && localStorage.getItem('jarvis-mic-enabled') !== 'false') {
            navigator.permissions.query({ name: 'microphone' }).then(permission => {
                if (!valid || !mounted.current || killed.current || enabledRef.current) return;
                if (permission.state === 'granted') { setMic(true); startRecognition(); }
                else setStatus('Enable the microphone to start wake-word listening.');
            }).catch(() => {});
        }
        return () => {
            valid = false;
            mounted.current = false;
            enabledRef.current = false;
            playback.current++;
            cancelRecognition();
            if (audioRef.current) {
                audioRef.current.audio.pause();
                URL.revokeObjectURL(audioRef.current.url);
                audioRef.current = null;
            }
            window.speechSynthesis?.cancel();
        };
    }, []);

    useEffect(() => {
        onActivity?.(state.workspace.killed ? 'stopped' : playing ? 'speaking' : active ? 'listening' : listening ? 'waiting' : enabled ? 'ready' : 'muted');
    }, [onActivity, state.workspace.killed, playing, active, listening, enabled]);

    useEffect(() => {
        onHeard?.(heard);
    }, [onHeard, heard]);

    function toggleSpeaker() {
        const next = !mutedRef.current;
        mutedRef.current = next;
        setSpeakerMuted(next);
        localStorage.setItem('jarvis-speaker-muted', String(next));
        if (next) quiet();
    }

    function changeLanguage(event) {
        const next = event.target.value;
        languageRef.current = next;
        setLanguage(next);
        localStorage.setItem('speech-language', next);
        cancelRecognition();
        scheduleStart();
    }

    return <section id="jarvis-voice-controls" className={'voice-controls '+(compact ? 'voice-dock' : 'voice-main')} aria-label="Voice controls">
        <div className="voice-heading"><Icon name="mic" size={17}/><strong>JARVIS voice</strong>
            <span className={'voice-state '+(listening ? 'is-listening' : '')}><span className="status-dot"/>
                {playing ? 'Speaking' : active ? 'Command active' : listening ? 'Wake word ready' : enabled ? 'Reconnecting' : 'Mic muted'}
            </span>
        </div>
        <div className="voice-actions">
            <button type="button" disabled={!Recognition || state.workspace.killed} aria-pressed={enabled} onClick={toggleMic}>
                <Icon name="mic" size={16}/>{enabled ? 'Mute mic' : 'Enable mic'}
            </button>
            {enabled && <button type="button" disabled={playing || active || !listening} onClick={activateCommand}>Start command</button>}
            <button type="button" onClick={toggleSpeaker} aria-pressed={speakerMuted}>{speakerMuted ? 'Unmute JARVIS' : 'Mute JARVIS'}</button>
            {compact && <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>{expanded ? 'Less' : 'Options'}</button>}
        </div>
        {(!compact || expanded) && <>
            <div className="voice-actions">
                <label className="voice-language">Language<select value={language} onChange={changeLanguage}>
                    <option value="bn-BD">{'\u09ac\u09be\u0982\u09b2\u09be / Banglish'}</option><option value="en-US">English</option>
                </select></label>
                <button type="button" disabled={state.workspace.killed} onClick={() => play({ test: true, text: language === 'bn-BD' ? '\u0986\u09ae\u09bf \u099c\u09be\u09b0\u09ad\u09bf\u09b8\u0964 \u0986\u09ae\u09bf \u09aa\u09cd\u09b0\u09b8\u09cd\u09a4\u09c1\u09a4\u0964' : 'I am JARVIS. I am ready.' })}>Test voice</button>
                {reply && !playing && <button type="button" onClick={() => play(reply)}>Play last reply</button>}
                {playing && <button type="button" onClick={quiet}>Stop audio</button>}
            </div>
            <p className="voice-note">Say JARVIS, then your command. A 2.2 second pause sends it. The browser may use an online speech service.</p>
            {!Recognition && <p className="voice-note">Speech recognition is unavailable. Try Chrome or Edge.</p>}\
            <p className="voice-note">{state.piper_voice ? 'Bengali voice uses local Piper.' : state.azure_voice ? 'Voice uses Azure Speech.' : 'Voice uses your browser or installed system voice.'}</p>
        </>}
        {status && <p className="voice-note" role="status" dir="auto">{status}</p>}
        {heard && (!compact || expanded) && <p className="voice-note" dir="auto">Heard: {heard}</p>}
    </section>;
}
