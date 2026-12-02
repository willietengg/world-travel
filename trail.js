// 鼠标 / 手指 / 手势光标经过的地方，拖出一道流星的光
// 写实版：白蓝色彗星光 + 小火花；卡通版：彩虹拖尾 + 小星星
export function createTrail({ isToon }) {
  const canvas = document.createElement('canvas');
  canvas.id = 'trail';
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '5' });
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let dpr = 1;
  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
  }
  resize();
  addEventListener('resize', resize);

  // 预先画好一颗柔和的光点，之后一直盖章用（比实时模糊快很多）
  function makeGlow(stops) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [o, col] of stops) grd.addColorStop(o, col);
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    return c;
  }
  const glowBlue = makeGlow([[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(200,230,255,0.85)'], [0.5, 'rgba(110,170,255,0.22)'], [1, 'rgba(80,140,255,0)']]);
  const glowWhite = makeGlow([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]);
  // 卡通版用的彩色光点（按色相预先画 12 个）
  const glowHue = Array.from({ length: 12 }, (_, i) => {
    const h = i * 30;
    return makeGlow([[0, 'rgba(255,255,255,1)'], [0.2, `hsla(${h},100%,80%,0.9)`], [0.55, `hsla(${h},100%,70%,0.25)`], [1, `hsla(${h},100%,70%,0)`]]);
  });

  const LIFE = 0.42; // 拖尾多久消失（秒）
  const pts = []; // { x, y, t }
  const sparks = []; // { x, y, vx, vy, life, max, size, hue, star }
  let hueBase = 0;
  let lastAdd = null;

  function add(x, y) {
    const t = performance.now() / 1000;
    if (lastAdd) {
      const dx = x - lastAdd.x;
      const dy = y - lastAdd.y;
      const d = Math.hypot(dx, dy);
      if (d < 1.5) return;
      // 移动很快时补点，拖尾才连续
      const steps = Math.min(30, Math.floor(d / 6));
      for (let i = 1; i <= steps; i++) {
        const k = i / (steps + 1);
        pts.push({ x: lastAdd.x + dx * k, y: lastAdd.y + dy * k, t: lastAdd.t + (t - lastAdd.t) * k });
      }
      // 掉下来的小火花 / 小星星：移动越快掉越多
      const n = Math.min(4, Math.floor(d / 14) + (Math.random() < 0.5 ? 1 : 0));
      for (let i = 0; i < n; i++) {
        const back = Math.random();
        sparks.push({
          x: x - dx * back,
          y: y - dy * back,
          vx: -dx * 0.6 + (Math.random() - 0.5) * 60,
          vy: -dy * 0.6 + (Math.random() - 0.5) * 60 + 20,
          life: 0,
          max: 0.5 + Math.random() * 0.6,
          size: 2 + Math.random() * 3.5,
          hue: (hueBase + Math.random() * 60) % 360,
          rot: Math.random() * Math.PI,
        });
      }
    }
    pts.push({ x, y, t });
    lastAdd = { x, y, t };
    if (pts.length > 400) pts.splice(0, pts.length - 400);
    if (sparks.length > 220) sparks.splice(0, sparks.length - 220);
  }

  function star(x, y, r, rot) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r;
      const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  }

  let last = performance.now();
  function frame(nowMs) {
    const dt = Math.min(0.05, (nowMs - last) / 1000);
    last = nowMs;
    const now = nowMs / 1000;
    const toon = isToon();
    hueBase = (hueBase + dt * 120) % 360;

    while (pts.length && now - pts[0].t > LIFE) pts.shift();
    if (!pts.length) lastAdd = null;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalCompositeOperation = 'lighter';

    // 拖尾：越旧越细越淡
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const k = 1 - (now - p.t) / LIFE; // 1 = 刚经过, 0 = 快消失
      if (k <= 0) continue;
      const pos = (i + 1) / n; // 越靠近鼠标越大
      const size = (6 + 26 * pos) * (0.35 + 0.65 * k);
      ctx.globalAlpha = Math.min(1, k * k * 0.9);
      const img = toon ? glowHue[Math.floor(((hueBase + i * 4) % 360) / 30)] : glowBlue;
      ctx.drawImage(img, p.x - size / 2, p.y - size / 2, size, size);
    }
    // 流星头
    if (n) {
      const h = pts[n - 1];
      const k = 1 - (now - h.t) / LIFE;
      ctx.globalAlpha = Math.max(0, k);
      const s = 34 + Math.sin(now * 20) * 3;
      ctx.drawImage(toon ? glowHue[Math.floor(hueBase / 30)] : glowBlue, h.x - s / 2, h.y - s / 2, s, s);
      ctx.drawImage(glowWhite, h.x - 7, h.y - 7, 14, 14);
    }

    // 小火花 / 小星星
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life += dt;
      if (s.life > s.max) { sparks.splice(i, 1); continue; }
      s.vx *= 0.94;
      s.vy = s.vy * 0.94 + 30 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const k = 1 - s.life / s.max;
      ctx.globalAlpha = k;
      if (toon) {
        ctx.fillStyle = `hsl(${s.hue}, 100%, 78%)`;
        star(s.x, s.y, s.size * (0.6 + 0.6 * k), s.rot + s.life * 3);
      } else {
        const sz = s.size * 2.2 * k + 1;
        ctx.drawImage(glowBlue, s.x - sz / 2, s.y - sz / 2, sz, sz);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return { add };
}
