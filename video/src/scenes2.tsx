import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { Fingerprint, KeyRound, RefreshCw, ShieldCheck, Smartphone, Monitor, Laptop, Apple, Bot, Gamepad2, Server, Globe } from 'lucide-react';
import { BrushCanvas } from './BrushCanvas';
import { Aurora, BlurText, DecryptedText, Particles, ShinyText, SplitText, useEnter } from './fx';
import { C, display, hand, mono, sans, W, H } from './theme';
import { beat } from './beat';

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** Characters of `lines` typed so far at `frame`, `cps` characters per frame after `start`. */
function typed(lines: { text: string; at: number; instant?: boolean }[], frame: number, cps = 1.2) {
  return lines
    .filter((l) => frame >= l.at)
    .map((l) => (l.instant ? l.text : l.text.slice(0, Math.floor((frame - l.at) * cps))));
}

const Caret: React.FC = () => {
  const frame = useCurrentFrame();
  return <span style={{ display: 'inline-block', width: '0.6em', height: '1.1em', verticalAlign: 'text-bottom', background: C.accent, opacity: Math.floor(frame / 15) % 2 ? 0 : 1 }} />;
};

/* 5 ─ VPSGUI Terminal: desktop window + phone, typing a real-looking first connection. */
export const TerminalApp: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const win = spring({ frame, fps, config: { damping: 16, stiffness: 90 } });
  const phone = spring({ frame: frame - 25, fps, config: { damping: 14, stiffness: 80 } });
  const lines = typed(
    [
      { text: '$ ssh pratham@NotGamerPratham', at: beat(1) },
      { text: 'New host key  ED25519  SHA256:TtOVNFEUdOrH…Czpz7d7E', at: beat(4), instant: true },
      { text: 'Trust this server?  [ Verify ]  ✓ fingerprint matched', at: beat(5), instant: true },
      { text: 'Welcome to Ubuntu 26.04.1 LTS', at: beat(6), instant: true },
      { text: 'pratham@NotGamerPratham:~$ systemctl status nginx', at: beat(7) },
    ],
    frame,
  );
  const plats: [React.FC<{ size?: number; color?: string }>, string][] = [
    [Monitor, 'Windows'],
    [Apple, 'macOS'],
    [Laptop, 'Linux'],
    [Smartphone, 'Android'],
    [Smartphone, 'iPhone'],
  ];
  const facts: [React.FC<{ size?: number; color?: string }>, string][] = [
    [Fingerprint, 'Fingerprints verified with you'],
    [KeyRound, 'Stores no passwords'],
    [ShieldCheck, 'Rust core'],
    [RefreshCw, 'Signed one-click updates'],
  ];
  return (
    <AbsoluteFill style={{ background: 'linear-gradient(160deg, #0b0d10, #05150b)', fontFamily: sans, overflow: 'hidden' }}>
      <Particles count={50} color={C.accent} seed="term" />
      <div style={{ position: 'absolute', left: 120, top: 120, width: 720 }}>
        <div style={{ color: C.accent, fontSize: 28, letterSpacing: 2 }}>
          <DecryptedText text="NEW · VERSION 0.4.0" delay={4} duration={24} />
        </div>
        <div style={{ color: C.text, fontFamily: display, fontWeight: 700, fontSize: 104, lineHeight: 0.98, letterSpacing: -3, marginTop: 16 }}>
          <SplitText text="VPSGUI" delay={8} />
          <br />
          <SplitText text="Terminal" delay={16} style={{ color: C.accent }} />
        </div>
        <div style={{ color: C.dim, fontSize: 32, marginTop: 24, lineHeight: 1.35 }}>
          <BlurText text="An SSH client for every device you own." delay={30} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 40 }}>
          {facts.map(([I, t], i) => {
            const s = useEnter(48 + i * 7);
            return (
              <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 16, color: C.text, fontSize: 28, opacity: s, transform: `translateX(${(1 - s) * -40}px)` }}>
                <I size={30} color={C.accent} /> {t}
              </div>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 50, flexWrap: 'wrap' }}>
          {plats.map(([I, t], i) => {
            const s = useEnter(80 + i * 5);
            return (
              <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 18px', borderRadius: 999, border: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.04)', color: C.text, fontSize: 22, opacity: s, transform: `scale(${0.6 + s * 0.4})` }}>
                <I size={22} /> {t}
              </div>
            );
          })}
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: 900,
          top: 190,
          width: 900,
          height: 600,
          borderRadius: 18,
          background: '#0c0e11',
          border: `1px solid ${C.line}`,
          boxShadow: '0 50px 140px rgba(0,0,0,0.65)',
          opacity: win,
          transform: `translateX(${(1 - win) * 200}px) rotateY(${(1 - win) * -20}deg)`,
          overflow: 'hidden',
        }}
      >
        <div style={{ height: 48, display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', borderBottom: `1px solid ${C.line}`, background: '#101317' }}>
          <div style={{ padding: '6px 14px', borderRadius: 8, background: '#1a1e23', color: C.text, fontSize: 17, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: C.accent }} /> NotGamerPratham
          </div>
          <div style={{ padding: '6px 14px', color: C.dim, fontSize: 17 }}>NotGamerPratham</div>
          <div style={{ padding: '6px 14px', color: C.dim, fontSize: 17 }}>+</div>
        </div>
        <div style={{ padding: 26, fontFamily: mono, fontSize: 24, lineHeight: 1.75, color: '#d8dde3' }}>
          {lines.map((l, i) => (
            <div key={i} style={{ color: i === 1 ? '#ffbd2e' : i === 2 ? C.accent : undefined }}>
              {l}
              {i === lines.length - 1 && <Caret />}
            </div>
          ))}
          {lines.length === 0 && <Caret />}
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: 1560,
          top: 520,
          width: 270,
          height: 540,
          borderRadius: 40,
          background: '#0c0e11',
          border: '8px solid #1d2126',
          boxShadow: '0 40px 100px rgba(0,0,0,0.7)',
          transform: `translateY(${(1 - phone) * 500}px) rotate(${(1 - phone) * 12 + 4}deg)`,
          overflow: 'hidden',
          padding: '40px 16px',
          fontFamily: mono,
          fontSize: 15,
          color: '#d8dde3',
          lineHeight: 1.7,
        }}
      >
        <div style={{ color: C.accent }}>pratham@NotGamerPratham:~$ uptime</div>
        <div>up 4 min, 1 user, load average: 0.07, 0.06, 0.02</div>
        <div style={{ color: C.accent }}>pratham@NotGamerPratham:~$ <Caret /></div>
        <div style={{ position: 'absolute', bottom: 18, left: 12, right: 12, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {['Esc', 'Tab', 'Ctrl', '↑', '↓', '|', '~'].map((k) => (
            <div key={k} style={{ padding: '6px 9px', borderRadius: 7, background: '#1a1e23', fontSize: 13 }}>
              {k}
            </div>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/* 6 ─ Install, CLI and SDKs. */
const LANGS: [string, string][] = [
  ['Node.js', '#5fa04e'],
  ['Python', '#3776ab'],
  ['Go', '#00add8'],
  ['Rust', '#ce422b'],
  ['Java', '#f89820'],
];
export const Sdks: React.FC = () => {
  const frame = useCurrentFrame();
  const lines = typed(
    [
      { text: '$ curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh', at: beat(0) },
      { text: '$ sudo sh vpsgui-install.sh', at: beat(3) },
      { text: 'vpsgui-install: checksum OK.', at: beat(4.5), instant: true },
      { text: 'vpsgui-install: done.', at: beat(5), instant: true },
      { text: '$ vpsgui status', at: beat(5.5) },
      { text: 'cpu   --------------------   0%  12 cores', at: beat(6.5), instant: true },
      { text: 'mem   #-------------------   3%  27.4 GB', at: beat(6.75), instant: true },
      { text: 'disk  --------------------   2%  1006.9 GB', at: beat(7), instant: true },
      { text: '  x systemd units - 2 failed unit(s)', at: beat(7.5), instant: true },
    ],
    frame,
    1.8,
  );
  return (
    <AbsoluteFill style={{ background: C.ink, fontFamily: sans, overflow: 'hidden' }}>
      <Aurora colors={['#1fb6ff', C.accent]} opacity={0.22} />
      <div style={{ position: 'absolute', top: 100, width: '100%', textAlign: 'center', color: C.text, fontSize: 76, fontWeight: 800, letterSpacing: -2 }}>
        <BlurText text="Install in one line. Script the rest." delay={0} />
      </div>
      <div style={{ position: 'absolute', left: 170, top: 225, width: 1580, borderRadius: 18, background: '#0c0e11', border: `1px solid ${C.line}`, padding: '28px 40px', fontFamily: mono, fontSize: 25, lineHeight: 1.6, color: '#d8dde3', minHeight: 360, whiteSpace: 'pre' }}>
        {lines.map((l, i) => (
          <div key={i} style={{ color: l.startsWith('  x') ? '#ff8a85' : l.startsWith('vpsgui-install') ? C.accent : undefined }}>
            {l}
            {i === lines.length - 1 && <Caret />}
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', top: 730, width: '100%', textAlign: 'center', color: C.dim, fontSize: 30 }}>
        <BlurText text="A vpsgui CLI and SDKs for" delay={beat(8)} />
      </div>
      <div style={{ position: 'absolute', top: 800, width: '100%', display: 'flex', justifyContent: 'center', gap: 22 }}>
        {LANGS.map(([name, color], i) => {
          const s = useEnter(beat(8.5 + i * 0.5) - 2, { damping: 10, stiffness: 140 });
          return (
            <div key={name} style={{ padding: '18px 34px', borderRadius: 16, background: `${color}22`, border: `2px solid ${color}`, color: C.text, fontSize: 36, fontWeight: 700, transform: `translateY(${(1 - s) * 120}px) rotate(${(1 - s) * (i % 2 ? 10 : -10)}deg)`, opacity: s }}>
              {name}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

/* 7 ─ Sponsor: NGP Cloud, watercolour blooms painted with p5.brush. */
export const Sponsor: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const logo = spring({ frame: frame - 18, fps, config: { damping: 11, stiffness: 90 } });
  const services: [React.FC<{ size?: number; color?: string }>, string][] = [
    [Server, 'VPS'],
    [Gamepad2, 'Minecraft & game servers'],
    [Bot, 'Discord bots'],
    [Globe, 'Web hosting'],
  ];
  return (
    <AbsoluteFill style={{ background: '#f7f8fc', fontFamily: sans, overflow: 'hidden' }}>
      <BrushCanvas
        width={W}
        height={H}
        seed={23}
        background="#f7f8fc"
        scaleBrushes={3}
        draw={(b, f) => {
          const blooms: [number, number, number, string, number][] = [
            [380, 300, 330, C.ngp, 0],
            [1560, 260, 300, C.ngp2, 8],
            [1500, 860, 360, '#1fb6ff', 16],
            [300, 880, 280, C.ngp2, 24],
            [960, 560, 260, '#1d3fd1', 4],
          ];
          b.noStroke();
          for (const [x, y, r, col, d] of blooms) {
            const g = interpolate(f - d, [0, 60], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
            if (g <= 0) continue;
            b.fill(col, 70);
            b.fillBleed(0.3, 'out');
            b.fillTexture(0.5, 0.4);
            b.circle(x, y, r * g, true);
          }
          b.noFill();
          // pen scribbles orbiting the logo
          const sp = interpolate(f, [30, 90], [0, 1], clamp);
          b.set('pen', '#1d3fd1', 1.2);
          for (let i = 0; i < Math.floor(sp * 48); i++) {
            const a = (i / 48) * 360;
            const r1 = 250 + Math.sin(i * 1.7) * 14;
            const r2 = r1 + 26;
            const ra = (a * Math.PI) / 180;
            b.line(960 + Math.cos(ra) * r1, 380 + Math.sin(ra) * r1, 960 + Math.cos(ra) * r2, 380 + Math.sin(ra) * r2);
          }
        }}
      />
      <div style={{ position: 'absolute', top: 60, width: '100%', textAlign: 'center', fontFamily: hand, fontWeight: 700, fontSize: 60, color: '#3b4a7a' }}>
        <BlurText text="sponsored by" delay={4} />
      </div>
      <Img
        src={staticFile('ngp-cloud.svg')}
        style={{ position: 'absolute', left: 960 - 160, top: 380 - 143, width: 320, height: 286, transform: `scale(${logo}) rotate(${(1 - logo) * -20}deg)`, filter: 'drop-shadow(0 20px 50px rgba(47,107,255,0.6))' }}
      />
      <div style={{ position: 'absolute', top: 640, width: '100%', textAlign: 'center', fontFamily: display, fontWeight: 700, fontSize: 130, color: '#0a1230', letterSpacing: -3 }}>
        <SplitText text="NGP Cloud" delay={34} stagger={2.2} />
      </div>
      <div style={{ position: 'absolute', top: 800, width: '100%', textAlign: 'center', fontSize: 40, fontWeight: 600 }}>
        <ShinyText base="rgba(10,18,48,0.85)">Asia's affordable hosting partner</ShinyText>
      </div>
      <div style={{ position: 'absolute', top: 880, width: '100%', display: 'flex', justifyContent: 'center', gap: 16 }}>
        {services.map(([I, t], i) => {
          const s = useEnter(70 + i * 6);
          return (
            <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 24px', borderRadius: 999, background: 'rgba(255,255,255,0.75)', border: '1px solid rgba(10,18,48,0.15)', color: '#0a1230', boxShadow: '0 8px 24px rgba(29,63,209,0.15)', fontSize: 27, opacity: s, transform: `translateY(${(1 - s) * 40}px)` }}>
              <I size={26} /> {t}
            </div>
          );
        })}
      </div>
      <div style={{ position: 'absolute', top: 975, width: '100%', textAlign: 'center', fontFamily: mono, fontSize: 32, color: '#0a1230', fontWeight: 700, opacity: interpolate(frame, [100, 115], [0, 1], clamp) }}>
        from ₹199/month · <span style={{ color: '#1d3fd1' }}>ngpcloud.in</span>
      </div>
    </AbsoluteFill>
  );
};

/* 8 ─ Outro. */
export const Outro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 12, stiffness: 100 } });
  const out = interpolate(frame, [150, 175], [1, 0], clamp);
  return (
    <AbsoluteFill style={{ background: C.ink, fontFamily: sans, justifyContent: 'center', alignItems: 'center', opacity: out }}>
      <Aurora opacity={0.3} />
      <Particles count={90} />
      <Img src={staticFile('vpsgui.svg')} style={{ width: 170, height: 170, borderRadius: 36, transform: `scale(${pop})`, boxShadow: `0 0 120px rgba(57,232,95,${0.35 * pop})`, border: `2px solid ${C.line}` }} />
      <div style={{ fontFamily: display, fontWeight: 700, fontSize: 150, letterSpacing: -4, marginTop: 30 }}>
        <ShinyText base="rgba(255,255,255,0.7)">VPSGUI</ShinyText>
      </div>
      <div style={{ color: C.dim, fontSize: 34, marginTop: 6 }}>
        <BlurText text="Open source · MIT · Self-hosted" delay={14} />
      </div>
      <div style={{ marginTop: 40, padding: '18px 44px', borderRadius: 999, background: C.accent, color: '#000', fontSize: 44, fontWeight: 800, fontFamily: mono, transform: `scale(${spring({ frame: frame - 30, fps, config: { damping: 9 } })})` }}>
        vpsgui.dev
      </div>
      <div style={{ position: 'absolute', bottom: 60, display: 'flex', alignItems: 'center', gap: 14, color: C.dim, fontSize: 26, opacity: interpolate(frame, [50, 70], [0, 1], clamp) }}>
        Sponsored by <Img src={staticFile('ngp-cloud.svg')} style={{ width: 46, height: 41 }} /> <span style={{ color: C.text, fontWeight: 700 }}>NGP Cloud</span>
      </div>
    </AbsoluteFill>
  );
};
