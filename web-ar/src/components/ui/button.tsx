import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2.5 whitespace-nowrap rounded-xs text-sm font-medium transition-colors motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        default: 'border border-primary bg-primary text-primary-foreground hover:border-accent hover:bg-accent',
        outline: 'border border-input bg-background hover:border-accent hover:text-accent',
        ghost: 'hover:bg-secondary hover:text-accent',
        tab: 'rounded-none border-b-2 border-transparent text-muted-foreground hover:text-foreground aria-pressed:border-accent aria-pressed:text-foreground',
      },
      size: {
        default: 'min-h-11 px-4 py-2',
        compact: 'min-h-10 px-2.5 py-1.5',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export function Button({ className, variant, size, ...props }: ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return <button data-slot="button" className={buttonVariants({ variant, size, className })} {...props} />
}
