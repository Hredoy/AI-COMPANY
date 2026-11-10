import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UsageView, dollars } from './Usage';

afterEach(() => vi.unstubAllGlobals());

const report = (over = {}) => ({
  from: '2026-05-01', to: '2026-05-04', total_cents: 900, by_source: { sessions: 800, chat: 30, meetings: 70 },
  by_employee: [{ employee_id: 'BE-001', name: 'Ada', cents: 730, by_source: { sessions: 700, chat: 30, meetings: 0 } }, { employee_id: 'BE-002', name: 'Bo', cents: 170, by_source: { sessions: 100, chat: 0, meetings: 70 } }],
  by_project: [{ project: 'ERP', cents: 670 }, { project: null, cents: 30 }],
  by_day: [{ date: '2026-05-02', cents: 500 }, { date: '2026-05-03', cents: 330 }, { date: '2026-05-04', cents: 70 }], ...over,
});
function stub(r: (path: string) => { status?: number; body: unknown }) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { const path = String(url).replace('/api/v1', ''); urls.push(path); const x = r(path); return new Response(JSON.stringify(x.body), { status: x.status ?? 200 }); }));
  return urls;
}

describe('dollars', () => {
  it('formats cents', () => {
    expect(dollars(0)).toBe('$0.00');
    expect(dollars(5)).toBe('$0.05');
    expect(dollars(123456)).toBe('$1,234.56');
  });
});

describe('UsageView', () => {
  it('shows the total, the split by source, and tables by person and project', async () => {
    stub(() => ({ body: report() }));
    render(<UsageView />);
    expect(await screen.findByText('$9.00')).toBeInTheDocument();
    const people = screen.getByRole('table', { name: /by employee/i });
    const rows = within(people).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Ada');
    expect(rows[1]).toHaveTextContent('$7.30');
    const projects = screen.getByRole('table', { name: /by project/i });
    expect(within(projects).getByText('ERP')).toBeInTheDocument();
    expect(within(projects).getByText(/no project/i)).toBeInTheDocument();
    expect(screen.getByText(/task sessions/i, { selector: 'dt' })).toBeInTheDocument();
  });

  it('asks for the chosen range', async () => {
    const urls = stub(() => ({ body: report() }));
    render(<UsageView />);
    await screen.findByText('$9.00');
    fireEvent.change(screen.getByLabelText(/from/i), { target: { value: '2026-04-01' } });
    fireEvent.change(screen.getByLabelText(/^to/i), { target: { value: '2026-04-30' } });
    fireEvent.click(screen.getByRole('button', { name: /show/i }));
    await waitFor(() => expect(urls.at(-1)).toBe('/usage?from=2026-04-01&to=2026-04-30'));
  });

  it('says plainly when nothing was spent, and shows errors', async () => {
    stub(() => ({ body: report({ total_cents: 0, by_employee: [], by_project: [], by_day: [], by_source: { sessions: 0, chat: 0, meetings: 0 } }) }));
    const { unmount } = render(<UsageView />);
    expect(await screen.findByText(/nothing was spent/i)).toBeInTheDocument();
    unmount();
    stub(() => ({ status: 422, body: { error: { code: 'validation_failed', message: 'The range must run forward.' } } }));
    render(<UsageView />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load usage/i);
  });

  it('is honest about what the numbers are', async () => {
    stub(() => ({ body: report() }));
    render(<UsageView />);
    await screen.findByText('$9.00');
    expect(screen.getByText(/not a bill/i)).toBeInTheDocument();
    expect(screen.getByText(/not recorded yet/i)).toBeInTheDocument();
  });
});
