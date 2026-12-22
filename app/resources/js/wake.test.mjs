import test from 'node:test';
import assert from 'node:assert/strict';
import { findWake, WakeCapture } from './wake.js';

test('only standalone wake words activate', () => {
    assert.ok(findWake('Hey JARVIS, check sales'));
    assert.ok(findWake('Jar vis, check sales'));
    assert.ok(findWake('Jervis, check sales'));
    assert.ok(findWake('\u099c\u09be\u09b0\u09ad\u09bf\u09b8, hello'));
    assert.equal(findWake('jarvison is here'), null);
    assert.equal(findWake('please check sales'), null);
});

test('manual activation accepts the next command without a wake word', () => {
    const capture = new WakeCapture();
    capture.activate();
    capture.beginSession();
    capture.update('check sales');
    assert.equal(capture.command, 'check sales');
    capture.reset();
    assert.equal(capture.active, false);
});

test('interim results are revised without duplication', () => {
    const capture = new WakeCapture();
    capture.beginSession();
    assert.equal(capture.update('background speech').activated, false);
    assert.equal(capture.update('Hey Jarvis').activated, true);
    capture.update('Hey Jarvis, check sale');
    capture.update('Hey Jarvis, check sales');
    assert.equal(capture.command, 'check sales');
    assert.equal(capture.update('Hey Jarvis, check sales').changed, false);
});

test('a command survives recognition restarts and reset ignores speech', () => {
    const capture = new WakeCapture();
    capture.beginSession();
    capture.update('Jarvis check');
    capture.beginSession();
    capture.update('today sales');
    capture.update('today sales report');
    assert.equal(capture.command, 'check today sales report');
    capture.reset();
    capture.beginSession();
    capture.update('more background');
    assert.equal(capture.active, false);
});
