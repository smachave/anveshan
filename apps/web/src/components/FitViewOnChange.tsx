import { useEffect } from 'react'
import { useNodesInitialized, useReactFlow } from '@xyflow/react'

export type FitPadding =
  | number
  | {
      top?: number
      right?: number
      bottom?: number
      left?: number
    }

interface FitViewOnChangeProps {
  fitKey: string
  padding: FitPadding
  maxZoom: number
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Fits the viewport once React Flow has measured the current nodes. The fitKey
 * changes when the focused node or its children change, but not on polling
 * updates that leave the layout untouched.
 */
export default function FitViewOnChange({
  fitKey,
  padding,
  maxZoom,
}: FitViewOnChangeProps) {
  const { fitView } = useReactFlow()
  const nodesInitialized = useNodesInitialized()

  useEffect(() => {
    if (!nodesInitialized) {
      return
    }
    const timer = window.setTimeout(() => {
      try {
        void fitView({
          padding,
          maxZoom,
          duration: prefersReducedMotion() ? 0 : 450,
          ease: (t) => 1 - Math.pow(1 - t, 3),
          interpolate: 'smooth',
        })
      } catch {
        // fitView is best-effort in environments without layout dimensions.
      }
    }, 30)
    return () => window.clearTimeout(timer)
  }, [nodesInitialized, fitKey, fitView, padding, maxZoom])

  return null
}
