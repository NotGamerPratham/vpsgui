import { FPS } from './theme';

/**
 * The music grid. "Liquid Flame" is 125 BPM: a beat every 0.48 s, 14.4 frames at 30 fps.
 * Root starts the track on a downbeat and puts every scene cut on a bar line, with each scene's
 * transition centred on it. So inside any scene, beat n falls at local frame LEAD + n * BEAT.
 */
export const BPM = 125;
export const BEAT = (60 / BPM) * FPS; // 14.4 frames
export const BAR = BEAT * 4; // 57.6 frames
/** Transition length: one beat, rounded. */
export const T = 14;
/** A scene's first downbeat is half a transition in. */
export const LEAD = T / 2;

/** Local frame of beat `n` in a scene (fractions allowed: 0.5 is the off-beat). */
export const beat = (n: number): number => Math.round(LEAD + n * BEAT);

/** 1 on the beat, decaying to 0 before the next: for kicks, flashes and bumps. */
export function pulse(frame: number, every = 1, decay = 5): number {
  const t = (frame - LEAD) / (BEAT * every);
  if (t < 0) return 0;
  const since = (t - Math.floor(t)) * BEAT * every;
  return Math.exp(-since / decay);
}

/** Which beat (integer) a local frame is in. */
export const beatIndex = (frame: number): number => Math.floor((frame - LEAD) / BEAT);
