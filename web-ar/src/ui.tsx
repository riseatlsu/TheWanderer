export function SourceBadge({ children, live, status = false }: {
  children: string
  live: boolean
  status?: boolean
}) {
  return <span className="inline-flex items-center gap-2 text-xs leading-snug text-muted-foreground" role={status ? 'status' : undefined}>
    <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${live ? 'bg-live' : 'bg-accent'}`} />
    {children}
  </span>
}
