/* 小悦同志 16 套不重样梦幻 60fps 粒子动效剧场 + 温柔安慰动效 + 满月盛典 + 轻柔音效 */
(function () {
  const canvas = document.getElementById('fxCanvas');
  const ctx = canvas.getContext('2d', { alpha: true });

  let width = 0;
  let height = 0;
  let dpr = 1;
  let particles = [];
  let rockets = [];
  let rings = [];
  let ribbons = [];
  let beams = [];
  let wandPaths = [];
  let auraWash = null;
  let rafId = null;
  let grandLoopTimer = null;
  let lastTime = 0;

  const ROSE_GOLD = ['#ff5c9e', '#ff85b8', '#ffb3d4', '#ffd8e9', '#fde68a', '#ffffff'];
  const FAIRY_MIX = ['#ff5e9c', '#ff94c2', '#e879f9', '#c084fc', '#fda4af', '#fef08a', '#ffffff'];
  const SOFT_PASTEL = ['#ffb3d4', '#ffd6e8', '#fbcfe8', '#e9d5ff', '#fef3c7', '#ffffff'];
  const WARM_HUG = ['#ffd6e4', '#ffe4d6', '#fef3c7', '#fbcfe8', '#ffffff'];

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resize();
  window.addEventListener('resize', resize, { passive: true });

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function ensureRunning() {
    if (rafId !== null) return;
    lastTime = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function isIdle() {
    return (
      particles.length === 0 &&
      rockets.length === 0 &&
      rings.length === 0 &&
      ribbons.length === 0 &&
      beams.length === 0 &&
      wandPaths.length === 0 &&
      !auraWash
    );
  }

  function setAura(colorA, colorB, maxLife) {
    auraWash = { colorA, colorB, life: 0, maxLife: maxLife || 72 };
  }

  function addRing(x, y, maxR, color, lw) {
    rings.push({ x, y, r: 8, maxR, color, lw: lw || 2.4, alpha: 0.85 });
  }

  function explodeFirework(cx, cy, scale) {
    const outerN = Math.round(32 * scale);
    const innerN = Math.round(16 * scale);
    const baseHuePalette = pick([ROSE_GOLD, FAIRY_MIX, ['#ff6b9d', '#fda4af', '#fde68a', '#ffffff']]);

    addRing(cx, cy, 90, '#ffffff', 2.2);
    addRing(cx, cy, 135, baseHuePalette[0], 1.5);

    for (let i = 0; i < outerN; i++) {
      const ang = (Math.PI * 2 * i) / outerN + rand(-0.08, 0.08);
      const spd = rand(2.8, 6.4);
      particles.push({
        kind: 'spark',
        x: cx,
        y: cy,
        px: cx,
        py: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        drag: 0.96,
        g: 0.065,
        size: rand(2.2, 3.8),
        color: pick(baseHuePalette),
        twinkle: Math.random() < 0.65,
        life: 0,
        maxLife: rand(52, 86)
      });
    }
    for (let i = 0; i < innerN; i++) {
      const ang = (Math.PI * 2 * i) / innerN + rand(-0.1, 0.1);
      const spd = rand(1.1, 3.0);
      particles.push({
        kind: 'star',
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        drag: 0.96,
        g: 0.035,
        size: rand(4, 7.5),
        rot: rand(0, Math.PI),
        vrot: rand(-0.08, 0.08),
        color: i % 2 === 0 ? '#ffffff' : '#fde68a',
        life: 0,
        maxLife: rand(46, 74)
      });
    }
  }

  /* =========================================================
     16 套不重样梦幻主题 + warm-hug 安慰主题
     ========================================================= */
  function spawn(theme, originX, originY, density) {
    const scale = density === 'soft' ? 0.65 : 1;
    const ox = typeof originX === 'number' ? originX : width * 0.5;
    const oy = typeof originY === 'number' ? originY : height * 0.45;

    switch (theme) {
      case 'grand-fireworks': {
        setAura('rgba(255, 118, 178, 0.22)', 'rgba(253, 224, 71, 0.14)', 95);
        const count = density === 'soft' ? 3 : 5;
        for (let i = 0; i < count; i++) {
          const startX = rand(width * 0.18, width * 0.82);
          const targetY = rand(height * 0.16, height * 0.4);
          rockets.push({
            x: startX,
            y: height + rand(10, 40),
            tx: startX + rand(-35, 35),
            ty: targetY,
            delay: i * 11,
            speed: rand(11, 14.5),
            trail: [],
            color: pick(ROSE_GOLD),
            scale
          });
        }
        break;
      }

      case 'butterfly-dream': {
        setAura('rgba(244, 114, 182, 0.18)', 'rgba(192, 132, 252, 0.16)', 110);
        const count = Math.round(14 * scale);
        for (let i = 0; i < count; i++) {
          const fromLeft = i % 2 === 0;
          particles.push({
            kind: 'butterfly',
            x: ox + rand(-70, 70),
            y: oy + rand(-30, 80),
            vx: (fromLeft ? 1 : -1) * rand(0.9, 2.5),
            vy: rand(-2.8, -1.0),
            size: rand(11, 19),
            wingPhase: rand(0, Math.PI * 2),
            wingSpeed: rand(0.22, 0.34),
            swayPhase: rand(0, Math.PI * 2),
            colorA: pick(['#ff7eb5', '#f472b6', '#e879f9', '#fb7185', '#ff9ec7']),
            colorB: pick(['#ffe4f0', '#fde68a', '#f5d0fe', '#ffffff']),
            life: 0,
            maxLife: rand(115, 175)
          });
        }
        addRing(ox, oy, 130, '#f472b6', 2);
        break;
      }

      case 'sakura-vortex': {
        setAura('rgba(255, 168, 210, 0.2)', 'rgba(255, 224, 238, 0.18)', 110);
        const count = Math.round(52 * scale);
        for (let i = 0; i < count; i++) {
          particles.push({
            kind: i % 4 === 0 ? 'blossom' : 'petal',
            x: rand(-40, width + 40),
            y: rand(-140, height * 0.35),
            vx: rand(0.5, 2.2),
            vy: rand(1.1, 2.7),
            size: i % 4 === 0 ? rand(9, 15) : rand(8, 15),
            rot: rand(0, Math.PI * 2),
            vrot: rand(-0.06, 0.06),
            sway: rand(0.9, 2.2),
            phase: rand(0, Math.PI * 2),
            color: pick(['#ff85b8', '#ffa8cf', '#ffc8e2', '#ffdce9', '#ff6fa9']),
            life: 0,
            maxLife: rand(120, 195)
          });
        }
        for (let i = 0; i < Math.round(18 * scale); i++) {
          particles.push({
            kind: 'glowdot',
            x: ox + rand(-110, 110),
            y: oy + rand(-90, 90),
            vx: rand(-0.8, 0.8),
            vy: rand(-1.6, -0.3),
            size: rand(3, 6.5),
            color: '#fff5fa',
            life: 0,
            maxLife: rand(65, 110)
          });
        }
        break;
      }

      case 'sparkler-wand': {
        setAura('rgba(255, 140, 196, 0.18)', 'rgba(254, 240, 138, 0.18)', 95);
        wandPaths.push({
          t: 0,
          duration: 54,
          cx: width * 0.5,
          cy: Math.min(Math.max(oy, height * 0.28), height * 0.56),
          rx: Math.min(width * 0.34, 138),
          ry: 86,
          scale,
          trail: []
        });
        break;
      }

      case 'aurora-ribbons': {
        setAura('rgba(232, 121, 249, 0.16)', 'rgba(255, 126, 181, 0.2)', 125);
        const palette = [
          ['rgba(255, 122, 182, 0.42)', 'rgba(255, 200, 228, 0.05)'],
          ['rgba(216, 132, 252, 0.36)', 'rgba(255, 165, 210, 0.05)'],
          ['rgba(253, 224, 138, 0.34)', 'rgba(255, 146, 196, 0.05)'],
          ['rgba(255, 94, 156, 0.32)', 'rgba(245, 208, 254, 0.05)']
        ];
        for (let i = 0; i < 4; i++) {
          ribbons.push({
            yBase: height * (0.16 + i * 0.13),
            amp: rand(22, 46),
            freq: rand(0.008, 0.015),
            speed: rand(0.06, 0.11) * (i % 2 === 0 ? 1 : -1),
            phase: rand(0, Math.PI * 2),
            thick: rand(28, 48),
            c1: palette[i][0],
            c2: palette[i][1],
            life: 0,
            maxLife: 118
          });
        }
        const stars = Math.round(40 * scale);
        for (let i = 0; i < stars; i++) {
          particles.push({
            kind: 'star',
            x: rand(12, width - 12),
            y: rand(height * 0.06, height * 0.65),
            vx: rand(-0.4, 0.4),
            vy: rand(0.3, 1.3),
            drag: 0.99,
            g: 0,
            size: rand(3.5, 9),
            rot: rand(0, Math.PI),
            vrot: rand(-0.05, 0.05),
            color: pick(FAIRY_MIX),
            life: 0,
            maxLife: rand(80, 130)
          });
        }
        break;
      }

      case 'iridescent-bubbles': {
        setAura('rgba(255, 182, 217, 0.18)', 'rgba(186, 230, 253, 0.14)', 115);
        const count = Math.round(30 * scale);
        for (let i = 0; i < count; i++) {
          particles.push({
            kind: 'irid-bubble',
            x: rand(24, width - 24),
            y: height + rand(15, 160),
            vx: rand(-0.55, 0.55),
            vy: rand(-3.6, -1.7),
            size: rand(14, 34),
            phase: rand(0, Math.PI * 2),
            hueShift: rand(0, 360),
            popAt: rand(0.75, 0.96),
            life: 0,
            maxLife: rand(105, 165)
          });
        }
        addRing(ox, oy, 115, '#fbcfe8', 2.2);
        break;
      }

      case 'crystal-hearts': {
        setAura('rgba(255, 92, 158, 0.2)', 'rgba(255, 200, 226, 0.18)', 105);
        addRing(ox, oy, 95, '#ff5c9e', 2.8);
        addRing(ox, oy, 160, '#ff9ec7', 1.8);
        const count = Math.round(30 * scale);
        for (let i = 0; i < count; i++) {
          const ang = rand(-Math.PI * 0.95, -Math.PI * 0.05);
          const spd = rand(1.8, 5.6);
          particles.push({
            kind: 'heart',
            x: ox + rand(-40, 40),
            y: oy + rand(-20, 30),
            vx: Math.cos(ang) * spd + rand(-1.2, 1.2),
            vy: Math.sin(ang) * spd - 0.8,
            g: 0.032,
            size: rand(10, 22),
            rot: rand(-0.45, 0.45),
            vrot: rand(-0.025, 0.025),
            colorA: pick(['#ff4d94', '#ff75b0', '#fb7185', '#f472b6']),
            colorB: pick(['#ffc2dc', '#ffe4f0', '#ffffff']),
            life: 0,
            maxLife: rand(80, 130)
          });
        }
        for (let i = 0; i < Math.round(24 * scale); i++) {
          const ang = rand(0, Math.PI * 2);
          const spd = rand(1.4, 4.8);
          particles.push({
            kind: 'star',
            x: ox,
            y: oy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            drag: 0.96,
            g: 0.02,
            size: rand(3.5, 7.5),
            rot: rand(0, Math.PI),
            vrot: rand(-0.08, 0.08),
            color: '#ffffff',
            life: 0,
            maxLife: rand(52, 86)
          });
        }
        break;
      }

      case 'meteor-wish': {
        setAura('rgba(192, 132, 252, 0.16)', 'rgba(255, 114, 178, 0.18)', 100);
        const count = Math.round(16 * scale);
        for (let i = 0; i < count; i++) {
          particles.push({
            kind: 'meteor',
            x: rand(width * 0.15, width * 1.28),
            y: rand(-90, height * 0.4),
            vx: rand(-10.8, -6.2),
            vy: rand(5.2, 8.8),
            delay: Math.floor(i * 2.5),
            color: pick(FAIRY_MIX),
            life: 0,
            maxLife: rand(42, 64)
          });
        }
        for (let i = 0; i < Math.round(28 * scale); i++) {
          particles.push({
            kind: 'star',
            x: rand(18, width - 18),
            y: rand(height * 0.08, height * 0.72),
            vx: rand(-0.2, 0.2),
            vy: rand(-0.4, 0.4),
            drag: 0.99,
            g: 0,
            size: rand(4, 10),
            rot: rand(0, Math.PI),
            vrot: rand(-0.04, 0.04),
            color: pick(SOFT_PASTEL),
            life: 0,
            maxLife: rand(65, 115)
          });
        }
        break;
      }

      case 'ribbon-cascade': {
        setAura('rgba(255, 134, 188, 0.18)', 'rgba(253, 224, 71, 0.14)', 105);
        const count = Math.round(64 * scale);
        for (let i = 0; i < count; i++) {
          const leftSide = i % 2 === 0;
          const sx = leftSide ? width * 0.12 : width * 0.88;
          const sy = height * 0.72;
          const ang = leftSide ? rand(-Math.PI * 0.42, -Math.PI * 0.18) : rand(-Math.PI * 0.82, -Math.PI * 0.58);
          const spd = rand(7.5, 13.8);
          particles.push({
            kind: 'ribbon',
            x: sx,
            y: sy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            g: 0.17,
            w: rand(7, 13),
            h: rand(4, 7),
            rot: rand(0, Math.PI * 2),
            vrot: rand(-0.18, 0.18),
            flipSpeed: rand(0.14, 0.26),
            color: pick(FAIRY_MIX),
            life: 0,
            maxLife: rand(92, 145)
          });
        }
        break;
      }

      case 'moonlight-waltz': {
        setAura('rgba(216, 180, 254, 0.2)', 'rgba(251, 207, 232, 0.18)', 118);
        const cx = width * 0.5;
        const cy = Math.min(oy, height * 0.42);
        // 中心大弯月
        particles.push({
          kind: 'moon',
          x: cx,
          y: cy,
          vx: 0,
          vy: -0.35,
          size: 36,
          rot: -0.22,
          vrot: 0.004,
          color: '#fef08a',
          glow: true,
          life: 0,
          maxLife: 112
        });
        addRing(cx, cy, 108, '#e9d5ff', 2.2);
        addRing(cx, cy, 165, '#fbcfe8', 1.4);
        const orbitN = Math.round(32 * scale);
        for (let i = 0; i < orbitN; i++) {
          particles.push({
            kind: i % 6 === 0 ? 'moon' : 'star',
            orbit: true,
            cx,
            cy,
            radius: rand(46, 142),
            angle: (Math.PI * 2 * i) / orbitN,
            vAngle: rand(0.025, 0.055) * (i % 2 === 0 ? 1 : -1),
            size: i % 6 === 0 ? rand(9, 14) : rand(4, 9),
            rot: rand(0, Math.PI),
            vrot: rand(-0.04, 0.04),
            color: pick(['#fef08a', '#f5d0fe', '#fbcfe8', '#ffffff']),
            life: 0,
            maxLife: rand(88, 128)
          });
        }
        break;
      }

      case 'lotus-ripples': {
        setAura('rgba(255, 168, 210, 0.16)', 'rgba(244, 114, 182, 0.16)', 108);
        for (let i = 0; i < 4; i++) {
          rings.push({
            x: ox,
            y: oy,
            r: 6,
            maxR: 85 + i * 52,
            color: pick(['#ff7eb5', '#f0abfc', '#fde68a', '#fbcfe8']),
            lw: 2.8 - i * 0.4,
            alpha: 0.85,
            delay: i * 8
          });
        }
        const petals = Math.round(28 * scale);
        for (let i = 0; i < petals; i++) {
          const ang = (Math.PI * 2 * i) / petals + rand(-0.15, 0.15);
          const spd = rand(1.4, 4.4);
          particles.push({
            kind: i % 3 === 0 ? 'glowdot' : 'petal',
            x: ox,
            y: oy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 0.5,
            size: i % 3 === 0 ? rand(4, 8) : rand(8, 14),
            rot: ang,
            vrot: rand(-0.04, 0.04),
            sway: 0.35,
            phase: rand(0, Math.PI * 2),
            color: pick(['#ff9ec7', '#ffb7d5', '#fde68a', '#ffffff']),
            life: 0,
            maxLife: rand(72, 118)
          });
        }
        break;
      }

      case 'candy-nebula': {
        setAura('rgba(244, 114, 182, 0.22)', 'rgba(192, 132, 252, 0.2)', 112);
        const clouds = Math.round(12 * scale);
        for (let i = 0; i < clouds; i++) {
          const ang = rand(0, Math.PI * 2);
          const spd = rand(0.6, 2.2);
          particles.push({
            kind: 'nebula',
            x: ox + rand(-30, 30),
            y: oy + rand(-30, 30),
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 0.3,
            size: rand(42, 84),
            color: pick(['rgba(255, 134, 192, 0.26)', 'rgba(216, 146, 255, 0.24)', 'rgba(255, 208, 228, 0.28)', 'rgba(254, 240, 138, 0.2)']),
            life: 0,
            maxLife: rand(75, 115)
          });
        }
        const gems = Math.round(36 * scale);
        for (let i = 0; i < gems; i++) {
          const ang = rand(0, Math.PI * 2);
          const spd = rand(1.6, 6.2);
          particles.push({
            kind: 'diamond',
            x: ox,
            y: oy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            drag: 0.96,
            size: rand(5, 11),
            rot: rand(0, Math.PI),
            vrot: rand(-0.08, 0.08),
            color: pick(FAIRY_MIX),
            life: 0,
            maxLife: rand(65, 108)
          });
        }
        break;
      }

      case 'dandelion-glow': {
        setAura('rgba(254, 240, 138, 0.16)', 'rgba(255, 182, 217, 0.18)', 125);
        addRing(ox, oy, 110, '#fde68a', 1.8);
        const count = Math.round(34 * scale);
        for (let i = 0; i < count; i++) {
          const ang = rand(0, Math.PI * 2);
          const spd = rand(0.8, 3.2);
          particles.push({
            kind: 'seed',
            x: ox + Math.cos(ang) * rand(2, 18),
            y: oy + Math.sin(ang) * rand(2, 18),
            vx: Math.cos(ang) * spd + rand(0.4, 1.4),
            vy: Math.sin(ang) * spd - rand(0.6, 1.6),
            size: rand(9, 15),
            phase: rand(0, Math.PI * 2),
            color: pick(['#ffffff', '#fef9c3', '#ffe4f0', '#fbcfe8']),
            life: 0,
            maxLife: rand(110, 175)
          });
        }
        break;
      }

      case 'prism-beams': {
        setAura('rgba(255, 176, 216, 0.18)', 'rgba(216, 180, 254, 0.16)', 98);
        const beamColors = [
          'rgba(255, 148, 198, 0.28)',
          'rgba(232, 121, 249, 0.22)',
          'rgba(254, 240, 138, 0.24)',
          'rgba(255, 255, 255, 0.34)',
          'rgba(251, 113, 133, 0.22)'
        ];
        for (let i = 0; i < 5; i++) {
          beams.push({
            x: -width * 0.25 + i * (width * 0.22),
            vx: rand(3.2, 5.2),
            w: rand(36, 72),
            angle: -0.35,
            color: beamColors[i],
            life: 0,
            maxLife: 82
          });
        }
        for (let i = 0; i < Math.round(32 * scale); i++) {
          particles.push({
            kind: 'diamond',
            x: rand(16, width - 16),
            y: rand(height * 0.08, height * 0.8),
            vx: rand(0.4, 1.8),
            vy: rand(-1.2, 0.6),
            drag: 0.99,
            size: rand(5, 12),
            rot: rand(0, Math.PI),
            vrot: rand(-0.07, 0.07),
            color: pick(FAIRY_MIX),
            life: 0,
            maxLife: rand(68, 108)
          });
        }
        break;
      }

      case 'feather-drift': {
        setAura('rgba(255, 206, 229, 0.2)', 'rgba(255, 241, 248, 0.22)', 130);
        const count = Math.round(24 * scale);
        for (let i = 0; i < count; i++) {
          particles.push({
            kind: 'feather',
            x: rand(10, width - 10),
            y: rand(-120, height * 0.32),
            vx: rand(-0.4, 0.6),
            vy: rand(0.95, 1.9),
            size: rand(15, 26),
            phase: rand(0, Math.PI * 2),
            sway: rand(1.1, 2.2),
            colorA: pick(['#ff9ec7', '#ffb7d5', '#f5d0fe', '#fda4af']),
            colorB: '#ffffff',
            life: 0,
            maxLife: rand(130, 200)
          });
        }
        for (let i = 0; i < Math.round(16 * scale); i++) {
          particles.push({
            kind: 'glowdot',
            x: rand(20, width - 20),
            y: rand(height * 0.1, height * 0.7),
            vx: rand(-0.3, 0.3),
            vy: rand(-0.8, 0.2),
            size: rand(3.5, 7),
            color: '#ffffff',
            life: 0,
            maxLife: rand(80, 120)
          });
        }
        break;
      }

      case 'tiara-sparkle': {
        setAura('rgba(255, 134, 188, 0.2)', 'rgba(254, 240, 138, 0.2)', 110);
        const cx = width * 0.5;
        const cy = Math.min(oy, height * 0.38);
        const archN = Math.round(28 * scale);
        for (let i = 0; i < archN; i++) {
          const frac = i / Math.max(archN - 1, 1);
          const ang = Math.PI * (1.12 + frac * 0.76);
          const peak = Math.sin(frac * Math.PI) * 34;
          const px = cx + Math.cos(ang) * 116;
          const py = cy + Math.sin(ang) * 52 - peak;
          particles.push({
            kind: i % 3 === 0 ? 'diamond' : 'star',
            x: px,
            y: py,
            vx: (px - cx) * 0.014,
            vy: rand(0.5, 2.2),
            drag: 0.99,
            g: 0.025,
            size: i === Math.floor(archN / 2) ? 13 : rand(5, 10),
            rot: rand(0, Math.PI),
            vrot: rand(-0.07, 0.07),
            color: pick(['#fde68a', '#ffffff', '#ff9ec7', '#fbcfe8']),
            life: 0,
            maxLife: rand(85, 135)
          });
        }
        for (let i = 0; i < Math.round(28 * scale); i++) {
          particles.push({
            kind: 'spark',
            x: cx + rand(-110, 110),
            y: cy + rand(-40, 20),
            px: cx,
            py: cy,
            vx: rand(-1.5, 1.5),
            vy: rand(1.2, 4.2),
            drag: 0.985,
            g: 0.03,
            size: rand(2, 3.6),
            color: pick(ROSE_GOLD),
            twinkle: true,
            life: 0,
            maxLife: rand(65, 110)
          });
        }
        break;
      }

      case 'warm-hug':
      default: {
        // 「今天没做到 / 歇一歇」专属温柔安慰：暖光云朵 + 奶油粉羽毛轻轻护住心情
        setAura('rgba(255, 214, 224, 0.24)', 'rgba(254, 243, 199, 0.22)', 110);
        for (let i = 0; i < 8; i++) {
          particles.push({
            kind: 'nebula',
            x: ox + rand(-120, 120),
            y: oy + rand(-60, 80),
            vx: rand(-0.5, 0.5),
            vy: rand(-1.1, -0.35),
            size: rand(44, 78),
            color: pick(['rgba(255, 228, 214, 0.34)', 'rgba(255, 214, 232, 0.34)', 'rgba(255, 255, 255, 0.36)']),
            life: 0,
            maxLife: rand(85, 125)
          });
        }
        for (let i = 0; i < Math.round(16 * scale); i++) {
          particles.push({
            kind: 'feather',
            x: rand(24, width - 24),
            y: rand(-40, height * 0.4),
            vx: rand(-0.35, 0.35),
            vy: rand(0.75, 1.45),
            size: rand(13, 22),
            phase: rand(0, Math.PI * 2),
            sway: rand(0.8, 1.6),
            colorA: pick(WARM_HUG),
            colorB: '#ffffff',
            life: 0,
            maxLife: rand(105, 155)
          });
        }
        break;
      }
    }

    if (particles.length > 320) {
      particles = particles.slice(particles.length - 320);
    }
    ensureRunning();
  }

  function startGrandCelebration() {
    stopGrandCelebration();
    const sequence = ['grand-fireworks', 'butterfly-dream', 'sakura-vortex', 'aurora-ribbons', 'crystal-hearts'];
    let step = 0;
    const fire = () => {
      const theme = sequence[step % sequence.length];
      step++;
      spawn(theme, rand(width * 0.25, width * 0.75), rand(height * 0.2, height * 0.45), 'rich');
      if (theme !== 'grand-fireworks') {
        explodeFirework(rand(width * 0.2, width * 0.8), rand(height * 0.16, height * 0.36), 0.75);
      }
    };
    fire();
    grandLoopTimer = setInterval(fire, 1450);
  }

  function stopGrandCelebration() {
    if (grandLoopTimer) {
      clearInterval(grandLoopTimer);
      grandLoopTimer = null;
    }
  }

  /* =========================================================
     各造型高颜值绘制器（零 shadowBlur 掉帧，全矢量叠层发光）
     ========================================================= */
  function drawStar(c, x, y, r, rot, color) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.fillStyle = color;
    c.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      c.lineTo(Math.cos(a + Math.PI / 4) * (r * 0.3), Math.sin(a + Math.PI / 4) * (r * 0.3));
    }
    c.closePath();
    c.fill();
    c.restore();
  }

  function drawDiamond(c, x, y, r, rot, color) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, -r);
    c.lineTo(r * 0.62, 0);
    c.lineTo(0, r);
    c.lineTo(-r * 0.62, 0);
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.beginPath();
    c.moveTo(0, -r * 0.55);
    c.lineTo(r * 0.25, 0);
    c.lineTo(0, r * 0.3);
    c.lineTo(-r * 0.25, 0);
    c.closePath();
    c.fill();
    c.restore();
  }

  function drawPetal(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    c.scale(1, 0.72 + Math.sin(p.life * 0.08 + p.phase) * 0.28);
    c.fillStyle = p.color;
    c.beginPath();
    c.moveTo(0, -p.size * 0.58);
    c.bezierCurveTo(p.size * 0.7, -p.size * 0.45, p.size * 0.6, p.size * 0.48, 0, p.size * 0.58);
    c.bezierCurveTo(-p.size * 0.6, p.size * 0.48, -p.size * 0.7, -p.size * 0.45, 0, -p.size * 0.58);
    c.fill();
    // 柔白花瓣高光筋
    c.fillStyle = 'rgba(255, 255, 255, 0.42)';
    c.beginPath();
    c.ellipse(-p.size * 0.12, -p.size * 0.1, p.size * 0.14, p.size * 0.28, -0.25, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawBlossom(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    const r = p.size * 0.56;
    c.fillStyle = p.color;
    for (let i = 0; i < 5; i++) {
      c.rotate((Math.PI * 2) / 5);
      c.beginPath();
      c.ellipse(0, -r * 0.62, r * 0.36, r * 0.54, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#fef08a';
    c.beginPath();
    c.arc(0, 0, r * 0.22, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawButterfly(c, p) {
    const flap = Math.abs(Math.sin(p.life * p.wingSpeed + p.wingPhase));
    const wingScaleX = 0.28 + flap * 0.78;
    const heading = Math.atan2(p.vy, p.vx) + Math.PI / 2;

    c.save();
    c.translate(p.x, p.y);
    c.rotate(heading);

    // 柔光光晕
    c.fillStyle = 'rgba(255, 194, 224, 0.24)';
    c.beginPath();
    c.arc(0, 0, p.size * 0.95, 0, Math.PI * 2);
    c.fill();

    // 左右翼
    [-1, 1].forEach((side) => {
      c.save();
      c.scale(side * wingScaleX, 1);
      // 上翅
      c.fillStyle = p.colorA;
      c.beginPath();
      c.moveTo(0, 0);
      c.bezierCurveTo(p.size * 0.9, -p.size * 0.95, p.size * 1.15, -p.size * 0.05, p.size * 0.2, p.size * 0.15);
      c.closePath();
      c.fill();
      // 下翅
      c.fillStyle = p.colorB;
      c.beginPath();
      c.moveTo(0, p.size * 0.08);
      c.bezierCurveTo(p.size * 0.72, p.size * 0.12, p.size * 0.56, p.size * 0.82, 0, p.size * 0.42);
      c.closePath();
      c.fill();
      // 翅膀亮斑
      c.fillStyle = 'rgba(255,255,255,0.65)';
      c.beginPath();
      c.arc(p.size * 0.45, -p.size * 0.26, p.size * 0.13, 0, Math.PI * 2);
      c.fill();
      c.restore();
    });

    // 蝶身
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.ellipse(0, 0.1 * p.size, p.size * 0.09, p.size * 0.36, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawHeart(c, p) {
    const s = p.size * 0.5;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    const g = c.createLinearGradient(-s, -s, s, s);
    g.addColorStop(0, p.colorB);
    g.addColorStop(0.45, p.colorA);
    g.addColorStop(1, p.colorA);
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, s * 0.9);
    c.bezierCurveTo(-s * 1.35, s * 0.1, -s * 1.25, -s * 1.05, 0, -s * 0.35);
    c.bezierCurveTo(s * 1.25, -s * 1.05, s * 1.35, s * 0.1, 0, s * 0.9);
    c.fill();
    // 玻璃折射高光弧
    c.fillStyle = 'rgba(255, 255, 255, 0.72)';
    c.beginPath();
    c.ellipse(-s * 0.42, -s * 0.32, s * 0.2, s * 0.12, -0.6, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawIridBubble(c, p) {
    const r = p.size * 0.5;
    c.save();
    c.translate(p.x, p.y);
    // 柔透主体
    const g = c.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
    g.addColorStop(0.65, 'rgba(255, 214, 236, 0.16)');
    g.addColorStop(0.88, 'rgba(232, 121, 249, 0.28)');
    g.addColorStop(1, 'rgba(186, 230, 253, 0.45)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fill();

    // 虹彩折射边
    c.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    c.lineWidth = 1.3;
    c.stroke();

    // 底部粉金反光弧
    c.strokeStyle = 'rgba(255, 134, 188, 0.65)';
    c.lineWidth = 1.6;
    c.beginPath();
    c.arc(0, 0, r * 0.84, 0.35, 1.35);
    c.stroke();

    // 镜面弯月高光点
    c.fillStyle = 'rgba(255, 255, 255, 0.92)';
    c.beginPath();
    c.ellipse(-r * 0.35, -r * 0.35, r * 0.22, r * 0.11, -0.75, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawFeather(c, p) {
    const swayAngle = Math.sin(p.life * 0.055 + p.phase) * 0.45;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(swayAngle);
    const len = p.size;
    const g = c.createLinearGradient(0, -len * 0.6, 0, len * 0.6);
    g.addColorStop(0, p.colorB);
    g.addColorStop(0.55, p.colorA);
    g.addColorStop(1, 'rgba(255,255,255,0.2)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, -len * 0.6);
    c.bezierCurveTo(len * 0.42, -len * 0.2, len * 0.34, len * 0.38, 0, len * 0.56);
    c.bezierCurveTo(-len * 0.34, len * 0.38, -len * 0.42, -len * 0.2, 0, -len * 0.6);
    c.fill();
    // 羽毛中轴
    c.strokeStyle = 'rgba(255, 255, 255, 0.82)';
    c.lineWidth = 1.1;
    c.beginPath();
    c.moveTo(0, -len * 0.56);
    c.lineTo(0, len * 0.64);
    c.stroke();
    c.restore();
  }

  function drawSeed(c, p) {
    c.save();
    c.translate(p.x, p.y);
    const tilt = Math.sin(p.life * 0.05 + p.phase) * 0.35;
    c.rotate(tilt);
    // 柔光核
    c.fillStyle = 'rgba(254, 240, 138, 0.38)';
    c.beginPath();
    c.arc(0, p.size * 0.45, p.size * 0.32, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(0, p.size * 0.45, p.size * 0.13, 0, Math.PI * 2);
    c.fill();
    // 细杆 + 绒毛伞冠
    c.strokeStyle = p.color;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, p.size * 0.45);
    c.lineTo(0, -p.size * 0.1);
    for (let i = -3; i <= 3; i++) {
      const a = -Math.PI / 2 + i * 0.26;
      c.moveTo(0, -p.size * 0.1);
      c.lineTo(Math.cos(a) * p.size * 0.52, -p.size * 0.1 + Math.sin(a) * p.size * 0.52);
    }
    c.stroke();
    c.restore();
  }

  function drawMoon(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    if (p.glow) {
      c.fillStyle = 'rgba(254, 240, 138, 0.22)';
      c.beginPath();
      c.arc(0, 0, p.size * 0.92, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = p.color;
    c.beginPath();
    c.arc(0, 0, p.size * 0.55, 0.32, Math.PI * 1.75);
    c.arc(p.size * 0.22, -p.size * 0.08, p.size * 0.44, Math.PI * 1.68, 0.38, true);
    c.closePath();
    c.fill();
    c.restore();
  }

  /* =========================================================
     60fps 主渲染循环（空闲自动休眠）
     ========================================================= */
  function tick(now) {
    const dt = Math.min((now - lastTime) / 16.667, 2.2);
    lastTime = now;

    ctx.clearRect(0, 0, width, height);

    // 0. 氛围光晕幕
    if (auraWash) {
      auraWash.life += dt;
      if (auraWash.life >= auraWash.maxLife) {
        auraWash = null;
      } else {
        const p = auraWash.life / auraWash.maxLife;
        const a = p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8;
        ctx.save();
        ctx.globalAlpha = Math.max(0, a);
        const g = ctx.createRadialGradient(width * 0.5, height * 0.32, 20, width * 0.5, height * 0.35, Math.max(width, height) * 0.72);
        g.addColorStop(0, auraWash.colorA);
        g.addColorStop(0.55, auraWash.colorB);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }

    // 1. 极光丝绸带
    for (let i = ribbons.length - 1; i >= 0; i--) {
      const rb = ribbons[i];
      rb.life += dt;
      if (rb.life >= rb.maxLife) {
        ribbons.splice(i, 1);
        continue;
      }
      const p = rb.life / rb.maxLife;
      const alpha = p < 0.18 ? p / 0.18 : p > 0.72 ? (1 - p) / 0.28 : 1;
      rb.phase += rb.speed * dt;

      ctx.save();
      ctx.globalAlpha = alpha;
      const g = ctx.createLinearGradient(0, rb.yBase - rb.thick, 0, rb.yBase + rb.thick);
      g.addColorStop(0, rb.c2);
      g.addColorStop(0.5, rb.c1);
      g.addColorStop(1, rb.c2);
      ctx.strokeStyle = g;
      ctx.lineWidth = rb.thick;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let x = -20; x <= width + 20; x += 24) {
        const y = rb.yBase + Math.sin(x * rb.freq + rb.phase) * rb.amp + Math.cos(x * rb.freq * 0.6 - rb.phase * 0.7) * (rb.amp * 0.45);
        if (x === -20) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 2. 棱镜光束
    for (let i = beams.length - 1; i >= 0; i--) {
      const bm = beams[i];
      bm.life += dt;
      bm.x += bm.vx * dt;
      if (bm.life >= bm.maxLife) {
        beams.splice(i, 1);
        continue;
      }
      const p = bm.life / bm.maxLife;
      const alpha = p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(bm.x, height * 0.5);
      ctx.rotate(bm.angle);
      const g = ctx.createLinearGradient(-bm.w, 0, bm.w, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, bm.color);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(-bm.w, -height, bm.w * 2, height * 2);
      ctx.restore();
    }

    // 3. 魔法仙女棒路径
    for (let i = wandPaths.length - 1; i >= 0; i--) {
      const wp = wandPaths[i];
      wp.t += dt;
      if (wp.t >= wp.duration) {
        wandPaths.splice(i, 1);
        continue;
      }
      const u = wp.t / wp.duration;
      // 优美的双心/∞魔法轨迹
      const theta = u * Math.PI * 2;
      const wx = wp.cx + Math.sin(theta) * wp.rx;
      const wy = wp.cy + Math.sin(theta * 2) * wp.ry * 0.55 - Math.cos(theta) * 26;
      wp.trail.push({ x: wx, y: wy });
      if (wp.trail.length > 18) wp.trail.shift();

      // 绘制发光轨迹
      if (wp.trail.length > 1) {
        ctx.save();
        for (let j = 1; j < wp.trail.length; j++) {
          const frac = j / wp.trail.length;
          ctx.strokeStyle = `rgba(255, 255, 255, ${frac * 0.85})`;
          ctx.lineWidth = frac * 4.2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(wp.trail[j - 1].x, wp.trail[j - 1].y);
          ctx.lineTo(wp.trail[j].x, wp.trail[j].y);
          ctx.stroke();
        }
        drawStar(ctx, wx, wy, 12, wp.t * 0.25, '#ffffff');
        ctx.restore();
      }

      // 沿途迸射星芒火花
      const burst = wp.scale < 0.8 ? 2 : 3;
      for (let k = 0; k < burst; k++) {
        const ang = rand(0, Math.PI * 2);
        const spd = rand(1.2, 4.2);
        particles.push({
          kind: k === 0 ? 'star' : 'spark',
          x: wx,
          y: wy,
          px: wx,
          py: wy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd + 0.4,
          drag: 0.95,
          g: 0.055,
          size: k === 0 ? rand(4, 8.5) : rand(2, 3.2),
          rot: rand(0, Math.PI),
          vrot: rand(-0.1, 0.1),
          color: pick(['#fde68a', '#ffffff', '#ff85b8', '#fbcfe8']),
          twinkle: true,
          life: 0,
          maxLife: rand(34, 62)
        });
      }
    }

    // 4. 升空烟花火箭
    for (let i = rockets.length - 1; i >= 0; i--) {
      const rk = rockets[i];
      if (rk.delay > 0) {
        rk.delay -= dt;
        continue;
      }
      const dx = rk.tx - rk.x;
      const dy = rk.ty - rk.y;
      const dist = Math.hypot(dx, dy);
      if (dist < rk.speed * 1.35) {
        explodeFirework(rk.tx, rk.ty, rk.scale);
        rockets.splice(i, 1);
        continue;
      }
      rk.x += (dx / dist) * rk.speed * dt;
      rk.y += (dy / dist) * rk.speed * dt;
      rk.trail.push({ x: rk.x, y: rk.y });
      if (rk.trail.length > 10) rk.trail.shift();

      ctx.save();
      for (let j = 1; j < rk.trail.length; j++) {
        const f = j / rk.trail.length;
        ctx.strokeStyle = rk.color;
        ctx.globalAlpha = f * 0.85;
        ctx.lineWidth = f * 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(rk.trail[j - 1].x, rk.trail[j - 1].y);
        ctx.lineTo(rk.trail[j].x, rk.trail[j].y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(rk.x, rk.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. 涟漪光环
    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i];
      if (rg.delay && rg.delay > 0) {
        rg.delay -= dt;
        continue;
      }
      rg.r += (rg.maxR - rg.r) * 0.1 * dt + 1.15 * dt;
      rg.alpha *= Math.pow(0.925, dt);
      if (rg.alpha < 0.02 || rg.r >= rg.maxR) {
        rings.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = rg.alpha;
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = rg.lw;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 6. 主粒子群更新与绘制
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      if (p.delay && p.delay > 0) {
        p.delay -= dt;
        continue;
      }
      p.life += dt;
      if (p.life >= p.maxLife) {
        particles.splice(i, 1);
        continue;
      }

      const prog = p.life / p.maxLife;
      const fadeIn = prog < 0.12 ? prog / 0.12 : 1;
      const fadeOut = prog > 0.72 ? (1 - prog) / 0.28 : 1;
      const alpha = fadeIn * fadeOut;

      if (p.orbit) {
        p.angle += p.vAngle * dt;
        p.x = p.cx + Math.cos(p.angle) * p.radius;
        p.y = p.cy + Math.sin(p.angle) * (p.radius * 0.56);
        p.rot += (p.vrot || 0) * dt;
        ctx.globalAlpha = alpha;
        if (p.kind === 'moon') drawMoon(ctx, p);
        else drawStar(ctx, p.x, p.y, p.size, p.rot, p.color);
        continue;
      }

      if (p.kind === 'spark') {
        p.px = p.x;
        p.py = p.y;
        p.vx *= Math.pow(p.drag || 0.96, dt);
        p.vy = p.vy * Math.pow(p.drag || 0.96, dt) + (p.g || 0) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const tw = p.twinkle ? 0.55 + Math.abs(Math.sin(p.life * 0.45)) * 0.45 : 1;
        ctx.save();
        ctx.globalAlpha = alpha * tw;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.px, p.py);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'butterfly') {
        p.vx += Math.sin(p.life * 0.05 + p.swayPhase) * 0.08 * dt;
        p.x += p.vx * dt;
        p.y += (p.vy + Math.cos(p.life * 0.04 + p.swayPhase) * 0.45) * dt;
        // 蝴蝶飞行沿途偶尔洒落微小星尘
        if (Math.random() < 0.14 && particles.length < 300) {
          particles.push({
            kind: 'glowdot',
            x: p.x,
            y: p.y,
            vx: rand(-0.2, 0.2),
            vy: rand(0.1, 0.5),
            size: rand(2.2, 4.2),
            color: p.colorB,
            life: 0,
            maxLife: 28
          });
        }
        ctx.globalAlpha = alpha * 0.95;
        drawButterfly(ctx, p);
      } else if (p.kind === 'petal') {
        p.x += (p.vx + Math.sin(p.life * 0.055 + p.phase) * (p.sway || 1)) * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        ctx.globalAlpha = alpha * 0.94;
        drawPetal(ctx, p);
      } else if (p.kind === 'blossom') {
        p.x += (p.vx + Math.sin(p.life * 0.045 + p.phase) * (p.sway || 1)) * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        ctx.globalAlpha = alpha * 0.95;
        drawBlossom(ctx, p);
      } else if (p.kind === 'irid-bubble') {
        p.x += (p.vx + Math.sin(p.life * 0.05 + p.phase) * 0.7) * dt;
        p.y += p.vy * dt;
        // 气泡到达高处优雅破裂成星尘
        if (prog >= p.popAt) {
          addRing(p.x, p.y, p.size * 1.15, '#ffffff', 1.4);
          for (let s = 0; s < 4; s++) {
            const a = rand(0, Math.PI * 2);
            particles.push({
              kind: 'glowdot',
              x: p.x,
              y: p.y,
              vx: Math.cos(a) * 1.8,
              vy: Math.sin(a) * 1.8,
              size: 3.5,
              color: '#ffffff',
              life: 0,
              maxLife: 24
            });
          }
          particles.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = alpha * 0.92;
        drawIridBubble(ctx, p);
      } else if (p.kind === 'heart') {
        p.vx *= Math.pow(0.985, dt);
        p.vy += (p.g || 0) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        ctx.globalAlpha = alpha * 0.95;
        drawHeart(ctx, p);
      } else if (p.kind === 'meteor') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.save();
        ctx.globalAlpha = alpha;
        const tx = p.x - p.vx * 6.5;
        const ty = p.y - p.vy * 6.5;
        const grad = ctx.createLinearGradient(p.x, p.y, tx, ty);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.28, p.color);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        drawStar(ctx, p.x, p.y, 5.5, p.life * 0.15, '#ffffff');
        ctx.restore();
      } else if (p.kind === 'ribbon') {
        p.vx *= Math.pow(0.985, dt);
        p.vy += p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.cos(p.life * p.flipSpeed));
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.restore();
      } else if (p.kind === 'feather') {
        p.x += (p.vx + Math.sin(p.life * 0.045 + p.phase) * p.sway) * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = alpha * 0.92;
        drawFeather(ctx, p);
      } else if (p.kind === 'seed') {
        p.x += (p.vx + Math.sin(p.life * 0.04 + p.phase) * 0.7) * dt;
        p.y += (p.vy + Math.cos(p.life * 0.03 + p.phase) * 0.35) * dt;
        ctx.globalAlpha = alpha * 0.92;
        drawSeed(ctx, p);
      } else if (p.kind === 'nebula') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.size += 0.32 * dt;
        ctx.save();
        ctx.globalAlpha = alpha;
        const g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, p.size);
        g.addColorStop(0, p.color);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'diamond') {
        p.vx *= Math.pow(p.drag || 0.97, dt);
        p.vy *= Math.pow(p.drag || 0.97, dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += (p.vrot || 0) * dt;
        ctx.globalAlpha = alpha;
        drawDiamond(ctx, p.x, p.y, p.size, p.rot, p.color);
      } else if (p.kind === 'moon') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += (p.vrot || 0) * dt;
        ctx.globalAlpha = alpha;
        drawMoon(ctx, p);
      } else if (p.kind === 'star') {
        p.vx *= Math.pow(p.drag || 0.98, dt);
        p.vy += (p.g || 0) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += (p.vrot || 0) * dt;
        ctx.globalAlpha = alpha;
        drawStar(ctx, p.x, p.y, p.size, p.rot, p.color);
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.globalAlpha = 1;

    if (!isIdle()) {
      rafId = requestAnimationFrame(tick);
    } else {
      cancelAnimationFrame(rafId);
      rafId = null;
      ctx.clearRect(0, 0, width, height);
    }
  }

  /* =========================================================
     Web Audio 柔美音乐盒/水晶风铃音色（区分完成、每周、温柔安慰、满月）
     ========================================================= */
  let audioCtx = null;

  function playChime(variant) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const now = audioCtx.currentTime;
      const chords = {
        normal: [523.25, 659.25, 783.99, 1046.5],
        weekly: [587.33, 739.99, 880.0, 1174.66, 1318.51],
        rest: [392.0, 493.88, 587.33],
        milestone: [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.51, 1567.98]
      };
      const notes = chords[variant] || chords.normal;
      const step = variant === 'rest' ? 0.11 : 0.068;
      const dur = variant === 'milestone' ? 0.85 : variant === 'rest' ? 0.65 : 0.46;

      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = variant === 'rest' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * step);

        gain.gain.setValueAtTime(0.0001, now + idx * step);
        gain.gain.exponentialRampToValueAtTime(variant === 'rest' ? 0.04 : 0.06, now + idx * step + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * step + dur);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * step);
        osc.stop(now + idx * step + dur + 0.03);
      });
    } catch (_) {
      // 静默忽略浏览器自动播放策略限制
    }
  }

  window.XIAOYUE_FX = {
    spawn,
    startGrandCelebration,
    stopGrandCelebration,
    playChime
  };
})();
