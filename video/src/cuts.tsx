import type { TransitionPresentation, TransitionPresentationComponentProps } from '@remotion/transitions';
import { useId } from 'react';
import { AbsoluteFill } from 'remotion';
import { H, W } from './theme';

/**
 * Cuts in the style of an Apple-style launch film: the picture changes on one frame, exactly on the
 * bar line, and the motion lives on either side of it. The outgoing shot gets pushed (into the
 * lens, sideways, upwards) for half the transition and is gone at the midpoint; the incoming shot
 * snaps in there, still blurred and over-scaled, and settles. With T = 14 the midpoint is LEAD,
 * which is where Root puts every bar line, so the cut is always on the downbeat.
 */
export type CutKind = 'punch' | 'zoom' | 'whip' | 'rise';
type Props = { kind: CutKind };

const easeIn = (x: number) => x * x * x;
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);

const CutPresentation: React.FC<TransitionPresentationComponentProps<Props>> = ({
  children,
  presentationDirection,
  presentationProgress: p,
  passedProps: { kind },
}) => {
  const id = useId().replace(/:/g, '');
  const exiting = presentationDirection === 'exiting';
  if (exiting ? p >= 0.5 : p < 0.5) return <AbsoluteFill style={{ opacity: 0 }}>{children}</AbsoluteFill>;
  // e: 0 -> 1 as the outgoing shot is pushed out; s: 1 -> 0 as the incoming one settles.
  const e = exiting ? easeIn(p / 0.5) : 0;
  const s = exiting ? 0 : 1 - easeOut((p - 0.5) / 0.5);
  const k = exiting ? e : s;

  let transform = '';
  let blur = 0;
  let motion = 0; // directional (horizontal or vertical) motion blur in px
  let vertical = false;
  let opacity = 1;
  switch (kind) {
    case 'punch':
      transform = exiting ? `scale(${1 + 0.05 * k})` : `scale(${1 + 0.12 * k})`;
      blur = exiting ? 6 * k : 22 * k;
      break;
    case 'zoom':
      transform = exiting ? `scale(${1 + 1.6 * k * k})` : `scale(${1 - 0.22 * k})`;
      blur = exiting ? 16 * k : 18 * k;
      opacity = exiting ? 1 - 0.4 * k : 1;
      break;
    case 'whip':
      transform = `translateX(${(exiting ? -1 : 1) * k * W * 0.55}px)`;
      motion = 90 * k;
      break;
    case 'rise':
      transform = `translateY(${(exiting ? -1 : 1) * k * H * 0.5}px)`;
      motion = 70 * k;
      vertical = true;
      blur = exiting ? 0 : 4 * k;
      break;
  }
  const filters = [blur > 0.2 ? `blur(${blur}px)` : '', motion > 0.5 ? `url(#mb-${id})` : ''].filter(Boolean).join(' ');
  return (
    <AbsoluteFill style={{ transform, filter: filters || undefined, opacity }}>
      {motion > 0.5 && (
        <svg width={0} height={0} style={{ position: 'absolute' }}>
          <filter id={`mb-${id}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={vertical ? `0 ${motion}` : `${motion} 0`} />
          </filter>
        </svg>
      )}
      {children}
    </AbsoluteFill>
  );
};

export const cut = (kind: CutKind): TransitionPresentation<Props> => ({ component: CutPresentation, props: { kind } });
