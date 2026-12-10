/** Gesture helpers: velocity tracking, momentum projection, rubber-banding. */

/** Keeps a short position history so release velocity can be measured. */
export class VelocityTracker {
  private samples: Array<{ t: number; v: number }> = [];

  add(value: number, t = performance.now()) {
    this.samples.push({ t, v: value });
    const cutoff = t - 100; // last ~100 ms are what the finger "meant"
    while (this.samples.length > 2 && this.samples[0].t < cutoff) this.samples.shift();
  }

  /** Units per second. 0 if the pointer paused before release. */
  velocity(now = performance.now()): number {
    const s = this.samples;
    if (s.length < 2) return 0;
    const last = s[s.length - 1];
    if (now - last.t > 80) return 0;
    const first = s[0];
    const dt = (last.t - first.t) / 1000;
    return dt > 0 ? (last.v - first.v) / dt : 0;
  }

  reset() { this.samples = []; }
}

/**
 * Where momentum would carry a value (Apple's projection, the same
 * exponential decay as scroll deceleration). Pick the snap point nearest
 * current + project(velocity), not nearest the release point.
 */
export function project(velocity: number, decelerationRate = 0.998): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/** Progressive resistance past a boundary: the further you pull, the less it follows. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  const sign = Math.sign(overshoot);
  const o = Math.abs(overshoot);
  return sign * ((o * dimension * constant) / (dimension + constant * o));
}

/** Light haptic tick on devices that support it; reserved for real commits. */
export function haptic(pattern: number | number[] = 8) {
  try {
    if (matchMedia("(pointer: coarse)").matches) navigator.vibrate?.(pattern);
  } catch { /* unsupported */ }
}
