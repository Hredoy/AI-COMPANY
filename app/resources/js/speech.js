/** Chrome cuts long utterances off, so read one sentence at a time. */
export function sentences(text) {
    return (text.match(/[^.!?।\n]+[.!?।]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

/** A voice for the text's language, preferring Bangladesh for Bangla. Null if the browser has none. */
export function pickVoice(voices, text) {
    const wanted = /[ঀ-৿]/.test(text) ? ['bn-BD', 'bn'] : ['en-US', 'en'];
    for (const lang of wanted) {
        const found = voices.find((v) => v.lang.replace('_', '-').startsWith(lang));
        if (found) return found;
    }
    return null;
}
