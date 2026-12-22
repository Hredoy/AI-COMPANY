import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { pickVoice, sentences } from './speech.js';

// The browser does the listening and speaking. Chrome sends the audio to Google to recognise it.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export default function Voice({ state, reload }) {
    const [language, setLanguage] = useState(() => localStorage.getItem('speech-language') || 'bn-BD');
    const [status, setStatus] = useState('');
    const [listening, setListening] = useState(false);
    const [playing, setPlaying] = useState(false);
    const recognition = useRef(null);
    // Replies already on screen when the page opened are not read out.
    const spoken = useRef(null);
    const killed = state.workspace.killed;

    const reply = [...state.messages].reverse().find((m) => m.role === 'jarvis' && m.source === 'voice');

    const quiet = () => {
        window.speechSynthesis.cancel();
        setPlaying(false);
    };

    const play = (message) => {
        quiet();
        const text = message.speech_text || message.text;
        const voice = pickVoice(window.speechSynthesis.getVoices(), text);
        if (!voice) {
            setStatus('This browser has no voice for that language, so the reply is text only.');
            return;
        }
        const parts = sentences(text).map((part) => Object.assign(new SpeechSynthesisUtterance(part), { voice, lang: voice.lang }));
        if (!parts.length) return;
        parts[parts.length - 1].onend = () => setPlaying(false);
        setPlaying(true);
        parts.forEach((part) => window.speechSynthesis.speak(part));
    };

    useEffect(() => {
        const id = reply?.id ?? 0;
        if (spoken.current !== null && id > spoken.current && !killed) play(reply);
        spoken.current = id;
    }, [reply?.id]);

    useEffect(() => {
        if (killed) {
            quiet();
            recognition.current?.abort();
        }
    }, [killed]);

    useEffect(() => {
        window.speechSynthesis.getVoices(); // the list loads in the background
        return () => {
            window.speechSynthesis.cancel();
            recognition.current?.abort();
        };
    }, []);

    if (!Recognition) return <p>Voice needs Google Chrome. This browser cannot listen.</p>;

    const send = async (text) => {
        try {
            await api('chat', { text, source: 'voice' });
            setStatus(`Heard: ${text}`);
            await reload();
        } catch (e) {
            setStatus(`${e.message} Heard: ${text}`);
        }
    };

    const start = () => {
        if (recognition.current || killed) return;
        quiet();
        const session = new Recognition();
        session.lang = language;
        session.continuous = true;
        session.interimResults = true;
        let heard = '';
        let failure = '';
        session.onresult = (event) => {
            heard = [...event.results].map((result) => result[0].transcript).join('').trim();
            setStatus(heard);
        };
        session.onerror = (event) => {
            if (event.error === 'not-allowed') failure = 'No microphone access. Allow it for this page and try again.';
            else if (event.error !== 'no-speech' && event.error !== 'aborted') failure = `The browser could not listen (${event.error}).`;
        };
        session.onend = () => {
            recognition.current = null;
            setListening(false);
            if (failure) setStatus(failure);
            else if (heard) send(heard);
            else setStatus('I did not catch that. Check the language and try again.');
        };
        recognition.current = session;
        session.start();
        setListening(true);
        setStatus('Listening… release to send.');
    };

    // Lets the browser finish the last words before it reports the end.
    const stop = () => recognition.current?.stop();

    const onKey = (action) => (e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault();
        if (!e.repeat) action();
    };

    return (
        <div className="voice">
            <label>
                I will speak
                <select value={language} onChange={(e) => { setLanguage(e.target.value); localStorage.setItem('speech-language', e.target.value); }}>
                    <option value="bn-BD">বাংলা / Banglish</option>
                    <option value="en-US">English</option>
                </select>
            </label>
            <button type="button" className={listening ? 'danger' : ''} aria-pressed={listening} disabled={killed}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start(); }}
                onPointerUp={stop} onPointerCancel={stop} onKeyDown={onKey(start)} onKeyUp={onKey(stop)} onBlur={stop}>
                Hold to talk
            </button>
            {reply && !playing && <button type="button" onClick={() => play(reply)}>Play reply</button>}
            {playing && <button type="button" onClick={quiet}>Stop audio</button>}
            <span role="status" dir="auto">{status}</span>
        </div>
    );
}
