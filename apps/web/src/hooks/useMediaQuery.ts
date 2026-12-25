import { useEffect, useState } from 'react'

/**
 * Subscribe to a CSS media query. Defaults to true when matchMedia is not
 * available (for example in jsdom tests) so desktop layouts remain the default.
 */
export function useMediaQuery(query: string): boolean {
  const readMatch = () => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true
    }
    return window.matchMedia(query).matches
  }

  const [matches, setMatches] = useState(readMatch)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update)
      return () => media.removeEventListener('change', update)
    }
    media.addListener(update)
    return () => media.removeListener(update)
  }, [query])

  return matches
}
