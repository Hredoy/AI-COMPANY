import type { ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-500',
  secondary: 'bg-slate-800 text-slate-100 hover:bg-slate-700',
  ghost: 'bg-transparent text-slate-300 hover:bg-slate-800 hover:text-slate-100',
  danger: 'bg-red-700 text-white hover:bg-red-600',
};
const SIZE = { sm: 'px-2 py-1 text-xs', md: 'px-3 py-1.5 text-sm' } as const;

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: keyof typeof SIZE;
  /** Shows a spinner, disables the button and tells assistive technology it is busy. */
  loading?: boolean;
}

/** A button that is never a submit button by accident. */
export function Button({ variant = 'secondary', size = 'md', loading = false, type = 'button', disabled, className, children, ...rest }: Props) {
  return (
    <button
      type={type} disabled={disabled || loading} aria-busy={loading || undefined}
      className={cn('inline-flex items-center justify-center gap-2 rounded-md font-medium disabled:cursor-not-allowed disabled:opacity-50', VARIANT[variant], SIZE[size], className)}
      {...rest}
    >
      {loading && <span aria-hidden="true" className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}
