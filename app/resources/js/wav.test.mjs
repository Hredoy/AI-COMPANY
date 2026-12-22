// node app/resources/js/wav.test.mjs
import assert from 'node:assert';
import { wav } from './wav.js';

const view = new DataView(wav(Float32Array.of(0, 1, -1, 2), 16000));
assert.equal(view.byteLength, 52);
assert.equal(String.fromCharCode(...new Uint8Array(view.buffer, 0, 4)), 'RIFF');
assert.equal(view.getUint32(24, true), 16000);
assert.deepEqual([44, 46, 48, 50].map((at) => view.getInt16(at, true)), [0, 32767, -32767, 32767]);
console.log('wav ok');
