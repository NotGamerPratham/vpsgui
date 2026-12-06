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
import { Aurora, BlurText, CountUp, PerspectiveGrid, SplitText, useEnter } from './fx';
import { C, display, hand, mono, sans, W, H } from './theme';
import LIVE from './data/live-capture.json';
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
  const fade = interpolate(frame, [130, 150], [1, 0], clamp);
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
        <SplitText text="VPSGUI" delay={46} stagger={3} />
      </div>
      <div style={{ position: 'absolute', top: 760, width: '100%', textAlign: 'center', fontFamily: hand, fontWeight: 700, fontSize: 64, color: C.paperInk }}>
        <BlurText text="your server, finally visible." delay={68} />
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

/* 3 ─ The console: a dashboard mockup that tilts into place and comes alive. */
const NAV: [React.FC<{ size?: number; color?: string }>, string][] = [
  [LayoutDashboard, 'Overview'],
  [Box, 'Containers'],
  [FolderOpen, 'Files'],
  [Settings2, 'Services'],
  [Shield, 'Firewall'],
  [KeyRound, 'Secrets'],
  [Archive, 'Backups'],
  [SquareTerminal, 'Shell'],
];

const Stat: React.FC<{ icon: React.FC<{ size?: number; color?: string }>; label: string; to: number; suffix: string; delay: number; color: string }> = ({
  icon: I,
  label,
  to,
  suffix,
  delay,
  color,
}) => {
  const s = useEnter(delay);
  const frame = useCurrentFrame();
  const bar = interpolate(frame - delay, [0, 40], [0, to / 100], { ...clamp, easing: Easing.out(Easing.cubic) });
  return (
    <div style={{ flex: 1, background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: 22, opacity: s, transform: `translateY(${(1 - s) * 30}px)` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: C.dim, fontSize: 20 }}>
        <I size={22} color={color} /> {label}
      </div>
      <div style={{ fontSize: 50, fontWeight: 700, marginTop: 10, color: C.text }}>
        <CountUp to={to} delay={delay} suffix={suffix} />
      </div>
      <div style={{ height: 6, background: C.line, borderRadius: 3, marginTop: 12 }}>
        <div style={{ width: `${bar * 100}%`, height: '100%', background: color, borderRadius: 3 }} />
      </div>
    </div>
  );
};

/** A stat card showing a reading as it is, rather than counting up to a chosen number. */
const LiveStat: React.FC<{ icon: React.FC<{ size?: number; color?: string }>; label: string; value: string; sub?: string; bar: number; delay: number; color: string }> = ({
  icon: I,
  label,
  value,
  sub,
  bar,
  delay,
  color,
}) => {
  const s = useEnter(delay);
  return (
    <div style={{ flex: 1, background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: 22, opacity: s, transform: `translateY(${(1 - s) * 30}px)` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: C.dim, fontSize: 20 }}>
        <I size={22} color={color} /> {label}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 10, whiteSpace: 'nowrap' }}>
        <span style={{ fontSize: 42, fontWeight: 700, color: C.text, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
        {sub ? <span style={{ fontSize: 17, color: C.dim }}>{sub}</span> : null}
      </div>
      <div style={{ height: 6, background: C.line, borderRadius: 3, marginTop: 12 }}>
        <div style={{ width: `${Math.min(1, Math.max(0.01, bar)) * 100 * s}%`, height: '100%', background: color, borderRadius: 3 }} />
      </div>
    </div>
  );
};

export const Console: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const rise = spring({ frame, fps, config: { damping: 18, stiffness: 70 } });
  // Every number in this scene is a real agent reading (src/data/live-capture.json), nothing invented.
  const samples = LIVE.samples;
  const last = samples.length - 1;
  const top = Math.max(25, Math.ceil((Math.max(...samples.map((x) => x.cpu)) * 1.25) / 5) * 5);
  const pts = samples.map((x, i) => [i * (760 / last), 200 - (x.cpu / top) * 190] as const);
  const drawn = interpolate(frame, [40, 130], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  // The stat cards follow the chart as it draws: they show the sample under its leading edge.
  const at = samples[Math.min(last, Math.round(drawn * last))];
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`;
  return (
    <AbsoluteFill style={{ background: C.ink, fontFamily: sans, overflow: 'hidden' }}>
      <Aurora opacity={0.4} />
      <PerspectiveGrid />
      <div style={{ position: 'absolute', top: 70, width: '100%', textAlign: 'center', color: C.text, fontSize: 60, fontWeight: 800, letterSpacing: -1.5 }}>
        <BlurText text="One console for the whole box." delay={4} />
      </div>
      <div
        style={{
          position: 'absolute',
          left: 210,
          top: 190,
          width: 1500,
          height: 820,
          transform: `perspective(1600px) rotateX(${(1 - rise) * 32}deg) translateY(${(1 - rise) * 300}px) scale(${0.86 + rise * 0.14})`,
          transformOrigin: 'center bottom',
          background: C.ink2,
          border: `1px solid ${C.line}`,
          borderRadius: 22,
          boxShadow: '0 60px 160px rgba(0,0,0,0.7), 0 0 0 1px rgba(57,232,95,0.08)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ height: 52, display: 'flex', alignItems: 'center', gap: 10, padding: '0 20px', borderBottom: `1px solid ${C.line}` }}>
          {['#ff5f56', '#ffbd2e', '#27c93f'].map((c) => (
            <div key={c} style={{ width: 14, height: 14, borderRadius: 7, background: c }} />
          ))}
          <div style={{ marginLeft: 20, flex: 1, maxWidth: 560, height: 30, borderRadius: 8, background: C.card, color: C.dim, fontSize: 17, display: 'flex', alignItems: 'center', padding: '0 14px', fontFamily: mono }}>
            {LIVE.hostname} · Ubuntu on WSL2 · {LIVE.cpuCores} cores
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, color: C.accent, fontSize: 16, fontFamily: mono }}>
            <div style={{ width: 9, height: 9, borderRadius: 5, background: C.accent, opacity: 0.5 + 0.5 * Math.sin(frame / 6) }} /> live agent readings
          </div>
        </div>
        <div style={{ flex: 1, display: 'flex' }}>
          <div style={{ width: 250, borderRight: `1px solid ${C.line}`, padding: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18, color: C.text, fontWeight: 700, fontSize: 24 }}>
              <Img src={staticFile('vpsgui.svg')} style={{ width: 34, height: 34 }} /> VPSGUI
            </div>
            {NAV.map(([I, label], i) => {
              const on = i === 0;
              const s = interpolate(frame - 20 - i * 3, [0, 10], [0, 1], clamp);
              return (
                <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 10, background: on ? 'rgba(57,232,95,0.12)' : 'transparent', color: on ? C.accent : C.dim, fontSize: 19, opacity: s, transform: `translateX(${(1 - s) * -20}px)` }}>
                  <I size={20} /> {label}
                </div>
              );
            })}
          </div>
          <div style={{ flex: 1, padding: 26, display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', gap: 18 }}>
              <LiveStat icon={Cpu} label="CPU" value={`${at.cpu}%`} bar={at.cpu / 100} delay={30} color={C.accent} />
              <LiveStat icon={Activity} label="Memory" value={gb(at.memUsed)} sub={`of ${gb(LIVE.memoryTotalBytes)}`} bar={at.ram / 100} delay={36} color="#1fb6ff" />
              <LiveStat icon={HardDrive} label="Disk" value={`${LIVE.diskPercent}%`} sub={`of ${Math.round(LIVE.diskTotalBytes / 1e12 * 10) / 10} TB`} bar={LIVE.diskPercent / 100} delay={42} color="#ffbd2e" />
              <LiveStat icon={Network} label="Load (1 min)" value={LIVE.loadAverage[0].toFixed(2)} sub={`${LIVE.cpuCores} cores`} bar={LIVE.loadAverage[0] / LIVE.cpuCores} delay={48} color="#b07bff" />
            </div>
            <div style={{ display: 'flex', gap: 18, flex: 1 }}>
              <div style={{ flex: 1.2, background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: 22 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: C.dim, fontSize: 19 }}>
                  <span>CPU · {Math.round((samples.length * 0.5))} s while building VPSGUI</span>
                  <span style={{ fontFamily: mono, fontSize: 15 }}>0–{top}%</span>
                </div>
                <svg width={760} height={230} style={{ marginTop: 14, overflow: 'visible' }}>
                  <defs>
                    <linearGradient id="g" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0" stopColor={C.accent} stopOpacity={0.35} />
                      <stop offset="1" stopColor={C.accent} stopOpacity={0} />
                    </linearGradient>
                    <clipPath id="reveal">
                      <rect x={0} y={-10} width={760 * drawn} height={260} />
                    </clipPath>
                  </defs>
                  <g clipPath="url(#reveal)">
                    <path d={`${d} L760,220 L0,220 Z`} fill="url(#g)" />
                    <path d={d} fill="none" stroke={C.accent} strokeWidth={3.5} strokeLinejoin="round" />
                  </g>
                </svg>
              </div>
              <div style={{ flex: 1, background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: 22 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: C.dim, fontSize: 19, marginBottom: 6 }}>
                  <span>Services</span>
                  <span style={{ fontSize: 16 }}>{LIVE.servicesRunning} running · {LIVE.servicesFailed} failed</span>
                </div>
                {LIVE.services.map(({ name, status, subState }, i) => {
                  const s = interpolate(frame - 60 - i * 6, [0, 12], [0, 1], clamp);
                  const up = subState === 'running';
                  return (
                    <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '9px 0', borderBottom: `1px solid ${C.line}`, opacity: s, transform: `translateX(${(1 - s) * 30}px)` }}>
                      <div style={{ width: 12, height: 12, borderRadius: 6, background: up ? C.accent : '#ff5f56', boxShadow: up ? `0 0 12px ${C.accent}` : 'none' }} />
                      <div style={{ color: C.text, fontSize: 19, fontWeight: 600, flex: 1, minWidth: 0, fontFamily: mono, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
                      <div style={{ color: up ? C.dim : '#ff8a85', fontSize: 16, fontFamily: mono, whiteSpace: 'nowrap' }}>{up ? 'running' : status}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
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
export const Features: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: '#0a0b0d', fontFamily: sans, padding: '90px 150px' }}>
      <div style={{ color: C.accent, fontFamily: mono, fontSize: 24, letterSpacing: 4 }}>
        <SplitText text="EVERYTHING ON ONE HOST" stagger={0.8} />
      </div>
      <div style={{ color: C.text, fontSize: 70, fontWeight: 800, letterSpacing: -2, marginTop: 10, marginBottom: 40 }}>
        <BlurText text="A tiny agent. Zero dependencies." delay={6} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 22 }}>
        {FEATURES.map(([I, title, sub, span], i) => {
          const s = useEnter(14 + i * 5);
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
        <div style={{ gridColumn: 'span 2', height: 230, display: 'flex', alignItems: 'center', gap: 18, color: C.dim, fontSize: 26, opacity: interpolate(frame, [60, 80], [0, 1], clamp) }}>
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
