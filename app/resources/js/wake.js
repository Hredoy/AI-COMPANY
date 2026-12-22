const wakePattern = /(?:^|[^\p{L}\p{M}\p{N}])(?:jar[\s-]*vis(?:h|s)?|jervis|\u099c\u09be\u09b0\u09ad\u09bf\u09b8|\u099c\u09be\u09b0\u09cd\u09ad\u09bf\u09b8|\u099c\u09be\u09b0\u09ad\u09c0\u09b8|\u099c\u09be\u09b0\u09cd\u09ad\u09c0\u09b8|\u099c\u09be\u09b0\u09ad\u09bf\u099c|\u099c\u09be\u09b0\u09cd\u09ad\u09bf\u099c|\u099c\u09be\u09b0\u09ad\u09bf\u09b6|\u099c\u09be\u09b0\u09cd\u09ad\u09bf\u09b6)(?=$|[^\p{L}\p{M}\p{N}])/iu;

export function findWake(text) {
    const match = wakePattern.exec(text.normalize('NFC'));
    if (!match) return null;
    return { end: match.index + match[0].length };
}

const clean = text => text.replace(/^[\s,.:;!?\u0964\u2026-]+/u, '').trim();

export class WakeCapture {
    constructor() { this.reset(); }

    reset() {
        this.active = false;
        this.command = '';
        this.base = '';
        this.carried = false;
    }

    activate() {
        this.reset();
        this.active = true;
        this.carried = true;
    }

    beginSession() {
        this.base = this.active ? this.command : '';
        this.carried = this.active;
    }

    update(transcript) {
        transcript = transcript.normalize('NFC');
        let activated = false;
        let tail = transcript;
        if (!this.carried) {
            const wake = findWake(transcript);
            if (!wake) return { activated: false, changed: false };
            tail = transcript.slice(wake.end);
            if (!this.active) { this.active = true; activated = true; }
        }
        const next = clean([this.base, clean(tail)].filter(Boolean).join(' '));
        const changed = next !== this.command;
        this.command = next;
        return { activated, changed };
    }
}
