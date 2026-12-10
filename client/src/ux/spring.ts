/**
 * Interruptible spring animation for DOM elements.
 *
 * Springs use Apple's designer-facing parameters (WWDC 2018, "Designing
 * Fluid Interfaces"):
 *   damping  — 1 = critically damped (no overshoot), < 1 = bouncy
 *   response — how fast the value reaches its target, in seconds
 * converted with stiffness = (2π / response)², damping coefficient =
 * 4π·damping / response (mass 1).
 *
 * Every element keeps its live (presentation) value and velocity per channel,
 * so a new animation always starts from what is on screen, at the speed it is
 * already moving. Grabbing or re-targeting mid-flight never jumps.
 *
 * Channels are independent (x and y are separate springs) and are written to
 * the individual CSS `translate`, `scale` and `opacity` properties ("dim"
 * goes to the --dim custom property, used for backdrops). That
 * leaves the element's own `transform` from the stylesheet untouched.
 */

export type Channel = "x" | "y" | "scale" | "opacity" | "dim";
export type Values = Partial<Record<Channel, number>>;

export interface SpringOptions {
  damping?: number;
  response?: number;
  /** Starting velocity per channel, in units per second (px/s for x/y). */
  velocity?: Values;
  /** Remove the inline styles once the element rests at its identity values. */
  clearAtRest?: boolean;
}

interface ChannelState {
  value: number;
  velocity: number;
  target: number;
  k: number;
  c: number;
  active: boolean;
}

interface ElementState {
  channels: Partial<Record<Channel, ChannelState>>;
  raf: number | null;
  last: number;
  clearAtRest: boolean;
  waiters: Array<() => void>;
}

const IDENTITY: Record<Channel, number> = { x: 0, y: 0, scale: 1, opacity: 1, dim: 1 };
const PRECISION: Record<Channel, number> = { x: 0.1, y: 0.1, scale: 0.0005, opacity: 0.002, dim: 0.002 };
const STEP = 1 / 240; // fixed physics step (s)

const states = new WeakMap<HTMLElement, ElementState>();

export const prefersReducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Default UI spring: critically damped, no overshoot. */
export const SPRING_DEFAULT = { damping: 1, response: 0.35 } as const;
/** Quick, small surfaces (menus, toasts). */
export const SPRING_SNAPPY = { damping: 1, response: 0.25 } as const;
/** After a flick or throw: a little bounce, because momentum preceded it. */
export const SPRING_MOMENTUM = { damping: 0.8, response: 0.3 } as const;

function stateOf(el: HTMLElement): ElementState {
  let s = states.get(el);
  if (!s) {
    s = { channels: {}, raf: null, last: 0, clearAtRest: true, waiters: [] };
    states.set(el, s);
  }
  return s;
}

function channel(s: ElementState, ch: Channel): ChannelState {
  return (s.channels[ch] ??= { value: IDENTITY[ch], velocity: 0, target: IDENTITY[ch], k: 0, c: 0, active: false });
}

function write(el: HTMLElement, s: ElementState) {
  const { x, y, scale, opacity, dim } = s.channels;
  if (x || y) el.style.translate = `${x?.value ?? 0}px ${y?.value ?? 0}px`;
  if (scale) el.style.scale = String(scale.value);
  if (opacity) el.style.opacity = String(Math.min(1, Math.max(0, opacity.value)));
  if (dim) el.style.setProperty("--dim", String(Math.min(1, Math.max(0, dim.value))));
}

function clear(el: HTMLElement, s: ElementState) {
  const at = (ch: Channel) => !s.channels[ch] || Math.abs(s.channels[ch]!.value - IDENTITY[ch]) < PRECISION[ch];
  if (at("x") && at("y")) { el.style.removeProperty("translate"); delete s.channels.x; delete s.channels.y; }
  if (at("scale")) { el.style.removeProperty("scale"); delete s.channels.scale; }
  if (at("opacity")) { el.style.removeProperty("opacity"); delete s.channels.opacity; }
  if (at("dim")) { el.style.removeProperty("--dim"); delete s.channels.dim; }
}

function tick(el: HTMLElement, s: ElementState, now: number) {
  let dt = Math.min(0.064, (now - s.last) / 1000); // clamp after a background tab
  s.last = now;
  let moving = false;
  for (const ch of Object.keys(s.channels) as Channel[]) {
    const st = s.channels[ch]!;
    if (!st.active) continue;
    let t = dt;
    while (t > 0) {
      const h = Math.min(STEP, t);
      const accel = -st.k * (st.value - st.target) - st.c * st.velocity;
      st.velocity += accel * h;
      st.value += st.velocity * h;
      t -= h;
    }
    const p = PRECISION[ch];
    if (Math.abs(st.value - st.target) < p && Math.abs(st.velocity) < p * 10) {
      st.value = st.target;
      st.velocity = 0;
      st.active = false;
    } else moving = true;
  }
  write(el, s);
  if (moving) {
    s.raf = requestAnimationFrame(t2 => tick(el, s, t2));
  } else {
    s.raf = null;
    if (s.clearAtRest) clear(el, s);
    const w = s.waiters.splice(0);
    w.forEach(fn => fn());
  }
}

/**
 * Animate to `to`, starting from the element's current on-screen values and
 * velocity. Resolves when the element comes to rest (also when a later call
 * re-targets it, once that one settles).
 */
export function animate(el: HTMLElement, to: Values, opts: SpringOptions = {}): Promise<void> {
  const s = stateOf(el);
  const reduced = prefersReducedMotion();
  const damping = opts.damping ?? SPRING_DEFAULT.damping;
  const response = opts.response ?? SPRING_DEFAULT.response;
  s.clearAtRest = opts.clearAtRest ?? true;
  for (const ch of Object.keys(to) as Channel[]) {
    const target = to[ch]!;
    const st = channel(s, ch);
    // Reduced motion: no travel, no scaling. Positions jump; opacity cross-fades.
    if (reduced && ch !== "opacity" && ch !== "dim") {
      st.value = target; st.velocity = 0; st.target = target; st.active = false;
      continue;
    }
    const r = reduced ? 0.2 : response;
    st.target = target;
    st.k = (2 * Math.PI / r) ** 2;
    st.c = (4 * Math.PI * (reduced ? 1 : damping)) / r;
    if (opts.velocity?.[ch] !== undefined && !reduced) st.velocity = opts.velocity[ch]!;
    st.active = true;
  }
  write(el, s);
  const done = new Promise<void>(resolve => s.waiters.push(resolve));
  if (s.raf === null) {
    const anyActive = Object.values(s.channels).some(c => c?.active);
    if (anyActive) {
      s.last = performance.now();
      s.raf = requestAnimationFrame(t => tick(el, s, t));
    } else {
      if (s.clearAtRest) clear(el, s);
      s.waiters.splice(0).forEach(fn => fn());
    }
  }
  return done;
}

/** Set values immediately (e.g. while a finger drags), keeping velocity if given. */
export function set(el: HTMLElement, values: Values, velocity?: Values): void {
  const s = stateOf(el);
  for (const ch of Object.keys(values) as Channel[]) {
    const st = channel(s, ch);
    st.value = st.target = values[ch]!;
    st.velocity = velocity?.[ch] ?? 0;
    st.active = false;
  }
  write(el, s);
}

/** Current presentation value of a channel. */
export function current(el: HTMLElement, ch: Channel): number {
  return states.get(el)?.channels[ch]?.value ?? IDENTITY[ch];
}

/** Forget everything about an element and remove the inline styles this module set. */
export function reset(el: HTMLElement): void {
  stop(el);
  states.delete(el);
  ["translate", "scale", "opacity", "--dim"].forEach(p => el.style.removeProperty(p));
}

/** Stop any running animation, leaving the element where it is now. */
export function stop(el: HTMLElement): void {
  const s = states.get(el);
  if (!s) return;
  if (s.raf !== null) cancelAnimationFrame(s.raf);
  s.raf = null;
  Object.values(s.channels).forEach(c => { if (c) { c.active = false; c.target = c.value; } });
}
