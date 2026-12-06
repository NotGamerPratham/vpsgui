/**
 * Frame-driven takes on React Bits effects (reactbits.dev: SplitText, BlurText, ShinyText,
 * DecryptedText, CountUp, Aurora, Particles). The originals animate on wall-clock time with
 * motion/GSAP, which Remotion cannot capture frame by frame, so these derive everything from
 * useCurrentFrame() and render identically on every pass.
 */
import { interpolate, random, spring, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { C, mono } from './theme';

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

export const SplitText: React.FC<{ text: string; delay?: number; stagger?: number; style?: React.CSSProperties }> = ({
  text,
  delay = 0,
  stagger = 1.6,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <span style={{ display: 'inline-block', whiteSpace: 'pre', ...style }}>
      {[...text].map((ch, i) => {
        const s = spring({ frame: frame - delay - i * stagger, fps, config: { damping: 14, stiffness: 140 } });
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              transform: `translateY(${(1 - s) * 60}px) rotate(${(1 - s) * 8}deg)`,
              opacity: s,
              filter: `blur(${(1 - s) * 10}px)`,
            }}
          >
            {ch}
          </span>
        );
      })}
    </span>
  );
};

export const BlurText: React.FC<{ text: string; delay?: number; stagger?: number; style?: React.CSSProperties }> = ({
  text,
  delay = 0,
  stagger = 4,
  style,
}) => {
  const frame = useCurrentFrame();
  return (
    <span style={style}>
      {text.split(' ').map((w, i) => {
        const p = interpolate(frame - delay - i * stagger, [0, 16], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
        return (
          <span key={i} style={{ display: 'inline-block', marginRight: '0.28em', opacity: p, filter: `blur(${(1 - p) * 14}px)`, transform: `translateY(${(1 - p) * -18}px)` }}>
            {w}
          </span>
        );
      })}
    </span>
  );
};

export const ShinyText: React.FC<{ children: React.ReactNode; speed?: number; base?: string; style?: React.CSSProperties }> = ({
  children,
  speed = 90,
  base = 'rgba(255,255,255,0.55)',
  style,
}) => {
  const frame = useCurrentFrame();
  const x = 150 - ((frame % speed) / speed) * 300;
  return (
    <span
      style={{
        backgroundImage: `linear-gradient(110deg, ${base} 40%, #ffffff 50%, ${base} 60%)`,
        backgroundSize: '200% 100%',
        backgroundPosition: `${x}% 0`,
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        color: 'transparent',
        ...style,
      }}
    >
      {children}
    </span>
  );
};

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*<>/\\{}[]';
export const DecryptedText: React.FC<{ text: string; delay?: number; duration?: number; style?: React.CSSProperties }> = ({
  text,
  delay = 0,
  duration = 30,
  style,
}) => {
  const frame = useCurrentFrame();
  const shown = interpolate(frame - delay, [0, duration], [0, text.length], clamp);
  return (
    <span style={{ fontFamily: mono, ...style }}>
      {[...text].map((ch, i) => {
        if (i < shown || ch === ' ') return <span key={i}>{ch}</span>;
        if (frame < delay) return <span key={i} style={{ opacity: 0 }}>{ch}</span>;
        const g = GLYPHS[Math.floor(random(`${text}-${i}-${Math.floor(frame / 2)}`) * GLYPHS.length)];
        return (
          <span key={i} style={{ color: C.accent, opacity: 0.8 }}>
            {g}
          </span>
        );
      })}
    </span>
  );
};

export const CountUp: React.FC<{ to: number; from?: number; delay?: number; duration?: number; decimals?: number; suffix?: string }> = ({
  to,
  from = 0,
  delay = 0,
  duration = 40,
  decimals = 0,
  suffix = '',
}) => {
  const frame = useCurrentFrame();
  const v = interpolate(frame - delay, [0, duration], [from, to], { ...clamp, easing: Easing.out(Easing.quad) });
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
      {v.toFixed(decimals)}
      {suffix}
    </span>
  );
};

/** Slow drifting colour fields, like React Bits' Aurora, with plain CSS gradients. */
export const Aurora: React.FC<{ colors?: string[]; opacity?: number }> = ({ colors = [C.accent, '#1fb6ff', '#7b3cff'], opacity = 0.35 }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity }}>
      {colors.map((c, i) => {
        const t = frame / 90 + i * 2.1;
        const x = 50 + Math.sin(t) * 30;
        const y = 30 + Math.cos(t * 0.8 + i) * 20;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: `${x - 35}%`,
              top: `${y - 40}%`,
              width: '70%',
              height: '80%',
              background: `radial-gradient(closest-side, ${c}, transparent)`,
              filter: 'blur(60px)',
              mixBlendMode: 'screen',
            }}
          />
        );
      })}
    </div>
  );
};

export const Particles: React.FC<{ count?: number; color?: string; seed?: string }> = ({ count = 70, color = '#ffffff', seed = 'p' }) => {
  const frame = useCurrentFrame();
  return (
    <svg style={{ position: 'absolute', inset: 0 }} width="100%" height="100%" viewBox="0 0 1920 1080">
      {Array.from({ length: count }, (_, i) => {
        const x0 = random(`${seed}x${i}`) * 1920;
        const y0 = random(`${seed}y${i}`) * 1080;
        const sp = 0.2 + random(`${seed}s${i}`) * 0.8;
        const r = 1 + random(`${seed}r${i}`) * 2.4;
        const y = (((y0 - frame * sp) % 1080) + 1080) % 1080;
        const x = x0 + Math.sin(frame / 40 + i) * 12;
        const tw = 0.25 + 0.75 * Math.abs(Math.sin(frame / 25 + i * 1.7));
        return <circle key={i} cx={x} cy={y} r={r} fill={color} opacity={tw * 0.5} />;
      })}
    </svg>
  );
};

/** Receding perspective grid (the grid backdrop on vpsgui.dev, moving). */
export const PerspectiveGrid: React.FC<{ color?: string }> = ({ color = 'rgba(255,255,255,0.08)' }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: 'absolute', inset: 0, perspective: 900, overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute',
          left: '-50%',
          right: '-50%',
          top: '45%',
          height: '140%',
          transform: 'rotateX(68deg)',
          transformOrigin: 'top center',
          backgroundImage: `linear-gradient(${color} 1px, transparent 1px), linear-gradient(90deg, ${color} 1px, transparent 1px)`,
          backgroundSize: '80px 80px',
          backgroundPosition: `0 ${(frame * 2) % 80}px`,
          maskImage: 'linear-gradient(to bottom, transparent, black 30%, black 60%, transparent)',
        }}
      />
    </div>
  );
};

export const useEnter = (delay = 0, config = { damping: 15, stiffness: 120 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config });
};
