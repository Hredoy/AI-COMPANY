import { useState } from 'react';
import { api } from './api.js';

export default function Login({ onDone }) {
    const [step, setStep] = useState(null);
    const [error, setError] = useState('');

    const submit = async (event) => {
        event.preventDefault();
        setError('');
        const values = Object.fromEntries(new FormData(event.target));
        try {
            if (step) {
                await api('otp', values);
                onDone();
            } else {
                setStep(await api('login', values));
            }
        } catch (e) {
            setError(e.message);
        }
    };

    return (
        <form className="login" onSubmit={submit} key={step ? 'otp' : 'password'}>
            <h1>Sign in</h1>
            {step?.step === 'enroll' && <p>Add this key to your authenticator app (time-based): <code>{step.secret}</code></p>}
            {step ? (
                <label>6-digit code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" required autoFocus /></label>
            ) : (
                <>
                    <label>Email<input name="email" type="email" autoComplete="username" required /></label>
                    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
                </>
            )}
            <button>Continue</button>
            {error && <p role="alert">{error}</p>}
        </form>
    );
}
