import test from 'node:test';
import assert from 'node:assert/strict';
import { findWake, WakeCapture } from './wake.js';

test('only standalone wake words activate', () => {
    assert.ok(findWake('Hey PAYEL, check sales'));
    assert.ok(findWake('Pa yel, check sales'));
    assert.ok(findWake('Payal, check sales'));
    assert.ok(findWake('\u09aa\u09be\u09df\u09c7\u09b2, hello'));
    assert.equal(findWake('payelson is here'), null);
    assert.equal(findWake('please check sales'), null);
    assert.equal(findWake('Jarvis, check sales'), null);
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
    assert.equal(capture.update('Hey Payel').activated, true);
    capture.update('Hey Payel, check sale');
    capture.update('Hey Payel, check sales');
    assert.equal(capture.command, 'check sales');
    assert.equal(capture.update('Hey Payel, check sales').changed, false);
});

test('a command survives recognition restarts and reset ignores speech', () => {
    const capture = new WakeCapture();
    capture.beginSession();
    capture.update('Payel check');
    capture.beginSession();
    capture.update('today sales');
    capture.update('today sales report');
    assert.equal(capture.command, 'check today sales report');
    capture.reset();
    capture.beginSession();
    capture.update('more background');
    assert.equal(capture.active, false);
});
