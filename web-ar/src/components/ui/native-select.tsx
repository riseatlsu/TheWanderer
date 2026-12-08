import type { ComponentProps } from 'react'
import { ChevronDownIcon } from 'lucide-react'

export function NativeSelect(props: ComponentProps<'select'>) {
  return <div data-slot="native-select-wrapper" className="relative w-fit">
    <select data-slot="native-select"
      className="min-h-10 w-full appearance-none rounded-xs border border-input bg-secondary py-1.5 pr-8 pl-3 text-sm text-foreground hover:border-accent disabled:opacity-45"
      {...props} />
    <ChevronDownIcon data-slot="native-select-icon" className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
  </div>
}
