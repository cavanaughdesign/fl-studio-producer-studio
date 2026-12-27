"""Optional high-precision Python DSP helper for FL Studio Producer Studio.

Uses numpy/scipy/soundfile when available; invoked via subprocess by the
TypeScript audio-analysis service, which cleanly falls back to its built-in
TypeScript FFT/LUFS analyzer if Python packages are absent.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

BANDS = [
    ("sub", 20.0, 60.0),
    ("bass", 60.0, 250.0),
    ("low_mid", 250.0, 500.0),
    ("mid", 500.0, 2000.0),
    ("upper_mid", 2000.0, 4000.0),
    ("presence", 4000.0, 6000.0),
    ("brilliance", 6000.0, 12000.0),
    ("air", 12000.0, 20000.0),
]


def _db(val: float) -> float:
    return float(20.0 * np.log10(max(val, 1e-12)))


def analyze_file(path: str) -> dict:
    audio, sr = sf.read(path, dtype="float64", always_2d=True)
    n_samples, n_channels = audio.shape
    duration_sec = n_samples / float(sr) if sr > 0 else 0.0
    mono = np.mean(audio, axis=1)

    peak = float(np.max(np.abs(audio))) if n_samples else 0.0
    rms = float(np.sqrt(np.mean(mono ** 2))) if n_samples else 0.0
    clipping_samples = int(np.sum(np.abs(audio) >= 0.999))

    # 4x oversampled peak estimate via linear interpolation
    if n_samples > 1:
        up_x = np.linspace(0, n_samples - 1, min(n_samples * 4, 2_000_000))
        mono_peak_env = np.max(np.abs(audio), axis=1)
        true_peak = float(np.max(np.abs(np.interp(up_x, np.arange(n_samples), mono_peak_env))))
    else:
        true_peak = peak

    # Stereo correlation & width
    if n_channels >= 2 and n_samples > 0:
        left, right = audio[:, 0], audio[:, 1]
        denom = float(np.sqrt(np.sum(left ** 2) * np.sum(right ** 2)))
        correlation = float(np.sum(left * right) / denom) if denom > 1e-12 else 1.0
        mid = 0.5 * (left + right)
        side = 0.5 * (left - right)
        side_rms = float(np.sqrt(np.mean(side ** 2)))
        mid_rms = float(np.sqrt(np.mean(mid ** 2)))
        stereo_width = float(np.clip(side_rms / max(mid_rms + side_rms, 1e-12) * 2.0, 0.0, 1.0))
    else:
        correlation = 1.0
        stereo_width = 0.0

    # FFT spectrum (Hann windowed, averaged across up to 8 frames)
    fft_size = 4096
    if n_samples >= 64:
        window = np.hanning(min(fft_size, n_samples))
        step = max(1, (n_samples - len(window)) // 8)
        acc = None
        frames = 0
        for start in range(0, max(1, n_samples - len(window) + 1), step):
            seg = mono[start : start + len(window)]
            if len(seg) < len(window):
                break
            spec = np.abs(np.fft.rfft(seg * window)) / (len(window) / 2.0)
            acc = spec if acc is None else acc + spec
            frames += 1
            if frames >= 8:
                break
        mag = acc / max(frames, 1)
        freqs = np.fft.rfftfreq(len(window), 1.0 / sr)
    else:
        mag = np.zeros(32)
        freqs = np.linspace(0, sr / 2.0, 32)

    bands = []
    for name, lo, hi in BANDS:
        mask = (freqs >= lo) & (freqs < hi)
        energy = float(np.sqrt(np.mean(mag[mask] ** 2))) if np.any(mask) else 0.0
        bands.append({"name": name, "lowHz": lo, "highHz": hi, "db": round(_db(energy), 2)})

    # Spectral centroid
    total_mag = float(np.sum(mag))
    spectral_centroid = float(np.sum(freqs * mag) / total_mag) if total_mag > 1e-12 else 0.0
    dominant_idx = int(np.argmax(mag[1:])) + 1 if len(mag) > 1 else 0
    dominant_hz = float(freqs[dominant_idx]) if len(freqs) > dominant_idx else 0.0

    # Waveform peaks (128 bins)
    bins = 128
    waveform = []
    if n_samples > 0:
        chunk = max(1, n_samples // bins)
        for i in range(bins):
            seg = mono[i * chunk : (i + 1) * chunk]
            if len(seg) == 0:
                waveform.append(0.0)
            else:
                waveform.append(round(float(np.max(np.abs(seg))), 4))

    # Simplified integrated LUFS estimate (K-weighting approximated by RMS offset)
    lufs = round(_db(rms) - 0.691, 2) if rms > 1e-12 else -70.0
    peak_db = round(_db(peak), 2)
    true_peak_db = round(_db(true_peak), 2)
    rms_db = round(_db(rms), 2)
    crest_db = round(peak_db - rms_db, 2)

    return {
        "engine": "python-dsp",
        "path": str(Path(path).resolve()),
        "sampleRate": int(sr),
        "channels": int(n_channels),
        "durationSec": round(duration_sec, 4),
        "integratedLufs": lufs,
        "peakDb": peak_db,
        "truePeakDb": true_peak_db,
        "rmsDb": rms_db,
        "crestFactorDb": crest_db,
        "dynamicRangeDb": round(max(0.0, crest_db - 1.5), 2),
        "stereoCorrelation": round(correlation, 4),
        "stereoWidth": round(stereo_width, 4),
        "clippingSamples": clipping_samples,
        "spectralCentroidHz": round(spectral_centroid, 1),
        "dominantFreqHz": round(dominant_hz, 1),
        "bands": bands,
        "waveformPeaks": waveform,
    }


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: analyze.py <audio_path>"}))
        sys.exit(1)
    try:
        result = analyze_file(sys.argv[1])
        print(json.dumps(result))
    except Exception as e:
        print(json.dumps({"error": str(e)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
