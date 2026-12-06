import { Audio, Composition, interpolate, staticFile } from 'remotion';
import { linearTiming, springTiming, TransitionSeries } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { clockWipe } from '@remotion/transitions/clock-wipe';
import { flip } from '@remotion/transitions/flip';
import { iris } from '@remotion/transitions/iris';
import { Chaos, Console, Features, Intro } from './scenes1';
import { Outro, Sdks, Sponsor, TerminalApp } from './scenes2';
import { FPS, H, W } from './theme';

const T = 20;
const SCENES = [150, 150, 210, 180, 210, 165, 200, 180];
const TOTAL = SCENES.reduce((a, b) => a + b, 0) - T * (SCENES.length - 1);

// Background music: "Liquid Flame" by Of Far Different Nature, CC0 (public domain). See public/music/CREDITS.md.
// Fades in over the first second and out over the last two.
const Music: React.FC = () => (
  <Audio
    src={staticFile('music/liquid-flame.mp3')}
    volume={(f) =>
      interpolate(f, [0, FPS, TOTAL - 2 * FPS, TOTAL], [0, 0.42, 0.42, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
    }
  />
);

const Promo: React.FC = () => (
  <>
  <Music />
  <TransitionSeries>
    <TransitionSeries.Sequence durationInFrames={SCENES[0]}>
      <Intro />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={iris({ width: W, height: H })} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[1]}>
      <Chaos />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={wipe({ direction: 'from-left' })} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[2]}>
      <Console />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={slide({ direction: 'from-bottom' })} timing={springTiming({ durationInFrames: T, config: { damping: 200 } })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[3]}>
      <Features />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={flip({ direction: 'from-right' })} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[4]}>
      <TerminalApp />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: T })} />
    <TransitionSeries.Sequence durationInFrames={SCENES[5]}>
      <Sdks />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition presentation={clockWipe({ width: W, height: H })} timing={linearTiming({ durationInFrames: T })} />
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
