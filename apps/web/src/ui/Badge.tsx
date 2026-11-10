import type { HTMLAttributes } from 'react';
import { cn } from './cn';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

// Dark fills with light text read well in both themes.
const TONE: Record<Tone, string> = {
  neutral: 'bg-slate-700 text-slate-100',
  success: 'bg-emerald-800 text-emerald-50',
  warning: 'bg-amber-800 text-amber-50',
  danger: 'bg-red-800 text-red-50',
  info: 'bg-sky-800 text-sky-50',
};

export function Badge({ tone = 'neutral', className, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return <span className={cn('inline-flex items-center rounded px-2 py-0.5 text-xs font-medium', TONE[tone], className)} {...rest} />;
}
