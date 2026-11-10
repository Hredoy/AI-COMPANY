import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryGraph } from './MemoryGraph';

afterEach(() => vi.unstubAllGlobals());

const node = (id: string, title: string, links = 0, status = 'approved') => ({ id, title, kind: 'lesson', scope: 'org', status, links });
function stub(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
}

describe('MemoryGraph', () => {
  it('draws one circle per note, lists connections as text, and opens a note on click', async () => {
    stub({ nodes: [node('a', 'Cache rules', 1), node('b', 'Deploy checklist', 1), node('c', 'Lonely')], edges: [{ from: 'a', to: 'b' }], unresolved: { a: ['Nothing here'] } });
    const onOpen = vi.fn();
    render(<MemoryGraph onOpen={onOpen} />);

    const svg = await screen.findByRole('img', { name: /note link graph/i });
    expect(svg.querySelectorAll('[data-node]')).toHaveLength(3);

    const list = screen.getByRole('list', { name: /connections/i });
    const row = within(list).getByText('Cache rules').closest('li')!;
    expect(within(row).getByText(/Deploy checklist/)).toBeInTheDocument();
    expect(within(row).getByText(/Nothing here/)).toBeInTheDocument();
    expect(within(row).getByText(/not found/i)).toBeInTheDocument();
    expect(within(list).getByText('Lonely').closest('li')!).toHaveTextContent(/no links/i);

    fireEvent.click(within(list).getByRole('button', { name: 'Cache rules' }));
    expect(onOpen).toHaveBeenCalledWith('a');
    fireEvent.keyDown(svg.querySelector('[data-node="b"]')!, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('says so when there are no notes, and when loading fails', async () => {
    stub({ nodes: [], edges: [], unresolved: {} });
    const { unmount } = render(<MemoryGraph onOpen={() => {}} />);
    expect(await screen.findByText(/no notes to draw/i)).toBeInTheDocument();
    unmount();
    stub({ error: { code: 'server', message: 'boom' } }, 500);
    render(<MemoryGraph onOpen={() => {}} />);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/could not load/i));
  });

  it('shows note text only as text (a script-like title is not markup)', async () => {
    stub({ nodes: [node('a', '<img src=x onerror=alert(1)>')], edges: [], unresolved: {} });
    render(<MemoryGraph onOpen={() => {}} />);
    await screen.findByRole('img', { name: /note link graph/i });
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });
});
