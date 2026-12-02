// 飞进国家后，显示这个国家的城市
// · 有照片的城市一定显示名字，旁边有照片数
// · 其他城市按重要程度（首都、人口）挑；越放大，显示的名字越多；字不会叠在一起
// · 没显示名字的城市是小点，光标靠近才显示名字
// · 中文界面用中文名，英文界面用英文名
// 资料：Natural Earth 1:10m populated places（公开资料，整理在 data/places.json）

export function createCities({ THREE, earthSpin, camera, latLonToLocal, isToon, getLang, places, getGlobe }) {
  const group = new THREE.Group();
  earthSpin.add(group);
  let shown = null; // { country, counts, items, dotTex }
  let laidOut = false;
  let opacity = 0;
  let zoomFactor = 1; // 1 = 刚飞进来；越大表示放得越大
  let lastLayout = 0;

  const toCity = (x) => ({ id: `${x[6]}:${x[0]}`, en: x[0], zh: x[1], lon: x[2], lat: x[3], pop: x[4], cap: x[5] });

  function citiesOf(c, counts) {
    const a3 = c.info.a3;
    let list = places.cities.filter((x) => x[6] === a3);
    if (!list.length) list = places.cities.filter((x) => x[7] === a3);
    list = list.map(toCity);
    list.sort((a, b) => (b.cap === 2) - (a.cap === 2) || b.pop - a.pop); // 首都最先，其他按人口
    const top = list.slice(0, 600);
    for (const city of list.slice(600)) if (counts.get(city.id)) top.push(city);
    return top;
  }

  const nameOf = (city) => (getLang() === 'zh' ? city.zh || city.en : city.en);
  const FONT = (toon, px, bold) => `${bold ? 700 : 600} ${px}px ${toon ? '"Fredoka", ' : ''}-apple-system, "PingFang SC", "Helvetica Neue", sans-serif`;
  const measCtx = document.createElement('canvas').getContext('2d');

  // 先只量好大小；真正的图等到要显示名字时才画（几百个城市也不会卡）
  function makeItem(city, count, dotTex) {
    const toon = isToon();
    const big = city.cap === 2;
    const has = count > 0;
    const fontPx = big || has ? 15 : city.cap === 1 ? 13 : 12;
    const text = has ? `${nameOf(city)}  📷 ${count}` : nameOf(city);
    measCtx.font = FONT(toon, fontPx, big || has);
    const tw = Math.ceil(measCtx.measureText(text).width);
    const dot = big || has ? 16 : 11;
    const padX = toon ? 9 : has ? 9 : 4;
    const W = dot + 6 + tw + padX * 2 + 4;
    const H = fontPx + (toon || has ? 14 : 10);
    const mat = new THREE.SpriteMaterial({ map: dotTex.tex, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false, opacity: 0 });
    const sp = new THREE.Sprite(mat);
    sp.renderOrder = 6;
    const local = latLonToLocal(city.lon, city.lat, 1.0012);
    sp.position.copy(local);
    return { sprite: sp, local, city, has, big, toon, text, fontPx, w: W, h: H, ax: dot / 2 + 2, dot, padX, d: dotTex.size, tex: {}, mode: 'hidden', alpha: 0, sx: -999, sy: -999, facing: false };
  }

  function labelTexture(it, side) {
    if (it.tex[side]) return it.tex[side];
    const { toon, big, has, text, fontPx, w: W, h: H, dot, padX } = it;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(W * dpr);
    cv.height = Math.ceil(H * dpr);
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    g.font = FONT(toon, fontPx, big || has);
    g.textBaseline = 'middle';
    const cy = H / 2;
    const right = side === 'R';
    const dotX = right ? it.ax : W - it.ax;
    const x0 = right ? dot + 2 : 2;
    const pw = W - dot - 4;
    if (toon) {
      // 卡通：白色圆角小牌子（有照片的是粉色）
      const r = H / 2;
      g.fillStyle = 'rgba(70, 30, 120, 0.35)';
      roundRect(g, x0 + 1, 2.5, pw, H - 3, r);
      g.fill();
      g.fillStyle = has ? '#ffe3f3' : '#fff';
      roundRect(g, x0, 1, pw, H - 4, r);
      g.fill();
      g.fillStyle = '#5a2d8c';
      g.fillText(text, x0 + padX, cy - 1);
    } else if (has) {
      // 写实、有照片：磨砂玻璃小牌子
      const r = H / 2;
      g.fillStyle = 'rgba(20, 30, 55, 0.55)';
      roundRect(g, x0, 1, pw, H - 2, r);
      g.fill();
      g.strokeStyle = 'rgba(190, 225, 255, 0.7)';
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = '#fff';
      g.fillText(text, x0 + padX, cy);
    } else {
      // 写实：白字带阴影
      g.shadowColor = 'rgba(0,0,0,0.85)';
      g.shadowBlur = 4;
      g.fillStyle = big ? '#ffffff' : 'rgba(255,255,255,0.92)';
      g.fillText(text, right ? dot + 4 + padX : padX + 2, cy);
      g.shadowBlur = 0;
    }
    drawDot(g, dotX, cy, toon, big, has);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    it.tex[side] = t;
    return t;
  }

  function drawDot(g, x, y, toon, big, has) {
    if (toon) {
      if (big) { g.fillStyle = '#ffcf3f'; star(g, x, y, 7.5); g.strokeStyle = '#7a4a00'; g.lineWidth = 1.2; g.stroke(); }
      else { g.fillStyle = has ? '#ff4fae' : '#ff7ac6'; g.beginPath(); g.arc(x, y, has ? 5.5 : 4, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
      return;
    }
    if (big || has) {
      g.strokeStyle = has ? 'rgba(160,220,255,1)' : 'rgba(255,255,255,0.95)';
      g.lineWidth = 1.6;
      g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.stroke();
    }
    const grd = g.createRadialGradient(x, y, 0, x, y, 6.5);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.45, has ? 'rgba(170,225,255,0.95)' : 'rgba(200,230,255,0.9)');
    grd.addColorStop(1, 'rgba(150,200,255,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, 6.5, 0, Math.PI * 2); g.fill();
  }

  // 小点（所有城市共用一张图）
  function makeDotTexture() {
    const toon = isToon();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const D = 18;
    const dc = document.createElement('canvas');
    dc.width = dc.height = Math.ceil(D * dpr);
    const dg = dc.getContext('2d');
    dg.scale(dpr, dpr);
    if (toon) {
      dg.fillStyle = '#ff7ac6'; dg.beginPath(); dg.arc(D / 2, D / 2, 3.5, 0, Math.PI * 2); dg.fill();
      dg.strokeStyle = '#fff'; dg.lineWidth = 1.8; dg.stroke();
    } else {
      const grd = dg.createRadialGradient(D / 2, D / 2, 0, D / 2, D / 2, 5);
      grd.addColorStop(0, 'rgba(255,255,255,0.95)');
      grd.addColorStop(0.5, 'rgba(200,230,255,0.7)');
      grd.addColorStop(1, 'rgba(150,200,255,0)');
      dg.fillStyle = grd; dg.beginPath(); dg.arc(D / 2, D / 2, 5, 0, Math.PI * 2); dg.fill();
    }
    const tex = new THREE.CanvasTexture(dc);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { tex, size: D };
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function star(g, x, y, r) {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
  }

  function clear() {
    if (!shown) return;
    for (const it of shown.items) {
      group.remove(it.sprite);
      it.tex.R?.dispose();
      it.tex.L?.dispose();
      it.sprite.material.dispose();
    }
    shown.dotTex.tex.dispose();
    shown = null;
    laidOut = false;
  }

  function build(country, counts) {
    clear();
    const dotTex = makeDotTexture();
    const items = citiesOf(country, counts).map((city) => makeItem(city, counts.get(city.id) || 0, dotTex));
    items.forEach((it) => { it.sprite.visible = false; group.add(it.sprite); });
    shown = { country, counts, items, dotTex };
    laidOut = false;
  }

  function show(country, counts = new Map()) {
    opacity = 0;
    zoomFactor = 1;
    build(country, counts);
  }

  function hide() {
    if (!shown) return;
    shown.hiding = true;
    const old = shown;
    setTimeout(() => { if (shown === old) clear(); }, 700);
  }

  const v = new THREE.Vector3();
  const wp = new THREE.Vector3();
  const toCam = new THREE.Vector3();
  let k = 1; // 屏幕像素 → sprite 大小
  let hoverItem = null;

  function setMode(it, mode, side = 'R') {
    it.mode = mode;
    if (mode === 'label') {
      it.sprite.material.map = labelTexture(it, side);
      it.sprite.center.set(side === 'R' ? it.ax / it.w : 1 - it.ax / it.w, 0.5);
      it.sprite.scale.set(it.w * k, it.h * k, 1);
      it.side = side;
    } else if (mode === 'dot') {
      it.sprite.material.map = shown.dotTex.tex;
      it.sprite.center.set(0.5, 0.5);
      it.sprite.scale.set(it.d * k, it.d * k, 1);
    }
  }

  function labelRect(it, side) {
    const x = side === 'R' ? it.sx - it.ax : it.sx - (it.w - it.ax);
    const y = it.sy - it.h / 2;
    return { x: x - 3, y: y - 2, w: it.w + 6, h: it.h + 4 };
  }
  function onScreen(r) {
    return r.x > 4 && r.y > 60 && r.x + r.w < innerWidth - 4 && r.y + r.h < innerHeight - 50;
  }

  // 算每个城市在屏幕上的位置，还有它是不是在地球朝向我们这一面
  function project() {
    const P11 = camera.projectionMatrix.elements[5];
    group.updateWorldMatrix(true, false);
    const parentScale = new THREE.Vector3().setFromMatrixScale(group.matrixWorld).x; // 地球放大了多少，要除回来
    k = 2 / P11 / parentScale / innerHeight;
    const gl = getGlobe();
    for (const it of shown.items) {
      wp.copy(it.local).applyMatrix4(group.matrixWorld);
      toCam.copy(camera.position).sub(wp);
      it.facing = v.copy(wp).sub(gl.pos).dot(toCam) > 0;
      v.copy(wp).project(camera);
      it.sx = ((v.x + 1) / 2) * innerWidth;
      it.sy = ((1 - v.y) / 2) * innerHeight;
      it.inView = it.facing && v.z < 1 && it.sx > 8 && it.sx < innerWidth - 8 && it.sy > 60 && it.sy < innerHeight - 50;
    }
  }

  function layout() {
    project();
    const placed = [];
    let labels = 0;
    // 能显示几个名字：刚飞进来 6 个，越放大越多
    const budget = Math.round(Math.min(40, 6 * Math.pow(zoomFactor, 0.85)) * (innerWidth < 600 ? 0.6 : 1));
    // 小点也一样：放大越多，显示越多（不然大国家会满满都是点）
    const dotBudget = Math.round(Math.min(600, 45 * Math.pow(zoomFactor, 1.3)));
    shown.items.forEach((it, i) => { it.rank = i; });
    hoverItem = null;
    const order = [...shown.items].sort((a, b) => b.has - a.has); // 有照片的先放
    for (const it of order) {
      it.primary = false;
      if (it.inView && (it.has || labels < budget)) {
        for (const side of ['R', 'L']) {
          const r = labelRect(it, side);
          const hit = placed.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y);
          // 有照片的城市一定要显示名字（左右都挤的话就叠在左边）
          if (onScreen(r) && (!hit || (it.has && side === 'L'))) {
            setMode(it, 'label', side);
            it.primary = true;
            placed.push(r);
            if (!it.has) labels++;
            break;
          }
        }
        if (it.primary) continue;
      }
      if (it.inView && it.rank < dotBudget) setMode(it, 'dot');
      else it.mode = 'hidden';
    }
    laidOut = true;
    lastLayout = performance.now();
  }

  // 光标靠近哪个小点，就显示那个城市的名字
  function nearest(px, py, maxD) {
    let best = null;
    let bestD = maxD;
    for (const it of shown.items) {
      if (it.mode === 'hidden' || !it.inView) continue;
      if (it.mode === 'label') {
        const r = labelRect(it, it.side || 'R');
        if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return it;
      }
      const d = Math.hypot(it.sx - px, it.sy - py);
      if (d < bestD) { bestD = d; best = it; }
    }
    return best;
  }
  function updateHover(px, py) {
    let best = null;
    if (px !== undefined) {
      best = nearest(px, py, 28);
      if (best?.primary) best = null;
    }
    if (best === hoverItem) return;
    if (hoverItem && !hoverItem.primary && hoverItem.inView) setMode(hoverItem, 'dot');
    hoverItem = best;
    if (best) setMode(best, 'label', onScreen(labelRect(best, 'R')) ? 'R' : 'L');
  }

  return {
    show,
    hide,
    // 换风格 / 换语言 / 照片数改变时重画
    restyle(counts) {
      if (!shown || shown.hiding) return;
      build(shown.country, counts || shown.counts);
    },
    relayout() { laidOut = false; },
    setZoom(f) { zoomFactor = f; },
    // 点到哪个城市（名字或小点）
    pick(px, py) {
      if (!shown || shown.hiding || !laidOut) return null;
      const it = nearest(px, py, 22);
      return it ? it.city : null;
    },
    update(dt, zoomT, pointer, moving) {
      if (!shown) return;
      const ready = !shown.hiding && zoomT > 0.97;
      if (ready) {
        const now = performance.now();
        if (!laidOut || (moving && now - lastLayout > 220)) layout();
        else if (moving) {
          // 移动中：只更新位置，名字的取舍稍后再算
          project();
          for (const it of shown.items) {
            if (!it.inView && it.mode !== 'hidden') it.mode = 'hidden';
            else if (it.mode === 'label') it.sprite.scale.set(it.w * k, it.h * k, 1);
            else if (it.mode === 'dot') it.sprite.scale.set(it.d * k, it.d * k, 1);
          }
        }
        updateHover(pointer?.x, pointer?.y);
      }
      if (!moving && ready && performance.now() - lastLayout > 300 && shown.dirty) { shown.dirty = false; layout(); }
      if (moving) shown.dirty = true;
      const target = ready ? 1 : 0;
      opacity += (target - opacity) * Math.min(1, dt * 4);
      for (const it of shown.items) {
        const want = it.mode === 'hidden' ? 0 : it.mode === 'dot' ? 0.85 : 1;
        it.alpha += (want - it.alpha) * Math.min(1, dt * 10);
        it.sprite.material.opacity = it.alpha * opacity;
        it.sprite.visible = it.alpha * opacity > 0.01; // 看不见的就不画（几百个城市才不会卡）
      }
    },
    count: () => shown?.items.filter((i) => i.mode === 'label').length || 0,
    dots: () => shown?.items.filter((i) => i.mode === 'dot').length || 0,
  };
}
