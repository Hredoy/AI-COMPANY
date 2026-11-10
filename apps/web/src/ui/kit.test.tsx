import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card } from './Card';
import { cn } from './cn';
import { EmptyState, Skeleton } from './Skeleton';
import { Kbd } from './Kbd';
import { Toaster, useToast } from './toast';

describe('cn', () => {
  it('joins the truthy class names and drops the rest', () => {
    expect(cn('a', false, undefined, null, 'b', '', 'c')).toBe('a b c');
  });
});

describe('Button', () => {
  it('is a plain button (never a submit) unless told otherwise and fires onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const b = screen.getByRole('button', { name: 'Save' });
    expect(b).toHaveAttribute('type', 'button');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it('can submit a form when asked', () => {
    render(<Button type="submit">Go</Button>);
    expect(screen.getByRole('button', { name: 'Go' })).toHaveAttribute('type', 'submit');
  });
  it('loading disables it, announces busy, and ignores clicks', () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Save</Button>);
    const b = screen.getByRole('button', { name: /Save/ });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it('has distinct looks per variant', () => {
    const look = (v: 'primary' | 'secondary' | 'ghost' | 'danger') => { const { unmount } = render(<Button variant={v}>x</Button>); const c = screen.getByRole('button').className; unmount(); return c; };
    expect(new Set([look('primary'), look('secondary'), look('ghost'), look('danger')]).size).toBe(4);
  });
});

describe('Badge, Card, Skeleton, EmptyState, Kbd', () => {
  it('Badge renders its text with a tone', () => {
    render(<Badge tone="success">Connected</Badge>);
    expect(screen.getByText('Connected').className).toMatch(/emerald/);
  });
  it('Card shows an optional title as a heading and its children', () => {
    render(<Card title="Pipeline"><p>body</p></Card>);
    expect(screen.getByRole('heading', { name: 'Pipeline' })).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });
  it('Skeleton is decorative: hidden from assistive technology', () => {
    const { container } = render(<Skeleton className="h-4 w-20" />);
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });
  it('EmptyState explains and offers one next step', () => {
    const onAct = vi.fn();
    render(<EmptyState title="No tasks yet" description="Create the first one." action={<Button onClick={onAct}>Create task</Button>} />);
    expect(screen.getByText('No tasks yet')).toBeInTheDocument();
    expect(screen.getByText('Create the first one.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(onAct).toHaveBeenCalled();
  });
  it('Kbd shows a key', () => {
    render(<Kbd>Ctrl</Kbd>);
    expect(screen.getByText('Ctrl').tagName).toBe('KBD');
  });
});

describe('toasts', () => {
  beforeEach(() => { vi.useFakeTimers(); useToast.setState({ items: [] }); });
  afterEach(() => vi.useRealTimers());

  it('shows a pushed message in a polite live region and removes it after a few seconds', () => {
    render(<Toaster />);
    act(() => { useToast.getState().push({ tone: 'success', title: 'Task created' }); });
    expect(screen.getByText('Task created')).toBeInTheDocument();
    expect(screen.getByTestId('toasts')).toHaveAttribute('aria-live', 'polite');
    act(() => { vi.advanceTimersByTime(5100); });
    expect(screen.queryByText('Task created')).toBeNull();
  });

  it('errors stay longer and are announced assertively', () => {
    render(<Toaster />);
    act(() => { useToast.getState().push({ tone: 'error', title: 'Could not save', body: 'The API said no.' }); });
    expect(screen.getByTestId('toasts-errors')).toHaveAttribute('aria-live', 'assertive');
    expect(screen.getByTestId('toasts-errors')).toHaveTextContent('The API said no.');
    expect(screen.getByTestId('toasts')).not.toHaveTextContent('The API said no.'); // announced once, in one region
    act(() => { vi.advanceTimersByTime(5100); });
    expect(screen.getByText('Could not save')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.queryByText('Could not save')).toBeNull();
  });

  it('can be dismissed by hand, and only the newest four are kept', () => {
    render(<Toaster />);
    act(() => { for (let i = 1; i <= 6; i++) useToast.getState().push({ tone: 'info', title: `Note ${i}` }); });
    expect(screen.queryByText('Note 1')).toBeNull();
    expect(screen.queryByText('Note 2')).toBeNull();
    expect(screen.getByText('Note 6')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!);
    expect(screen.queryByText('Note 3')).toBeNull();
  });
});

describe('toast pausing (people need time to read)', () => {
  beforeEach(() => { vi.useFakeTimers(); useToast.setState({ items: [] }); });
  afterEach(() => vi.useRealTimers());

  it('does not dismiss while the pointer is over it, then gives it a fresh lifetime', () => {
    render(<Toaster />);
    act(() => { useToast.getState().push({ tone: 'info', title: 'Reading this' }); });
    const toast = screen.getByText('Reading this').closest('[data-toast]') as HTMLElement;
    fireEvent.mouseEnter(toast);
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.getByText('Reading this')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.getByText('Reading this')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1200); });
    expect(screen.queryByText('Reading this')).toBeNull();
  });

  it('also pauses while something inside it has keyboard focus', () => {
    render(<Toaster />);
    act(() => { useToast.getState().push({ tone: 'info', title: 'Focus me' }); });
    const toast = screen.getByText('Focus me').closest('[data-toast]') as HTMLElement;
    fireEvent.focus(screen.getByRole('button', { name: 'Dismiss' }));
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.getByText('Focus me')).toBeInTheDocument();
    fireEvent.blur(screen.getByRole('button', { name: 'Dismiss' }));
    expect(toast).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(5200); });
    expect(screen.queryByText('Focus me')).toBeNull();
  });
});