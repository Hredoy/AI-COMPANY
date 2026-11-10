import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

/** A raised surface with an optional heading. */
export function Card({ title, actions, className, children, ...rest }: Omit<HTMLAttributes<HTMLElement>, 'title'> & { title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={cn('rounded-lg border border-slate-800 bg-slate-900 p-4 shadow-sm', className)} {...rest}>
      {(title || actions) && (
        <header className="mb-3 flex items-center gap-2">
          {title && <h3 className="text-base font-semibold">{title}</h3>}
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}
