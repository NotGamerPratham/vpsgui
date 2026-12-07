import { AbsoluteFill, Img, interpolate, random, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import {
  Activity,
  Archive,
  Box,
  Cpu,
  FolderOpen,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  Network,
  Settings2,
  Shield,
  ShieldCheck,
  SquareTerminal,
  Users,
} from 'lucide-react';
import { BrushCanvas, partialPath } from './BrushCanvas';
import { Aurora, BlurText, CountUp, PerspectiveGrid, SplitText, useEnter, WordRoller } from './fx';
import { C, display, hand, mono, sans, W, H } from './theme';
import { beat, beatIndex, pulse } from './beat';

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/* 1 ─ Intro: the logo painted with p5.brush on paper, then kinetic type. */
export const Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const cx = W / 2;
  const cy = 400;
  const chevron: [number, number][] = [
    [cx - 150, cy - 120],
    [cx - 40, cy],
    [cx - 150, cy + 120],
  ];
  const under: [number, number][] = [
    [cx + 10, cy + 130],
    [cx + 170, cy + 130],
  ];
  const ul: [number, number][] = [
    [cx - 330, 800],
    [cx - 100, 812],
    [cx + 120, 806],
    [cx + 330, 796],
  ];
  const fade = 1;
  return (
    <AbsoluteFill style={{ background: C.paper, opacity: fade }}>
      <BrushCanvas
        width={W}
        height={H}
        seed={11}
        background={C.paper}
        scaleBrushes={3.2}
        draw={(b, f) => {
          // pencil construction hatching behind the mark
          const hatchP = interpolate(f, [0, 30], [0, 1], clamp);
          b.set('2B', '#a39580', 0.7);
          for (let i = 0; i < 16; i++) {
            const t = hatchP * 16 - i;
            if (t <= 0) break;
            const k = Math.min(1, t);
            const x = cx - 260 + i * 34;
            b.line(x, cy - 230, x + (520 / 3) * 0.25 * k, cy - 230 + 460 * k);
          }
          const p1 = interpolate(f, [8, 38], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
          const p2 = interpolate(f, [34, 50], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
          b.set('charcoal', C.paperInk, 3.2);
          const c = partialPath(chevron, p1);
          for (let i = 1; i < c.length; i++) b.line(c[i - 1][0], c[i - 1][1], c[i][0], c[i][1]);
          const u = partialPath(under, p2);
          if (u.length > 1) b.line(u[0][0], u[0][1], u[1][0], u[1][1]);
          // marker underline under the tagline
          const p3 = interpolate(f, [70, 100], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
          b.set('marker', C.accent, 2.6);
          const m = partialPath(ul, p3);
          for (let i = 1; i < m.length; i++) b.line(m[i - 1][0], m[i - 1][1], m[i][0], m[i][1]);
        }}
      />
      <div style={{ position: 'absolute', top: 600, width: '100%', textAlign: 'center', fontFamily: display, fontWeight: 700, fontSize: 150, color: C.paperInk, letterSpacing: -4 }}>
        <SplitText text="VPSGUI" delay={beat(3) - 6} stagger={2} />
      </div>
      <div style={{ position: 'absolute', top: 760, width: '100%', textAlign: 'center', fontFamily: hand, fontWeight: 700, fontSize: 64, color: C.paperInk }}>
        <BlurText text="your server, finally visible." delay={beat(4.5)} />
      </div>
    </AbsoluteFill>
  );
};

/* 2 ─ The problem: a storm of shell commands. */
const CMDS = [
  'ssh root@203.0.113.7',
  'docker ps -a',
  'systemctl restart nginx',
  'ufw allow 443/tcp',
  'tail -f /var/log/syslog',
  'df -h',
  'journalctl -u app --since today',
  'crontab -e',
  'free -m',
  'chmod 600 ~/.ssh/authorized_keys',
  'docker logs -f api',
  'certbot --nginx -d example.com',
  'htop',
  'scp backup.tar.gz root@vps:/srv',
  'vim /etc/nginx/sites-available/default',
  'iptables -L -n',
];
// Clean kinetic rows instead of a pile-up: each row is one line of commands, evenly spaced, gliding
// in alternating directions. Nothing overlaps; a beat lights one command, like a pager going off.
const ROWS = 7;
const ROW_H = 132;
const GAP = 90;
const CHAR_W = 34 * 0.6; // JetBrains Mono advance at 34px

export const Chaos: React.FC = () => {
  const frame = useCurrentFrame();
  const b = beatIndex(frame);
  // The rows fold shut on the last two beats of the scene's third bar.
  const fold = interpolate(frame, [beat(10), beat(12)], [0, 1], { ...clamp, easing: Easing.in(Easing.cubic) });
  const band = useEnter(beat(1), { damping: 16, stiffness: 120 });
  return (
    <AbsoluteFill style={{ background: C.ink, overflow: 'hidden' }}>
      {Array.from({ length: ROWS }, (_, r) => {
        const dir = r % 2 ? -1 : 1;
        const cmds = Array.from({ length: 8 }, (_, k) => CMDS[(r * 5 + k * 3) % CMDS.length]);
        const widths = cmds.map((c) => (c.length + 2) * CHAR_W + GAP);
        const span = widths.reduce((a, w) => a + w, 0);
        const shift = ((frame * (2.2 + r * 0.35)) % span) * dir;
        const enter = interpolate(frame - r * 2, [0, 12], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
        const y = 70 + r * ROW_H;
        const toCentre = (H / 2 - 20 - y) * fold;
        // On each beat one command in one row lights up red, then fades.
        const hotRow = Math.abs(Math.floor(random(`row${b}`) * ROWS));
        const hot = Math.floor(random(`cmd${b}`) * cmds.length);
        return (
          <div
            key={r}
            style={{
              position: 'absolute',
              top: y + toCentre,
              left: 0,
              display: 'flex',
              whiteSpace: 'nowrap',
              transform: `translateX(${dir > 0 ? -span + shift : shift}px) scaleY(${1 - fold * 0.9})`,
              opacity: enter * (1 - fold),
              fontFamily: mono,
              fontSize: 34,
            }}
          >
            {[...cmds, ...cmds, ...cmds].map((c, k) => {
              const lit = r === hotRow && k % cmds.length === hot && b >= 0 ? pulse(frame, 1, 9) : 0;
              return (
                <span key={k} style={{ width: widths[k % cmds.length], flex: 'none', color: lit > 0.05 ? '#ff6b5f' : '#4a5058', opacity: 0.55 + lit * 0.45 }}>
                  <span style={{ color: lit > 0.05 ? '#ff6b5f' : '#2f343a' }}>$ </span>
                  {c}
                </span>
              );
            })}
          </div>
        );
      })}
      {/* Edges fade out so rows glide in and out of darkness instead of hitting the frame. */}
      <AbsoluteFill style={{ background: `linear-gradient(90deg, ${C.ink} 0%, transparent 14%, transparent 86%, ${C.ink} 100%)` }} />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div
          style={{
            padding: '46px 90px',
            borderRadius: 28,
            background: 'rgba(7,8,10,0.86)',
            border: `1px solid ${C.line}`,
            boxShadow: '0 40px 120px rgba(0,0,0,0.8)',
            backdropFilter: 'blur(6px)',
            transform: `scale(${0.9 + band * 0.1 + pulse(frame, 2, 6) * 0.012 * band})`,
            opacity: band,
            fontFamily: sans,
            fontWeight: 800,
            fontSize: 92,
            color: C.text,
            textAlign: 'center',
            lineHeight: 1.08,
            letterSpacing: -2,
          }}
        >
          <SplitText text="Running a VPS" delay={beat(2)} stagger={2} />
          <br />
          <SplitText text="shouldn't feel like this." delay={beat(4)} stagger={2} style={{ color: '#ff6b5f' }} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/* 3 ─ The console: the real VPSGUI dashboard (screenshots of the console talking to a real agent,
   public/dashboard/*.png), with a camera that moves on the beat. Nothing on these screens is drawn
   here; the overlays only point at what is there. */
const SHOT_W = 1600; // the pages were captured at 1600x1000 CSS px (1.5x pixels)
const SHOT_H = 1000;
type Cam = { fx: number; fy: number; s: number; tx: number; ty: number };
// Where the camera looks, in page coordinates, and where that point sits on screen.
const CAMS: [number, Cam][] = [
  [0, { fx: 800, fy: 500, s: 0.74, tx: 960, ty: 650 }], // bar 1: the whole page, under the headline
  [4, { fx: 920, fy: 386, s: 1.32, tx: 960, ty: 520 }], // bar 2: the four live stat cards
  [8, { fx: 920, fy: 600, s: 1.25, tx: 960, ty: 500 }], // bar 3: "Needs attention"
  [12, { fx: 800, fy: 500, s: 0.46, tx: 572, ty: 292 }], // bar 4: into a wall of real pages
];
const CARDS = [272, 600, 928, 1256].map((x) => ({ x, y: 310, w: 311, h: 153 }));
const ATTN = [590, 650, 711, 773].map((y) => ({ x: 290, y: y - 26, w: 1270, h: 56 }));
const WALL: { src: string; label: string; cx: number; cy: number; at: number }[] = [
  { src: 'dashboard/services.png', label: 'Services', cx: 1348, cy: 292, at: 13 },
  { src: 'dashboard/health.png', label: 'Health', cx: 572, cy: 790, at: 14 },
  { src: 'dashboard/files.png', label: 'Files', cx: 1348, cy: 790, at: 15 },
];

function camAt(frame: number): Cam {
  let cam = CAMS[0][1];
  for (let i = 1; i < CAMS.length; i++) {
    const [b, next] = CAMS[i];
    // Each move starts half a beat early and lands exactly on its beat.
    const k = interpolate(frame, [beat(b - 0.6), beat(b)], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
    cam = {
      fx: cam.fx + (next.fx - cam.fx) * k,
      fy: cam.fy + (next.fy - cam.fy) * k,
      s: cam.s * Math.pow(next.s / cam.s, k),
      tx: cam.tx + (next.tx - cam.tx) * k,
      ty: cam.ty + (next.ty - cam.ty) * k,
    };
  }
  return cam;
}

const Page: React.FC<{ src: string; style?: React.CSSProperties; children?: React.ReactNode }> = ({ src, style, children }) => (
  <div style={{ position: 'absolute', width: SHOT_W, height: SHOT_H, borderRadius: 18, overflow: 'hidden', border: `2px solid ${C.line}`, boxShadow: '0 50px 140px rgba(0,0,0,0.75)', background: '#0a0a0a', transformOrigin: '0 0', ...style }}>
    <Img src={staticFile(src)} style={{ width: SHOT_W, height: SHOT_H, display: 'block' }} />
    {children}
  </div>
);

/** A ring that lands on the beat and glows, around a region of the page. */
const Ring: React.FC<{ r: { x: number; y: number; w: number; h: number }; on: number }> = ({ r, on }) => (
  <div
    style={{
      position: 'absolute',
      left: r.x - 6,
      top: r.y - 6,
      width: r.w + 12,
      height: r.h + 12,
      borderRadius: 16,
      border: `3px solid ${C.accent}`,
      boxShadow: `0 0 ${30 * on}px rgba(57,232,95,${0.7 * on}), inset 0 0 ${24 * on}px rgba(57,232,95,${0.25 * on})`,
      opacity: on,
      transform: `scale(${1.06 - 0.06 * on})`,
    }}
  />
);

export const Console: React.FC = () => {
  const frame = useCurrentFrame();
  const cam = camAt(frame);
  const b = beatIndex(frame);
  const head = interpolate(frame, [beat(3.4), beat(4)], [1, 0], { ...clamp, easing: Easing.in(Easing.cubic) });
  const rise = useEnter(beat(0), { damping: 18, stiffness: 80 });
  // One stat card per beat in bar 2, one attention row per beat in bar 3.
  const ringOn = (i: number, from: number) => (b === from + i ? 0.35 + 0.65 * pulse(frame, 1, 8) : 0);
  const caption = useEnter(beat(16));
  return (
    <AbsoluteFill style={{ background: C.ink, fontFamily: sans, overflow: 'hidden' }}>
      <Aurora opacity={0.35} />
      <PerspectiveGrid />
      <div style={{ position: 'absolute', top: 64, width: '100%', textAlign: 'center', color: C.text, fontSize: 64, fontWeight: 800, letterSpacing: -1.5, opacity: head, transform: `translateY(${(1 - head) * -40}px)` }}>
        <SplitText text="One console for the whole box." delay={beat(0)} stagger={1.5} />
      </div>
      <Page
        src="dashboard/dashboard.png"
        style={{
          left: cam.tx - cam.fx * cam.s,
          top: cam.ty - cam.fy * cam.s + (1 - rise) * 500,
          transform: `scale(${cam.s}) perspective(2400px) rotateX(${(1 - rise) * 24}deg)`,
          opacity: rise,
        }}
      >
        {CARDS.map((r, i) => <Ring key={`c${i}`} r={r} on={ringOn(i, 4)} />)}
        {ATTN.map((r, i) => <Ring key={`r${i}`} r={r} on={ringOn(i, 8)} />)}
      </Page>
      {WALL.map((p) => {
        const s = spring({ frame: frame - beat(p.at), fps: 30, config: { damping: 14, stiffness: 120 } });
        const sc = 0.46 * (0.6 + 0.4 * s);
        return (
          <Page
            key={p.src}
            src={p.src}
            style={{
              left: p.cx - (SHOT_W / 2) * sc,
              top: p.cy - (SHOT_H / 2) * sc + (1 - s) * 120,
              transform: `scale(${sc})`,
              opacity: Math.min(1, s * 1.4),
            }}
          />
        );
      })}
      {[{ label: 'Dashboard', cx: 572, cy: 292, at: 12 }, ...WALL].map((p) => {
        const s = useEnter(beat(p.at) + 4);
        return (
          <div key={p.label} style={{ position: 'absolute', left: p.cx - 368 + 18, top: p.cy - 230 + 16, padding: '6px 14px', borderRadius: 999, background: 'rgba(7,8,10,0.85)', border: `1px solid ${C.accent}`, color: C.accent, fontSize: 20, fontWeight: 700, opacity: s, transform: `translateY(${(1 - s) * 10}px)` }}>
            {p.label}
          </div>
        );
      })}
      <div style={{ position: 'absolute', bottom: 22, width: '100%', textAlign: 'center', color: C.dim, fontSize: 22, fontFamily: mono, opacity: caption }}>
        the real VPSGUI console · live from a real agent
      </div>
    </AbsoluteFill>
  );
};

/* 4 ─ Bento grid of what the agent exposes (21st.dev-style feature cards). */
const FEATURES: [React.FC<{ size?: number; color?: string }>, string, string, number][] = [
  [Activity, 'Live telemetry', 'Read from /proc. Never invented.', 2],
  [Box, 'Docker', 'Start, stop, logs, stats.', 1],
  [FolderOpen, 'File manager', 'Browse, edit, upload.', 1],
  [Settings2, 'systemd', 'Services at a glance.', 1],
  [Shield, 'Firewall', 'Rules without iptables-fu.', 1],
  [KeyRound, 'Encrypted secrets', 'A vault on your own host.', 2],
  [Users, 'Five roles', 'viewer → owner, enforced by the agent.', 2],
];
const ROLL = ['telemetry.', 'containers.', 'files.', 'services.', 'firewall.', 'secrets.', 'team.'];
export const Features: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: '#0a0b0d', fontFamily: sans, padding: '90px 150px' }}>
      <div style={{ color: C.accent, fontFamily: mono, fontSize: 24, letterSpacing: 4 }}>
        <SplitText text="ZERO DEPENDENCIES" stagger={0.8} />
      </div>
      {/* The roller lands on each card's subject on the beat that card arrives. */}
      <div style={{ display: 'flex', alignItems: 'center', color: C.text, fontSize: 70, fontWeight: 800, letterSpacing: -2, marginTop: 10, marginBottom: 40, height: 84 }}>
        <BlurText text="One tiny agent for your" delay={beat(0)} />
        <WordRoller words={ROLL} at={ROLL.map((_, i) => beat(1 + i))} enter={beat(0.5)} lineHeight={84} width={560} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 22 }}>
        {FEATURES.map(([I, title, sub, span], i) => {
          const s = useEnter(beat(1 + i) - 3, { damping: 13, stiffness: 160 });
          const sweep = ((frame - i * 7) % 120) / 120;
          return (
            <div
              key={title}
              style={{
                gridColumn: `span ${span}`,
                height: 230,
                borderRadius: 22,
                padding: 2,
                background: `conic-gradient(from ${sweep * 360}deg, transparent 0deg, ${C.accent} 40deg, transparent 90deg, transparent 360deg)`,
                opacity: s,
                transform: `translateY(${(1 - s) * 50}px) scale(${0.92 + s * 0.08})`,
              }}
            >
              <div style={{ height: '100%', borderRadius: 20, background: C.card, padding: 30, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', position: 'relative', overflow: 'hidden' }}>
                <div style={{ position: 'absolute', right: -40, top: -40, width: 200, height: 200, background: 'radial-gradient(closest-side, rgba(57,232,95,0.18), transparent)' }} />
                <div style={{ width: 64, height: 64, borderRadius: 16, background: 'rgba(57,232,95,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <I size={34} color={C.accent} />
                </div>
                <div>
                  <div style={{ color: C.text, fontSize: 36, fontWeight: 700 }}>{title}</div>
                  <div style={{ color: C.dim, fontSize: 23, marginTop: 6 }}>{sub}</div>
                </div>
              </div>
            </div>
          );
        })}
        <div style={{ gridColumn: 'span 2', height: 230, display: 'flex', alignItems: 'center', gap: 18, color: C.dim, fontSize: 26, opacity: interpolate(frame, [beat(8), beat(9)], [0, 1], clamp) }}>
          <ShieldCheck size={46} color={C.accent} />
          <span>
            Behind a token and nginx.
            <br />
            <span style={{ color: C.text }}>MIT licensed. Self-hosted.</span>
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
};
