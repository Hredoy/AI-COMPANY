// node app/resources/js/speech.test.mjs
import assert from 'node:assert';
import { pickVoice, sentences } from './speech.js';

assert.deepEqual(sentences('আজ দুইটা কাজ। Done. OK?\nbye'), ['আজ দুইটা কাজ।', 'Done.', 'OK?', 'bye']);
assert.deepEqual(sentences(''), []);
const voices = [{ lang: 'en-US' }, { lang: 'bn-IN' }, { lang: 'bn_BD' }];
assert.equal(pickVoice(voices, 'আজ'), voices[2]);
assert.equal(pickVoice(voices.slice(0, 2), 'আজ'), voices[1]);
assert.equal(pickVoice(voices, 'hello'), voices[0]);
assert.equal(pickVoice(voices.slice(0, 1), 'আজ'), null);
console.log('speech ok');
