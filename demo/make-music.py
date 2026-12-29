# /// script
# dependencies = ["numpy"]
# ///
"""Generate a quiet, original ambient pad for the Anveshan demo video."""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np

SR = 48_000
DURATION = 120.0
OUT = Path(__file__).resolve().parent / "audio" / "music.wav"
OUT.parent.mkdir(parents=True, exist_ok=True)

# MIDI notes for Dmaj9 -> Bm9 -> Gmaj9 -> A6/9 (warm, resolved, modern).
CHORDS = [
    [50, 57, 62, 66, 69, 73],  # D3 A3 D4 F#4 A4 C#5
    [47, 54, 59, 62, 66, 69],  # B2 F#3 B3 D4 F#4 A4
    [43, 50, 55, 59, 62, 66],  # G2 D3 G3 B3 D4 F#4
    [45, 52, 57, 61, 64, 66],  # A2 E3 A3 C#4 E4 F#4
]
ARP = [
    [74, 78, 81, 78, 73, 78, 81, 85],
    [71, 74, 78, 74, 69, 74, 78, 81],
    [67, 71, 74, 78, 74, 71, 69, 66],
    [69, 73, 76, 73, 69, 76, 73, 69],
]


def hz(midi: float) -> float:
    return 440.0 * 2.0 ** ((midi - 69) / 12.0)


def envelope(t: np.ndarray, length: float, attack: float, release: float) -> np.ndarray:
    env = np.ones_like(t)
    env = np.minimum(env, t / attack)
    env = np.minimum(env, (length - t) / release)
    return np.clip(env, 0.0, 1.0)


def main() -> None:
    n = int(SR * DURATION)
    t = np.arange(n) / SR
    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)

    chord_len = 4.0
    chord_count = int(np.ceil(DURATION / chord_len))
    for index in range(chord_count):
        start = index * chord_len
        end = min(start + chord_len, DURATION)
        seg_n = int((end - start) * SR)
        seg_t = np.arange(seg_n) / SR
        chord = CHORDS[index % len(CHORDS)]
        env = envelope(seg_t, end - start, attack=1.1, release=1.4)
        pad_l = np.zeros(seg_n)
        pad_r = np.zeros(seg_n)
        for note_index, note in enumerate(chord):
            freq = hz(note)
            # Soft, slightly detuned saw-ish pad built from a few partials.
            for partial, gain in ((1, 1.0), (2, 0.22), (3, 0.08)):
                f = freq * partial
                detune = 1.0 + (note_index - 2.5) * 0.0009
                pad_l += gain * np.sin(2 * np.pi * f * detune * seg_t + note_index * 0.7)
                pad_r += gain * np.sin(2 * np.pi * f * (2 - detune) * seg_t + note_index * 1.1 + 0.5)
        # Slow breathing tremolo.
        tremolo = 0.86 + 0.14 * np.sin(2 * np.pi * 0.11 * seg_t + index)
        pad_l *= env * tremolo * 0.040
        pad_r *= env * tremolo * 0.040
        s0 = int(start * SR)
        s1 = min(s0 + seg_n, n)
        left[s0:s1] += pad_l[: s1 - s0]
        right[s0:s1] += pad_r[: s1 - s0]

        # Soft bell arpeggio, two notes per beat.
        arp = ARP[index % len(ARP)]
        step = chord_len / len(arp)
        for step_index, note in enumerate(arp):
            note_start = start + step_index * step
            if note_start >= DURATION:
                break
            note_len = 2.4
            nn = int(min(note_len, DURATION - note_start) * SR)
            nt = np.arange(nn) / SR
            freq = hz(note)
            tone = (
                np.sin(2 * np.pi * freq * nt)
                + 0.30 * np.sin(2 * np.pi * freq * 2 * nt)
                + 0.10 * np.sin(2 * np.pi * freq * 3 * nt)
            )
            decay = np.exp(-nt * 2.6) * (1 - np.exp(-nt * 90.0))
            bell = tone * decay * 0.022
            pan = 0.35 + 0.30 * ((step_index % 4) / 3.0)
            ns = int(note_start * SR)
            ne = min(ns + nn, n)
            left[ns:ne] += bell[: ne - ns] * (1 - pan)
            right[ns:ne] += bell[: ne - ns] * pan

    # Gentle low-pass via moving average (keeps the pad warm, removes edge).
    kernel = np.ones(24) / 24
    left = np.convolve(left, kernel, mode="same")
    right = np.convolve(right, kernel, mode="same")

    # Fade in/out.
    fade_in = np.clip(t / 2.2, 0, 1) ** 1.5
    fade_out = np.clip((DURATION - t) / 3.0, 0, 1) ** 1.5
    left *= fade_in * fade_out
    right *= fade_in * fade_out

    stereo = np.stack([left, right], axis=1)
    peak = float(np.max(np.abs(stereo)))
    stereo = stereo / peak * 0.55  # leave headroom; mixed quietly under the voice
    pcm = (np.clip(stereo, -1, 1) * 32767).astype(np.int16)

    with wave.open(str(OUT), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(SR)
        handle.writeframes(pcm.tobytes())
    print(f"Wrote {OUT} ({DURATION:.0f}s)")


if __name__ == "__main__":
    main()
