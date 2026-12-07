"""Synthesise the promo's sound effects from scratch (numpy only), so no sample is borrowed from anyone.

    python scripts/make-sfx.py        -> public/sfx/*.wav  (44.1 kHz, 16-bit stereo, peak -1 dBFS)

Every file states in its comment where its peak sits, because Root.tsx lines the peak up with the cut.
"""
import math
import os
import wave

import numpy as np

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'sfx')
rng = np.random.default_rng(7)


def t_axis(sec):
    return np.arange(int(SR * sec)) / SR


def svf_band(x, cutoff, q=0.7):
    """Chamberlin state-variable filter with a per-sample cutoff. Returns (low, band, high)."""
    low = band = 0.0
    lo, bo, ho = np.zeros_like(x), np.zeros_like(x), np.zeros_like(x)
    damp = 1.0 / q
    for i in range(len(x)):
        f = 2 * math.sin(math.pi * min(cutoff[i], SR / 6) / SR)
        low += f * band
        high = x[i] - low - damp * band
        band += f * high
        lo[i], bo[i], ho[i] = low, band, high
    return lo, bo, ho


def onepole_lp(x, hz):
    a = math.exp(-2 * math.pi * hz / SR)
    y = np.zeros_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc
        y[i] = acc
    return y


def write(name, left, right=None):
    right = left if right is None else right
    st = np.stack([left, right], axis=1)
    st = st / (np.max(np.abs(st)) + 1e-9) * 10 ** (-1 / 20)
    pcm = (st * 32767).astype(np.int16)
    os.makedirs(OUT, exist_ok=True)
    with wave.open(os.path.join(OUT, f'{name}.wav'), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f'{name}.wav  {len(left) / SR:.2f}s')


def whoosh(name, sec, peak, lo_hz, hi_hz, pan=True):
    """Air moving past: band-passed noise whose centre climbs to the peak and falls after it."""
    t = t_axis(sec)
    n = rng.standard_normal(len(t))
    rise = np.clip(t / peak, 0, 1)
    fall = np.clip((t - peak) / (sec - peak), 0, 1)
    cutoff = np.where(t < peak, lo_hz * (hi_hz / lo_hz) ** (rise ** 2), hi_hz * (lo_hz * 2 / hi_hz) ** fall)
    _, band, _ = svf_band(n, cutoff, q=1.2)
    env = np.where(t < peak, rise ** 3, np.exp(-fall * 5))
    y = band * env
    if not pan:
        return write(name, y)
    p = np.clip(t / sec, 0, 1)  # sweep left to right as it passes
    write(name, y * np.cos(p * math.pi / 2), y * np.sin(p * math.pi / 2))


# whoosh.wav: 0.70 s, peak at 0.42 s. The scene cut sits on the peak.
whoosh('whoosh', 0.70, 0.42, 250, 3200)
# whip.wav: 0.36 s, peak at 0.20 s. Shorter and brighter, for whip pans.
whoosh('whip', 0.36, 0.20, 600, 6000)
# swish.wav: 0.40 s, peak at 0.24 s, soft and centred, for camera moves inside a shot.
whoosh('swish', 0.40, 0.24, 300, 1800, pan=False)

# boom.wav: sub drop. Peak at 0. A sine sliding 95 -> 36 Hz, a click on top and a low thump of noise.
t = t_axis(2.2)
freq = 36 + 59 * np.exp(-t * 9)
phase = 2 * math.pi * np.cumsum(freq) / SR
sub = np.sin(phase) * np.exp(-t * 2.2)
thump = onepole_lp(rng.standard_normal(len(t)), 180) * np.exp(-t * 18) * 6
click = rng.standard_normal(len(t)) * np.exp(-t * 400) * 0.5
write('boom', np.tanh((sub + thump + click) * 1.6))

# riser.wav: 2.2 s, building to its loudest at the very end (end it on the cut).
t = t_axis(2.2)
k = t / 2.2
cut = 300 * (9000 / 300) ** (k ** 1.6)
_, _, hi = svf_band(rng.standard_normal(len(t)), cut, q=0.9)
tone = sum(np.sin(2 * math.pi * np.cumsum(f0 * (1 + 3 * k ** 2)) / SR) for f0 in (220, 330.5, 441))
trem = 0.6 + 0.4 * np.sin(2 * math.pi * np.cumsum(4 + 22 * k ** 2) / SR)
y = (hi * 0.8 + tone * 0.12 * trem) * k ** 2.2
y[-int(SR * 0.012):] *= np.linspace(1, 0, int(SR * 0.012))
write('riser', y)

# click.wav: interface click. Peak at 0.
t = t_axis(0.06)
y = np.sin(2 * math.pi * 3100 * t) * np.exp(-t * 160) + rng.standard_normal(len(t)) * np.exp(-t * 900) * 0.6
write('click', y)

# tick.wav: the slot roller landing on a word. Peak at 0, woody.
t = t_axis(0.08)
_, b, _ = svf_band(rng.standard_normal(len(t)), np.full(len(t), 2200.0), q=4)
y = b * np.exp(-t * 120) + np.sin(2 * math.pi * 1250 * t) * np.exp(-t * 90) * 0.5
write('tick', y)

# pop.wav: a card or chip popping in. Peak near 0, pitch rising like a bubble.
t = t_axis(0.16)
f = 420 + 700 * (1 - np.exp(-t * 40))
y = np.sin(2 * math.pi * np.cumsum(f) / SR) * np.exp(-t * 32) * np.clip(t * 900, 0, 1)
write('pop', y)

# alert.wav: a quiet two-tone pager blip, for a failing command lighting up red.
t = t_axis(0.22)
f = np.where(t < 0.09, 880, 660)
y = np.sin(2 * math.pi * np.cumsum(f) / SR) * (np.exp(-(t % 0.11) * 30)) * np.clip(t * 600, 0, 1)
write('alert', y)

# key1..3.wav: one key press each, slightly different, for typed terminal lines. Peak at 0.
for i, centre in enumerate((3400.0, 2700.0, 4200.0), start=1):
    t = t_axis(0.045)
    _, b, _ = svf_band(rng.standard_normal(len(t)), np.full(len(t), centre), q=2.5)
    thock = np.sin(2 * math.pi * (180 + 40 * i) * t) * np.exp(-t * 140) * 0.7
    write(f'key{i}', (b * 1.4 + thock) * np.exp(-t * 110))
