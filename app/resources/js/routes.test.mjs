import test from 'node:test';
import assert from 'node:assert/strict';
import { pageUrl, readRoute } from './routes.js';

test('default and named routes restore on reload', () => {
    assert.deepEqual(readRoute({ pathname: '/', search: '' }), { page: 'Payel', runId: null });
    for (const page of ['Overview', 'Chat', 'Tasks', 'Approvals', 'Specialists', 'Skills', 'Memory', 'Settings']) {
        assert.equal(readRoute({ pathname: pageUrl(page), search: '' }).page, page);
    }
});

test('run links retain the selected run and reject invalid ids', () => {
    const url = new URL(pageUrl('Runs', 42), 'http://localhost');
    assert.deepEqual(readRoute(url), { page: 'Runs', runId: 42 });
    assert.equal(readRoute({ pathname: '/runs', search: '?run=abc' }).runId, null);
});
