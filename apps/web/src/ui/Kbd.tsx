import type { HTMLAttributes } from 'react';
import { cn } from './cn';

/** A keyboard key, for shortcut hints. */
export function Kbd({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <kbd className={cn('rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300', className)} {...rest} />;
}
