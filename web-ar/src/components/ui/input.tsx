import type { ComponentProps } from 'react'

export function Input({ className = '', ...props }: ComponentProps<'input'>) {
  return <input data-slot="input"
    className={`min-h-10 min-w-0 rounded-xs border border-input bg-secondary px-3 py-1.5 text-sm text-foreground file:me-2 file:cursor-pointer file:border-0 file:bg-transparent file:font-medium file:text-accent disabled:opacity-45 ${className}`}
    {...props} />
}
