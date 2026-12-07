import { Audio, Composition, interpolate, staticFile } from 'remotion';
import { linearTiming, springTiming, TransitionSeries } from '@remotion/transitions';
import { slide } from '@remotion/transitions/slide';
import { cut } from './cuts';
import { Sfx, SfxTrack, typing } from './sfx';
import { Chaos, Console, Features, Intro } from './scenes1';
import { Outro, Sdks, Sponsor, TerminalApp } from './scenes2';
import { FPS, H, W } from './theme';
import { BAR, LEAD, T, beat } from './beat';

// Every scene is a whole number of bars. Its transition is centred on the bar line, so a scene's
// first downbeat is LEAD frames in. Intro 3 + Chaos 3 puts the dashboard on bar 6, which is where
// the track opens up (bar 8 of the song: the music starts 2 bars in, see MUSIC_START).
const BARS = [3, 3, 5, 3, 4, 3, 4, 3];
const LAST_EXTRA = 8; // the outro's own fade-out finishes a few frames after its last bar
const STARTS = BARS.map((_, j) => Math.round(LEAD + BARS.slice(0, j).reduce((a, b) => a + b, 0) * BAR) - LEAD);
const SCENES = BARS.map((bars, j) => (j < BARS.length - 1 ? STARTS[j + 1] - STARTS[j] + T : Math.round(bars * BAR) + LAST_EXTRA));
const TOTAL = STARTS[STARTS.length - 1] + SCENES[SCENES.length - 1];
// "Liquid Flame" puts its beats at 0.064 s + n * 0.48 s. Starting the track here lands a downbeat
// (two bars in) on video frame LEAD, the first downbeat of the first scene.
const MUSIC_START = Math.round((0.064 + 8 * 0.48) * FPS - LEAD);

// Background music: "Liquid Flame" by Of Far Different Nature, CC0 (public domain). See public/music/CREDITS.md.
// Fades in over the first second and out over the last two.
const Music: React.FC = () => (
  <Audio
    src={staticFile('music/liquid-flame.mp3')}
    startFrom={MUSIC_START}
    volume={(f) =>
      interpolate(f, [0, FPS, TOTAL - 2 * FPS, TOTAL], [0, 0.42, 0.42, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
    }
  />
);

// ── Sound design ─────────────────────────────────────────────────────────────────────────────
// Scene j's local frame f is STARTS[j] + f; the cut out of scene j is on the bar line, STARTS[j+1] + LEAD.
const at = (scene: number, local: number) => STARTS[scene] + local;
const on = (scene: number, n: number) => at(scene, beat(n));
const cutOut = (scene: number) => STARTS[scene + 1] + LEAD;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const typed = (scene: number, n: number, text: string, v?: number) => typing(on(scene, n), text.length, v);

const SFX: Sfx[] = [
  // Cuts: air on every one, a sub drop where the film changes gear.
  { at: cutOut(0), name: 'whoosh', volume: 0.5 },
  { at: cutOut(0), name: 'boom', volume: 0.45 },
  { at: cutOut(1), name: 'riser', volume: 0.34 },
  { at: cutOut(1), name: 'boom', volume: 0.55 },
  { at: cutOut(1), name: 'whoosh', volume: 0.35 },
  { at: cutOut(2), name: 'whip', volume: 0.6 },
  { at: cutOut(3), name: 'whoosh', volume: 0.5 },
  { at: cutOut(3), name: 'boom', volume: 0.3 },
  { at: cutOut(4), name: 'whoosh', volume: 0.45 },
  { at: cutOut(5), name: 'whoosh', volume: 0.55 },
  { at: cutOut(5), name: 'boom', volume: 0.35 },
  { at: cutOut(6), name: 'whoosh', volume: 0.4 },
  { at: cutOut(6), name: 'boom', volume: 0.42 },

  // 1 Intro: the wordmark lands, the tagline breathes in.
  { at: on(0, 3), name: 'boom', volume: 0.4 },
  { at: on(0, 4.5) + 6, name: 'swish', volume: 0.3 },

  // 2 Chaos: a pager blip for every command that lights red, a hit on the punchline.
  ...range(9).map((i) => ({ at: on(1, 1 + i), name: 'alert' as const, volume: 0.13 })),
  { at: on(1, 2) + 3, name: 'swish', volume: 0.32 },
  { at: on(1, 4), name: 'boom', volume: 0.35 },

  // 3 Console: the camera lands on beats 4, 8 and 12; a ring lights on each beat; the wall pops in.
  ...[4, 8, 12].map((n) => ({ at: on(2, n), name: 'swish' as const, volume: 0.4 })),
  ...[4, 5, 6, 7, 8, 9, 10, 11].map((n) => ({ at: on(2, n), name: 'click' as const, volume: 0.42 })),
  ...[13, 14, 15].map((n) => ({ at: on(2, n) + 2, name: 'pop' as const, volume: 0.5 })),

  // 4 Features: a card pops on each beat and the roller clacks onto its word.
  ...range(7).map((i) => ({ at: on(3, 1 + i) - 1, name: 'pop' as const, volume: 0.32 })),
  ...range(6).map((i) => ({ at: on(3, 2 + i), name: 'tick' as const, volume: 0.55 })),
  { at: on(3, 8) + 4, name: 'swish', volume: 0.22 },

  // 5 Terminal: keys for typed lines, a click for each line the client prints, pops for the facts.
  ...typed(4, 1, '$ ssh pratham@NotGamerPratham'),
  ...[4, 5, 6].map((n) => ({ at: on(4, n), name: 'click' as const, volume: 0.35 })),
  ...typed(4, 7, 'pratham@NotGamerPratham:~$ systemctl status nginx'),
  { at: at(4, 27), name: 'swish', volume: 0.28 },
  ...range(4).map((i) => ({ at: at(4, 50 + i * 7), name: 'pop' as const, volume: 0.22 })),

  // 6 SDKs: the install, the status read-out, the failed units, then the language chips.
  ...typed(5, 0, '$ curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh'),
  ...typed(5, 3, '$ sudo sh vpsgui-install.sh'),
  ...[4.5, 5].map((n) => ({ at: on(5, n), name: 'click' as const, volume: 0.35 })),
  ...typed(5, 5.5, '$ vpsgui status'),
  ...[6.5, 6.75, 7].map((n) => ({ at: on(5, n), name: 'tick' as const, volume: 0.35 })),
  { at: on(5, 7.5), name: 'alert', volume: 0.25 },
  ...range(5).map((i) => ({ at: on(5, 8.5 + i * 0.5) + 1, name: 'pop' as const, volume: 0.4 })),

  // 7 Sponsor: the logo and the service chips.
  { at: at(6, 22), name: 'pop', volume: 0.45 },
  ...range(4).map((i) => ({ at: at(6, 72 + i * 6), name: 'pop' as const, volume: 0.26 })),

  // 8 Outro: the vpsgui.dev chip.
  { at: at(7, 33), name: 'pop', volume: 0.5 },
];

const Promo: React.FC = () => (
  <>
  <Music />
  <SfxTrack events={SFX} />
  <TransitionSeries>
    <TransitionSeries.Sequence durationInFrames={SCENES[0]}>
      <Intro />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={cut('punch')} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[1]}>
      <Chaos />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={cut('zoom')} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[2]}>
      <Console />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={cut('whip')} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[3]}>
      <Features />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={cut('punch')} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[4]}>
      <TerminalApp />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={cut('rise')} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[5]}>
      <Sdks />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={cut('zoom')} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[6]}>
      <Sponsor />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={slide({ direction: 'from-right' })} timing={springTiming({ durationInFrames: T, config: { damping: 200 } })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[7]}>
      <Outro />
    </TransitionSeries.Sequence>
  </TransitionSeries>
  </>
);

export const RemotionRoot: React.FC = () => (
  <Composition id="VpsguiPromo" component={Promo} durationInFrames={TOTAL} fps={FPS} width={W} height={H} />
);
