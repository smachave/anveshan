import { useEffect, useRef, useState } from 'react'
import { speakText } from '../api/client'
import { SpeakerIcon } from './icons'

let activeStop: (() => void) | null = null

interface SpeakerButtonProps {
  text: string
  languageCode: string
  speaker?: string | null
  workspaceId?: string
  className?: string
}

type SpeakerStatus = 'idle' | 'loading' | 'playing' | 'error'

export default function SpeakerButton({
  text,
  languageCode,
  speaker,
  workspaceId,
  className = '',
}: SpeakerButtonProps) {
  const [status, setStatus] = useState<SpeakerStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const stopRef = useRef<(() => void) | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      const stop = stopRef.current
      stopRef.current = null
      if (stop) {
        if (activeStop === stop) {
          activeStop = null
        }
        stop()
      }
    }
  }, [])

  function cleanupCurrent() {
    const stop = stopRef.current
    stopRef.current = null
    if (stop) {
      if (activeStop === stop) {
        activeStop = null
      }
      stop()
    }
  }

  async function handleClick() {
    if (status === 'loading') {
      return
    }
    if (status === 'playing') {
      cleanupCurrent()
      setStatus('idle')
      return
    }
    cleanupCurrent()
    if (activeStop) {
      activeStop()
      activeStop = null
    }
    setError(null)
    setStatus('loading')
    try {
      const blob = await speakText({
        text,
        language_code: languageCode,
        speaker: speaker ?? undefined,
        workspace_id: workspaceId,
      })
      if (!mountedRef.current) {
        return
      }
      if (typeof URL.createObjectURL !== 'function' || typeof Audio === 'undefined') {
        throw new Error('Audio playback is not supported in this browser.')
      }
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      let stopped = false
      const stop = () => {
        if (stopped) {
          return
        }
        stopped = true
        audio.onended = null
        audio.onerror = null
        try {
          audio.pause()
        } catch {
          // Ignore pause failures in environments without real audio.
        }
        try {
          URL.revokeObjectURL(url)
        } catch {
          // Ignore revoke failures.
        }
        if (mountedRef.current) {
          setStatus('idle')
        }
      }
      stopRef.current = stop
      activeStop = stop
      audio.onended = () => {
        if (stopRef.current === stop) {
          stopRef.current = null
          if (activeStop === stop) {
            activeStop = null
          }
          stop()
          if (mountedRef.current) {
            setStatus('idle')
          }
        }
      }
      audio.onerror = () => {
        if (stopRef.current === stop) {
          stopRef.current = null
          if (activeStop === stop) {
            activeStop = null
          }
          stop()
          if (mountedRef.current) {
            setStatus('error')
            setError('Could not play the audio.')
          }
        }
      }
      const playResult = audio.play()
      if (playResult && typeof playResult.then === 'function') {
        await playResult
      }
      if (!mountedRef.current) {
        return
      }
      if (!stopped) {
        setStatus('playing')
      }
    } catch (err) {
      if (!mountedRef.current) {
        return
      }
      cleanupCurrent()
      setStatus('error')
      setError(err instanceof Error ? err.message : 'Could not play audio.')
    }
  }

  const label =
    status === 'loading'
      ? 'Loading audio…'
      : status === 'playing'
        ? 'Stop audio'
        : status === 'error'
          ? 'Try again'
          : 'Listen'

  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={!text.trim() || status === 'loading'}
        className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 transition hover:border-moss/50 hover:bg-leaf/40 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {status === 'loading' ? (
          <span
            className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-stone-300 border-t-moss"
            aria-hidden="true"
          />
        ) : (
          <SpeakerIcon />
        )}
        {label}
      </button>
      {error && (
        <span className="text-xs text-red-600" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}
