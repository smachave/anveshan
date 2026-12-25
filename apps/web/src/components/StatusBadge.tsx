import type { WorkspaceStatus } from '../types'

const STATUS_STYLES: Record<string, string> = {
  queued: 'bg-stone-100 text-stone-700 ring-stone-200',
  provisioning: 'bg-amber-50 text-amber-800 ring-amber-200',
  provisioned: 'bg-leaf text-moss ring-green-200',
  ingesting: 'bg-amber-50 text-amber-800 ring-amber-200',
  building_map: 'bg-amber-50 text-amber-800 ring-amber-200',
  ready: 'bg-leaf text-moss ring-green-200',
  error: 'bg-red-50 text-red-700 ring-red-200',
}

interface StatusBadgeProps {
  status: WorkspaceStatus | string
  testId?: string
}

export default function StatusBadge({ status, testId }: StatusBadgeProps) {
  const style = STATUS_STYLES[status] ?? 'bg-stone-100 text-stone-700 ring-stone-200'
  return (
    <span
      data-testid={testId}
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${style}`}
    >
      {status}
    </span>
  )
}
