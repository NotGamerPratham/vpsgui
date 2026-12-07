import { Audio, Sequence, random, staticFile } from 'remotion';

/**
 * Sound design. Every effect is synthesised by scripts/make-sfx.py, so nothing here is anyone
 * else's recording. `at` is the frame where the sound should *peak*; the offsets below shift each
 * file so that its loudest moment, not its first sample, lands on that frame.
 */
export type SfxName = 'whoosh' | 'whip' | 'swish' | 'boom' | 'riser' | 'click' | 'tick' | 'pop' | 'alert' | 'key1' | 'key2' | 'key3';
export type Sfx = { at: number; name: SfxName; volume: number };

// Frames from the start of each file to its peak (30 fps). The riser peaks at its very end.
const PEAK: Record<SfxName, number> = {
  whoosh: 13,
  whip: 6,
  swish: 7,
  boom: 0,
  riser: 66,
  click: 0,
  tick: 0,
  pop: 1,
  alert: 0,
  key1: 0,
  key2: 0,
  key3: 0,
};

/** Key clicks for a line typed at `cps` characters per frame from frame `start`: one press every two frames. */
export function typing(start: number, chars: number, volume = 0.26, cps = 1.2): Sfx[] {
  const out: Sfx[] = [];
  const frames = Math.ceil(chars / cps);
  for (let f = 0; f < frames; f += 2) {
    const r = random(`key-${start}-${f}`);
    out.push({ at: start + f, name: (['key1', 'key2', 'key3'] as const)[Math.floor(r * 3)], volume: volume * (0.75 + 0.5 * random(`kv-${start}-${f}`)) });
  }
  return out;
}

export const SfxTrack: React.FC<{ events: Sfx[] }> = ({ events }) => (
  <>
    {events.map((e, i) => {
      const from = Math.max(0, e.at - PEAK[e.name]);
      return (
        <Sequence key={i} from={from} layout="none" name={`sfx ${e.name}`}>
          <Audio src={staticFile(`sfx/${e.name}.wav`)} volume={e.volume} />
        </Sequence>
      );
    })}
  </>
);
