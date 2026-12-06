import { loadFont as loadInter } from '@remotion/google-fonts/Inter';
import { loadFont as loadMono } from '@remotion/google-fonts/JetBrainsMono';
import { loadFont as loadHand } from '@remotion/google-fonts/Caveat';
import { loadFont as loadDisplay } from '@remotion/google-fonts/SpaceGrotesk';

export const sans = loadInter('normal', { weights: ['400', '500', '600', '700', '800'], subsets: ['latin'] }).fontFamily;
export const mono = loadMono('normal', { weights: ['400', '600', '700'], subsets: ['latin'] }).fontFamily;
export const hand = loadHand('normal', { weights: ['600', '700'], subsets: ['latin'] }).fontFamily;
export const display = loadDisplay('normal', { weights: ['500', '700'], subsets: ['latin'] }).fontFamily;

export const C = {
  ink: '#07080a',
  ink2: '#0e1013',
  card: '#14171b',
  line: '#262a30',
  text: '#f4f5f6',
  dim: '#8b929b',
  accent: '#39e85f',
  paper: '#f3ede2',
  paperInk: '#1d1a17',
  ngp: '#2f6bff',
  ngp2: '#7b3cff',
  warm: '#ff8a3d',
} as const;

export const FPS = 30;
export const W = 1920;
export const H = 1080;
