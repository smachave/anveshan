import { useCallback, useEffect, useRef, useState } from 'react'
import { transcribeAudio } from '../api/client'

interface UseVoiceRecorderOptions {
  languageCode: string
  onTranscript: (transcript: string) => void
}

const MAX_RECORDING_SECONDS = 60

export function useVoiceRecorder({
  languageCode,
  onTranscript,
}: UseVoiceRecorderOptions) {
  const [recording, setRecording] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [transcribing, setTranscribing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const startedAtRef = useRef(0)
  const onTranscriptRef = useRef(onTranscript)
  const languageCodeRef = useRef(languageCode)
  onTranscriptRef.current = onTranscript
  languageCodeRef.current = languageCode

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [])

  useEffect(() => {
    return () => {
      clearTimer()
      const recorder = recorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          // Ignore stop failures during unmount.
        }
      }
      stopTracks()
    }
  }, [clearTimer, stopTracks])

  const startRecording = useCallback(async () => {
    setError(null)
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('Voice recording is not supported in this browser.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const recorder = new MediaRecorder(stream)
      recorderRef.current = recorder
      chunksRef.current = []
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data)
        }
      }
      recorder.onstop = () => {
        const chunks = chunksRef.current
        chunksRef.current = []
        const mimeType = recorder.mimeType || 'audio/webm'
        const blob = new Blob(chunks, { type: mimeType })
        stopTracks()
        recorderRef.current = null
        if (blob.size === 0) {
          setTranscribing(false)
          setError('No audio was recorded. Please try again.')
          return
        }
        setTranscribing(true)
        const extension = mimeType.includes('wav')
          ? 'wav'
          : mimeType.includes('mp4')
            ? 'mp4'
            : mimeType.includes('ogg')
              ? 'ogg'
              : 'webm'
        transcribeAudio(blob, `recording.${extension}`, languageCodeRef.current)
          .then((result) => {
            const transcript = (result.transcript || '').trim()
            if (!transcript) {
              setError('No speech was detected. Please try again.')
              return
            }
            onTranscriptRef.current(transcript)
          })
          .catch((err) => {
            setError(
              err instanceof Error
                ? err.message
                : 'Could not transcribe the recording.',
            )
          })
          .finally(() => setTranscribing(false))
      }
      recorder.start()
      startedAtRef.current = Date.now()
      setElapsedSeconds(0)
      setRecording(true)
      clearTimer()
      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000)
        setElapsedSeconds(elapsed)
        if (elapsed >= MAX_RECORDING_SECONDS) {
          clearTimer()
          setRecording(false)
          const activeRecorder = recorderRef.current
          if (activeRecorder && activeRecorder.state !== 'inactive') {
            try {
              activeRecorder.stop()
            } catch {
              stopTracks()
              recorderRef.current = null
            }
          }
        }
      }, 250)
    } catch (err) {
      stopTracks()
      const name =
        err instanceof DOMException
          ? err.name
          : (err as { name?: string } | null)?.name
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError(
          'Microphone permission was denied. Allow microphone access and try again.',
        )
      } else if (name === 'NotFoundError') {
        setError('No microphone was found on this device.')
      } else {
        setError(err instanceof Error ? err.message : 'Could not start recording.')
      }
    }
  }, [clearTimer, stopTracks])

  const stopRecording = useCallback(() => {
    clearTimer()
    setRecording(false)
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        stopTracks()
        recorderRef.current = null
      }
    } else {
      stopTracks()
    }
  }, [clearTimer, stopTracks])

  const toggleRecording = useCallback(() => {
    if (recording) {
      stopRecording()
    } else {
      void startRecording()
    }
  }, [recording, startRecording, stopRecording])

  const clearError = useCallback(() => setError(null), [])

  return {
    recording,
    elapsedSeconds,
    transcribing,
    error,
    toggleRecording,
    clearError,
  }
}
