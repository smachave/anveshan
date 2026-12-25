import type { NodeRecord, SourceRecord } from '../types'

interface OutlineListProps {
  nodes: NodeRecord[]
  sources: SourceRecord[]
  selectedNodeId: string | null
  onSelectNode: (nodeId: string) => void
}

function sortNodes(nodes: NodeRecord[]): NodeRecord[] {
  return [...nodes].sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      a.created_at.localeCompare(b.created_at) ||
      a.title.localeCompare(b.title),
  )
}

function buildOutlineOrder(nodes: NodeRecord[]): NodeRecord[] {
  const byParent = new Map<string | null, NodeRecord[]>()
  for (const node of nodes) {
    const key = node.parent_id ?? null
    const siblings = byParent.get(key) ?? []
    siblings.push(node)
    byParent.set(key, siblings)
  }
  const ordered: NodeRecord[] = []
  const visited = new Set<string>()
  const visit = (parentId: string | null) => {
    for (const node of sortNodes(byParent.get(parentId) ?? [])) {
      if (visited.has(node.id)) {
        continue
      }
      visited.add(node.id)
      ordered.push(node)
      visit(node.id)
    }
  }
  visit(null)
  // Include any orphaned nodes so nothing disappears from the fallback view.
  for (const node of sortNodes(nodes)) {
    if (!visited.has(node.id)) {
      ordered.push(node)
    }
  }
  return ordered
}

export default function OutlineList({
  nodes,
  sources,
  selectedNodeId,
  onSelectNode,
}: OutlineListProps) {
  const ordered = buildOutlineOrder(nodes)
  const sourceCounts = new Map<string, number>()
  for (const source of sources) {
    if (source.node_id) {
      sourceCounts.set(source.node_id, (sourceCounts.get(source.node_id) ?? 0) + 1)
    }
  }

  if (ordered.length === 0) {
    return (
      <p className="text-sm text-stone-500">
        No branches yet. Explore the root to grow the map.
      </p>
    )
  }

  return (
    <ul className="space-y-1.5" data-testid="outline-list" aria-label="Map outline">
      {ordered.map((node) => {
        const selected = node.id === selectedNodeId
        const sourceCount = sourceCounts.get(node.id) ?? 0
        return (
          <li key={node.id} style={{ marginLeft: `${Math.min(node.depth, 5) * 14}px` }}>
            <button
              type="button"
              onClick={() => onSelectNode(node.id)}
              aria-pressed={selected}
              className={`w-full rounded-xl border px-3 py-2 text-left transition ${
                selected
                  ? 'border-moss bg-leaf/60 ring-1 ring-leaf'
                  : 'border-stone-200 bg-white hover:border-moss/40 hover:bg-stone-50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-words text-sm font-semibold text-ink">
                  {node.title}
                </span>
                <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-600">
                  {node.depth === 0 ? 'Root' : node.explored_at ? 'Explored' : 'Branch'}
                </span>
              </div>
              {node.hook && (
                <p className="mt-1 line-clamp-2 break-words text-xs text-stone-600">
                  {node.hook}
                </p>
              )}
              <p className="mt-1 text-[11px] text-stone-500">
                {sourceCount} {sourceCount === 1 ? 'source' : 'sources'}
              </p>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
