// 太空随机事件：每次打开都不一样
// 背景（整段时间都在）：太阳、行星、月亮、星云、双星、黑洞、虫洞、脉冲星、外星母舰……
// 飞过（每隔一段时间一个）：卫星、流星雨、彗星、小行星、UFO、火箭、超新星、外星舰队、宇宙水母、彩虹彗星……
// 每样东西的方向、大小、距离、速度、颜色、路线都是随机的，加起来有上万种组合。
// 稀有度：普通 / 少见 / 罕见 / 传说（越稀有越少出现）

export function createSpace({ THREE, scene, camera, CAM_Z, FOV, NOISE_GLSL, SUN, TOON, getGlobe, onTag }) {
  const DEG = Math.PI / 180;
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const chance = (p) => Math.random() < p;
  function weighted(list) {
    const total = list.reduce((s, x) => s + x.w, 0);
    let r = Math.random() * total;
    for (const x of list) { if ((r -= x.w) <= 0) return x; }
    return list[list.length - 1];
  }

  // 只给这些太空物件用的光（地球用自己的着色，不受影响）
  const DEFAULT_SUN = SUN.clone();
  const light = new THREE.DirectionalLight(0xffffff, 2.4);
  light.position.copy(SUN).multiplyScalar(100);
  scene.add(light);
  scene.add(new THREE.AmbientLight(0x8090b0, 0.5));

  function visible(z) {
    const h = 2 * (CAM_Z - z) * Math.tan((FOV * DEG) / 2);
    return { h, w: h * camera.aspect };
  }
  // sx, sy：屏幕位置（-1 到 1）
  function at(sx, sy, z, out = new THREE.Vector3()) {
    const { h, w } = visible(z);
    return out.set((sx * w) / 2, (sy * h) / 2, z);
  }
  // 避开中间的地球，放在四周
  function edgeSpot(minR = 0.62, maxR = 0.95) {
    const a = rand(0, TAU);
    const r = rand(minR, maxR);
    return [Math.cos(a) * r, Math.sin(a) * r * 0.92];
  }

  const glowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.15, 'rgba(255,255,255,0.75)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.15)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  function glow(color, size, opacity = 1) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    s.scale.setScalar(size);
    return s;
  }
  const PLANE_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  function shaderPlane(size, frag, uniforms, { additive = true, w = 1, h = 1 } = {}) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uT: { value: 0 }, uA: { value: 1 }, ...uniforms },
      vertexShader: PLANE_VERT,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.scale.setScalar(size);
    return m;
  }
  function disposeTree(o) {
    o.traverse((x) => {
      x.geometry?.dispose?.();
      if (x.material) (Array.isArray(x.material) ? x.material : [x.material]).forEach((m) => m.dispose());
    });
  }
  const COLORS = {
    warm: [0xffd27a, 0xffb36b, 0xff8f6b],
    cool: [0x9fd0ff, 0x7fe0ff, 0xb9a6ff],
    neon: [0xff5fd2, 0x5fffe0, 0xa6ff5f, 0xffe45f, 0x7f9bff],
  };

  // 卡通版的可爱脸：眼睛、腮红、笑嘴，偶尔眨眼（f 是脸上的坐标，-1 到 1）
  const FACE_GLSL = /* glsl */ `
    vec3 kawaii(vec3 col, vec2 f, float blink) {
      float bl = smoothstep(0.16, 0.10, length(f - vec2(-0.46, -0.14))) + smoothstep(0.16, 0.10, length(f - vec2(0.46, -0.14)));
      col = mix(col, vec3(1.0, 0.45, 0.62), bl * 0.55);
      vec2 e1 = f - vec2(-0.27, 0.12); e1.y /= max(blink, 0.08);
      vec2 e2 = f - vec2(0.27, 0.12);  e2.y /= max(blink, 0.08);
      float eye = smoothstep(0.105, 0.09, length(e1)) + smoothstep(0.105, 0.09, length(e2));
      float r = length(f - vec2(0.0, 0.04));
      float smile = smoothstep(0.035, 0.018, abs(r - 0.21)) * step(f.y, -0.05) * step(abs(f.x), 0.15);
      col = mix(col, vec3(0.10, 0.07, 0.16), clamp(eye + smile, 0.0, 1.0));
      float hl = smoothstep(0.04, 0.025, length(f - vec2(-0.24, 0.16))) + smoothstep(0.04, 0.025, length(f - vec2(0.30, 0.16)));
      col = mix(col, vec3(1.0), hl * step(0.5, blink));
      return col;
    }`;
  const blinkAt = (t, seed) => (Math.sin(t * 0.7 + seed) > 0.985 ? 0.1 : 1);

  // ───────────── 背景物件 ─────────────
  const BACKDROPS = [
    { id: 'sun', name: '太阳', en: 'Sun', rarity: 'common', w: 26, make: makeSun },
    { id: 'gasGiant', name: '气态巨行星', en: 'Gas giant', rarity: 'common', w: 22, make: (o) => makePlanet({ ...o, kind: 0 }) },
    { id: 'moon', name: '月亮', en: 'Moon', rarity: 'common', w: 18, make: (o) => makePlanet({ ...o, kind: 1 }) },
    { id: 'ringed', name: '有光环的行星', en: 'Ringed planet', rarity: 'uncommon', w: 12, make: (o) => makePlanet({ ...o, kind: 0, ring: true }) },
    { id: 'nebula', name: '彩色星云', en: 'Nebula', rarity: 'uncommon', w: 12, make: makeNebula },
    { id: 'binary', name: '双星', en: 'Binary stars', rarity: 'uncommon', w: 8, make: makeBinary },
    { id: 'blackhole', name: '黑洞', en: 'Black hole', rarity: 'rare', w: 5, make: makeBlackHole },
    { id: 'wormhole', name: '虫洞', en: 'Wormhole', rarity: 'rare', w: 4, make: makeWormhole },
    { id: 'pulsar', name: '脉冲星', en: 'Pulsar', rarity: 'rare', w: 4, make: makePulsar },
    { id: 'mothership', name: '外星母舰', en: 'Alien mothership', rarity: 'legendary', w: 0.4, make: makeMothership },
  ];
  // ───────────── 飞过的东西 ─────────────
  const FLYBYS = [
    { id: 'satellite', name: '人造卫星', en: 'Satellite', rarity: 'common', w: 22, make: makeSatellite },
    { id: 'meteors', name: '流星雨', en: 'Meteor shower', rarity: 'common', w: 20, make: makeMeteorShower },
    { id: 'comet', name: '彗星', en: 'Comet', rarity: 'uncommon', w: 12, make: makeComet },
    { id: 'asteroid', name: '小行星', en: 'Asteroid', rarity: 'uncommon', w: 12, make: makeAsteroid },
    { id: 'ufo', name: 'UFO', en: 'UFO', rarity: 'uncommon', w: 11, make: makeUfo },
    { id: 'rocket', name: '火箭', en: 'Rocket', rarity: 'uncommon', w: 9, make: makeRocket },
    { id: 'supernova', name: '超新星爆炸', en: 'Supernova', rarity: 'rare', w: 4, make: makeSupernova },
    { id: 'fleet', name: '外星舰队', en: 'Alien fleet', rarity: 'rare', w: 3, make: makeFleet },
    { id: 'jellyfish', name: '宇宙水母', en: 'Space jellyfish', rarity: 'legendary', w: 0.3, make: makeJellyfish },
    { id: 'rainbowComet', name: '彩虹彗星', en: 'Rainbow comet', rarity: 'legendary', w: 0.25, make: (o) => makeComet({ ...o, rainbow: true }) },
  ];
  const RARITY_LABEL = { rare: '✨ 罕见', legendary: '🌟 传说级' };

  const live = []; // { obj, update(dt,t)->bool, def }
  let nextFly = rand(3, 6);

  function add(def, built) {
    scene.add(built.obj);
    live.push({ ...built, def });
    if (RARITY_LABEL[def.rarity]) onTag?.(def);
    return built;
  }

  // ══════════════ 背景 ══════════════
  function makeSun() {
    const tint = pick([
      { c: new THREE.Color(1.0, 0.86, 0.55), n: '黄色' },
      { c: new THREE.Color(1.0, 0.97, 0.92), n: '白色' },
      { c: new THREE.Color(0.62, 0.78, 1.0), n: '蓝色' },
      { c: new THREE.Color(1.0, 0.55, 0.35), n: '红巨星' },
    ]);
    const [sx, sy] = edgeSpot(0.7, 1.0);
    const z = -900;
    const { h } = visible(z);
    const size = h * rand(0.12, 0.3);
    const g = new THREE.Group();
    const corona = shaderPlane(size, /* glsl */ `
      uniform float uT; uniform float uA; uniform vec3 uC; uniform float uToon; uniform float uBlink; varying vec2 vUv;
      ${FACE_GLSL}
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p); float a = atan(p.y, p.x);
        if (uToon > 0.5) {
          // 卡通太阳：圆圆的脸 + 一圈三角形光芒
          float disc = smoothstep(0.30, 0.29, r);
          float ring = smoothstep(0.33, 0.32, r) - disc;
          float rays = step(r, 0.36 + 0.16 * pow(abs(cos(a * 5.0 + uT * 0.4)), 2.5)) * step(0.34, r);
          vec3 sunC = mix(vec3(1.0, 0.62, 0.12), vec3(1.0, 0.86, 0.25), smoothstep(-0.3, 0.3, p.y));
          vec3 col = sunC * disc + vec3(0.35, 0.18, 0.05) * ring + vec3(1.0, 0.78, 0.25) * rays;
          col = disc > 0.5 ? kawaii(col, p / 0.30, uBlink) : col;
          float glowT = exp(-r * 3.5) * 0.25;
          float al = clamp(disc + ring + rays + glowT, 0.0, 1.0) * uA;
          gl_FragColor = vec4(col + vec3(1.0, 0.8, 0.4) * glowT, al);
          return;
        }
        float core = smoothstep(0.13, 0.09, r);
        float glow = exp(-r * 7.0) * 1.3 + exp(-r * 2.4) * 0.32;
        float rays = pow(abs(sin(a * 7.0 + uT * 0.15)), 24.0) * exp(-r * 3.2) * 0.45
                   + pow(abs(sin(a * 12.0 - uT * 0.11 + 1.3)), 40.0) * exp(-r * 2.4) * 0.3;
        vec3 col = uC * (glow + rays) + vec3(1.0) * core;
        float al = clamp(core + glow + rays, 0.0, 1.0) * smoothstep(1.0, 0.8, r) * uA;
        gl_FragColor = vec4(col * al, al);
      }`, { uC: { value: tint.c }, uToon: TOON, uBlink: { value: 1 } });
    corona.material.blendSrc = THREE.OneFactor;
    corona.material.blendDst = THREE.OneMinusSrcAlphaFactor;
    g.add(corona);
    const sunSeed = rand(0, 10);
    at(sx, sy, z, g.position);
    // 镜头光晕：沿着太阳和画面中心的连线
    const flares = new THREE.Group();
    const ghosts = [];
    for (const [k, s, col, op] of [[0.45, 0.05, 0x9fc2ff, 0.18], [0.1, 0.03, 0xffe0a0, 0.2], [-0.25, 0.08, 0x7fffd0, 0.08], [-0.6, 0.04, 0xffffff, 0.12], [-0.95, 0.12, 0xa08cff, 0.06]]) {
      const sp = glow(col, 1, op);
      ghosts.push({ sp, k, s });
      flares.add(sp);
    }
    const fz = -20;
    const anchor = new THREE.Group();
    anchor.add(g, flares);
    // 让地球的光从这个太阳的方向来（但保持正面看得清）
    const dir = g.position.clone().normalize();
    SUN.copy(DEFAULT_SUN).lerp(dir, 0.35).normalize();
    light.position.copy(SUN).multiplyScalar(100);
    return {
      obj: anchor,
      variant: `${tint.n}`,
      update(dt, t) {
        corona.material.uniforms.uT.value = t;
        corona.material.uniforms.uBlink.value = blinkAt(t, sunSeed);
        // 卡通太阳要盖住后面的星星，写实的太阳是发光叠加
        corona.material.blending = TOON.value > 0.5 ? THREE.CustomBlending : THREE.AdditiveBlending;
        flares.visible = TOON.value < 0.5;
        const { h: fh } = visible(fz);
        for (const gh of ghosts) {
          at(sx * gh.k, sy * gh.k, fz, gh.sp.position);
          gh.sp.scale.setScalar(fh * gh.s);
        }
        return true;
      },
    };
  }

  const PLANET_FRAG = /* glsl */ `
    uniform vec3 uSunDir, uC1, uC2, uC3; uniform float uKind, uSeed, uToon, uFace, uBlink;
    varying vec3 vN; varying vec3 vP; varying vec3 vPosW; varying vec3 vNv;
    ${NOISE_GLSL}
    ${FACE_GLSL}
    void main(){
      vec3 n = normalize(vN); vec3 V = normalize(cameraPosition - vPosW); vec3 p = normalize(vP);
      vec3 albedo;
      if (uKind < 0.5) {
        float w = fbm(p * vec3(2.0, 7.0, 2.0) + uSeed);
        float b = sin(p.y * 13.0 + w * 4.5 + uSeed) * 0.5 + 0.5;
        float b2 = sin(p.y * 33.0 + w * 7.0) * 0.5 + 0.5;
        albedo = mix(mix(uC1, uC2, b), uC3, b2 * 0.35);
        float storm = smoothstep(0.12, 0.0, length(p - normalize(vec3(0.55, -0.28, 0.78))));
        albedo = mix(albedo, uC3 * 1.15, storm * 0.8);
      } else {
        float hgt = fbm(p * 3.5 + uSeed);
        float cr = 0.0;
        for (int i = 0; i < 3; i++) cr += smoothstep(0.58, 0.78, fbm(p * (6.0 + float(i) * 6.0) + uSeed + float(i) * 7.0));
        albedo = mix(uC1, uC2, hgt) * (1.0 - 0.2 * cr);
      }
      float ndl = dot(n, uSunDir);
      vec3 col = albedo * (0.015 + 1.15 * smoothstep(-0.05, 0.7, ndl));
      float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
      col += uC2 * rim * 0.4 * smoothstep(-0.2, 0.5, ndl) * (1.0 - uKind * 0.8);
      if (uToon > 0.5) {
        // 卡通：颜色鲜艳、两三块明暗、深色描边，有的还有一张可爱的脸
        vec3 a2 = clamp(mix(vec3(dot(albedo, vec3(0.33))), albedo, 1.6) * 1.25, 0.0, 1.0);
        a2 = floor(a2 * 5.0 + 0.5) / 5.0;
        float band = ndl > 0.35 ? 1.0 : ndl > -0.1 ? 0.75 : 0.5;
        col = a2 * band;
        if (uFace > 0.5) col = kawaii(col, normalize(vNv).xy / 0.62, uBlink);
        col = mix(col, vec3(0.11, 0.08, 0.25), step(dot(n, V), 0.2));
      }
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }`;
  const PLANET_VERT = /* glsl */ `
    varying vec3 vN; varying vec3 vP; varying vec3 vPosW; varying vec3 vNv;
    void main(){ vP = position; vNv = normalize(normalMatrix * normal); vN = normalize(mat3(modelMatrix) * normal); vec4 wp = modelMatrix * vec4(position, 1.0); vPosW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
  const GAS_PALETTES = [
    ['#c9a27a', '#f1dcc0', '#9a5a3a', '土黄'], ['#6c8fd6', '#cfe0ff', '#3a4f9a', '冰蓝'],
    ['#d36d8f', '#ffd1e0', '#7a2f55', '粉红'], ['#6fbf9a', '#d8ffe9', '#2f6b55', '翠绿'],
    ['#b48ae0', '#efe0ff', '#5a3a8a', '紫色'], ['#e0a14f', '#ffe7b8', '#8a4a1a', '橙金'],
  ];
  const ROCK_PALETTES = [['#8a8a8a', '#d0cfcc', '#555', '灰色'], ['#9a6b4f', '#e0b38a', '#5a3a2a', '红褐'], ['#7f8fa0', '#dfe8f0', '#4a5560', '冰冷']];
  function makePlanet({ kind, ring = false }) {
    const pal = pick(kind === 0 ? GAS_PALETTES : ROCK_PALETTES);
    const [sx, sy] = edgeSpot(0.6, 0.95);
    const z = rand(-320, -140);
    const { h } = visible(z);
    const radius = h * (kind === 0 ? rand(0.045, 0.11) : rand(0.025, 0.06)) * (ring ? 0.65 : 1);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: SUN }, uC1: { value: new THREE.Color(pal[0]) }, uC2: { value: new THREE.Color(pal[1]) },
        uC3: { value: new THREE.Color(pal[2]) }, uKind: { value: kind }, uSeed: { value: rand(0, 50) },
        uToon: TOON, uFace: { value: chance(0.7) ? 1 : 0 }, uBlink: { value: 1 },
      },
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
    });
    const g = new THREE.Group();
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 64, 48), mat);
    sphere.rotation.z = rand(-0.4, 0.4);
    g.add(sphere);
    if (ring) {
      const inR = radius * 1.35;
      const outR = radius * rand(2.0, 2.6);
      const rmat = new THREE.ShaderMaterial({
        uniforms: { uIn: { value: inR }, uOut: { value: outR }, uC: { value: new THREE.Color(pal[1]) }, uSeed: { value: rand(0, 10) } },
        vertexShader: /* glsl */ `varying float vR; void main(){ vR = length(position.xy); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uIn, uOut, uSeed; uniform vec3 uC; varying float vR;
          void main(){
            float t = (vR - uIn) / (uOut - uIn);
            float bands = 0.5 + 0.25 * sin(t * 70.0 + uSeed) + 0.25 * sin(t * 23.0 + 1.0 + uSeed);
            float gap = 1.0 - 0.8 * exp(-pow((t - 0.62) / 0.03, 2.0));
            float a = smoothstep(0.0, 0.04, t) * smoothstep(1.0, 0.9, t) * (0.25 + 0.55 * bands) * gap;
            gl_FragColor = vec4(uC * (0.55 + 0.5 * bands), a * 0.85);
            #include <colorspace_fragment>
          }`,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      const rm = new THREE.Mesh(new THREE.RingGeometry(inR, outR, 128, 1), rmat);
      rm.rotation.x = rand(1.1, 1.4);
      rm.rotation.y = rand(-0.4, 0.4);
      g.add(rm);
    }
    at(sx, sy, z, g.position);
    const spin = rand(0.02, 0.08);
    const drift = new THREE.Vector2(rand(-1, 1), rand(-1, 1)).multiplyScalar(0.0015);
    let px = sx;
    let py = sy;
    return {
      obj: g,
      variant: pal[3],
      update(dt, t) {
        mat.uniforms.uBlink.value = blinkAt(t, spin * 100);
        sphere.rotation.y += dt * spin;
        px += drift.x * dt;
        py += drift.y * dt;
        at(px, py, z, g.position);
        return true;
      },
    };
  }

  function makeNebula() {
    const c1 = new THREE.Color(pick(COLORS.neon));
    const c2 = new THREE.Color(pick(COLORS.cool));
    const [sx, sy] = edgeSpot(0.4, 0.9);
    const z = -600;
    const { h } = visible(z);
    const m = shaderPlane(h * rand(0.5, 0.9), /* glsl */ `
      uniform float uT; uniform float uA; uniform vec3 uC1, uC2; uniform float uSeed; varying vec2 vUv;
      ${NOISE_GLSL}
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p);
        vec3 q = vec3(p * 2.2, uSeed + uT * 0.01);
        float n = fbm(q + fbm(q * 1.7) * 1.4);
        float m = smoothstep(0.42, 0.85, n) * smoothstep(1.0, 0.25, r);
        vec3 col = mix(uC1, uC2, smoothstep(0.4, 0.8, fbm(q * 2.3 + 4.0))) * m * 0.35;
        gl_FragColor = vec4(col * uA, m * 0.35 * uA);
      }`, { uC1: { value: c1 }, uC2: { value: c2 }, uSeed: { value: rand(0, 40) } });
    at(sx, sy, z, m.position);
    m.rotation.z = rand(0, TAU);
    return { obj: m, update(dt, t) { m.material.uniforms.uT.value = t; return true; } };
  }

  function makeBinary() {
    const g = new THREE.Group();
    const [sx, sy] = edgeSpot(0.6, 0.95);
    const z = -500;
    const { h } = visible(z);
    const sep = h * rand(0.025, 0.05);
    const a = glow(pick([0xffe2b0, 0xbfe0ff, 0xffffff]), h * 0.05, 1);
    const b = glow(pick([0xff9a6b, 0x9fb8ff, 0xfff0d0]), h * 0.035, 1);
    g.add(a, b);
    at(sx, sy, z, g.position);
    const speed = rand(0.4, 1.2);
    const tilt = rand(0.2, 0.5);
    return {
      obj: g,
      update(dt, t) {
        const ang = t * speed;
        a.position.set(Math.cos(ang) * sep * 0.4, Math.sin(ang) * sep * 0.4 * tilt, 0);
        b.position.set(-Math.cos(ang) * sep, -Math.sin(ang) * sep * tilt, 0);
        return true;
      },
    };
  }

  function makeBlackHole() {
    const [sx, sy] = edgeSpot(0.55, 0.85);
    const z = -280;
    const { h } = visible(z);
    const hot = pick([[1.0, 0.55, 0.2], [1.0, 0.75, 0.45], [0.6, 0.75, 1.0]]);
    const m = shaderPlane(h * rand(0.28, 0.48), /* glsl */ `
      uniform float uT; uniform float uA; uniform vec3 uHot; uniform float uTilt; varying vec2 vUv;
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p);
        float rd = length(vec2(p.x, p.y / uTilt));
        float ang = atan(p.y / uTilt, p.x);
        float disk = smoothstep(0.30, 0.36, rd) * smoothstep(0.98, 0.5, rd);
        float swirl = 0.55 + 0.45 * sin(ang * 5.0 - uT * 1.8 + rd * 22.0) * sin(ang * 3.0 + uT * 0.7 + rd * 9.0);
        float doppler = 1.0 + 0.7 * p.x;
        vec3 dcol = mix(uHot, vec3(1.0, 0.96, 0.88), smoothstep(0.75, 0.32, rd)) * swirl * doppler;
        // 被弯曲到上方的光环
        float lens = exp(-pow((r - 0.31) / 0.022, 2.0)) * 1.4 + exp(-pow((r - 0.36) / 0.06, 2.0)) * 0.35;
        float hole = smoothstep(0.255, 0.27, r);
        float front = step(p.y, 0.0);
        float d = disk * (front + (1.0 - front) * hole);
        vec3 col = dcol * d * 1.3 + uHot * lens * hole + vec3(1.0, 0.9, 0.75) * lens * 0.4 * hole;
        float glowOut = exp(-r * 3.0) * 0.18 * hole;
        col += uHot * glowOut;
        float lum = clamp(max(max(col.r, col.g), col.b), 0.0, 1.0);
        float alpha = max(1.0 - hole, lum) * smoothstep(1.0, 0.85, r);
        gl_FragColor = vec4(col * uA, alpha * uA);
      }`, { uHot: { value: new THREE.Vector3(...hot) }, uTilt: { value: rand(0.22, 0.38) } }, { additive: false });
    at(sx, sy, z, m.position);
    m.rotation.z = rand(-0.5, 0.5);
    return { obj: m, update(dt, t) { m.material.uniforms.uT.value = t; return true; } };
  }

  function makeWormhole() {
    const [sx, sy] = edgeSpot(0.55, 0.85);
    const z = -260;
    const { h } = visible(z);
    const c1 = new THREE.Color(pick([0x8a5cff, 0x2fd6ff, 0xff6b3d, 0x3dff9e]));
    const c2 = new THREE.Color(pick([0xffffff, 0xff7fe0, 0x7fffff]));
    const dirn = chance(0.5) ? 1 : -1;
    const m = shaderPlane(h * rand(0.22, 0.42), /* glsl */ `
      uniform float uT; uniform float uA; uniform vec3 uC1, uC2; uniform float uDir; varying vec2 vUv;
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p); float a = atan(p.y, p.x);
        float tun = 1.0 / (r + 0.08);
        float s1 = 0.5 + 0.5 * sin(a * 6.0 + tun * 2.2 * uDir - uT * 3.0);
        float s2 = 0.5 + 0.5 * sin(a * 3.0 - tun * 1.1 * uDir + uT * 1.7);
        float body = smoothstep(1.0, 0.35, r);
        vec3 col = mix(uC1, uC2, s1 * s2) * body * (0.35 + 0.9 * s1);
        col += vec3(1.0) * exp(-r * 9.0) * 1.2;
        float ring = exp(-pow((r - 0.62) / 0.06, 2.0)) * (0.5 + 0.5 * s2);
        col += uC2 * ring * 0.6;
        float al = clamp(max(max(col.r, col.g), col.b), 0.0, 1.0) * smoothstep(1.0, 0.85, r);
        gl_FragColor = vec4(col * uA, al * uA);
      }`, { uC1: { value: c1 }, uC2: { value: c2 }, uDir: { value: dirn } });
    at(sx, sy, z, m.position);
    m.scale.y *= rand(0.7, 1.0);
    m.rotation.z = rand(0, TAU);
    return { obj: m, update(dt, t) { m.material.uniforms.uT.value = t; return true; } };
  }

  function makePulsar() {
    const [sx, sy] = edgeSpot(0.6, 0.9);
    const z = -450;
    const { h } = visible(z);
    const g = new THREE.Group();
    const core = glow(0xdff0ff, h * 0.04, 1);
    g.add(core);
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uA: { value: 1 } },
      vertexShader: PLANE_VERT,
      fragmentShader: /* glsl */ `uniform float uA; varying vec2 vUv;
        void main(){ float x = abs(vUv.x - 0.5) * 2.0; float a = exp(-pow((vUv.y - 0.5) * 9.0, 2.0) * (1.0 + x * 3.0)) * (1.0 - x); gl_FragColor = vec4(vec3(0.7, 0.85, 1.0) * a * uA, a * uA); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(h * 0.3, h * 0.035), beamMat);
    g.add(beam);
    at(sx, sy, z, g.position);
    const speed = rand(1.5, 4.0);
    return {
      obj: g,
      update(dt, t) {
        beam.rotation.z = t * speed;
        const pulse = 0.6 + 0.4 * Math.pow(Math.abs(Math.sin(t * speed)), 8);
        core.material.opacity = pulse;
        beamMat.uniforms.uA.value = 0.2 + 0.5 * Math.pow(Math.abs(Math.cos(t * speed * 0.5)), 2);
        return true;
      },
    };
  }

  function ufoMesh(scale = 1, hue = null) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(1, 40, 20),
      new THREE.MeshPhongMaterial({ color: 0x9aa3b5, specular: 0xffffff, shininess: 90 }),
    );
    body.scale.set(1, 0.2, 1);
    g.add(body);
    const domeCol = hue ?? pick([0x7fe8ff, 0x9fff9f, 0xff9ff0, 0xfff07f]);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 32, 16, 0, TAU, 0, Math.PI / 2),
      new THREE.MeshPhongMaterial({ color: domeCol, emissive: domeCol, emissiveIntensity: 0.6, transparent: true, opacity: 0.75, shininess: 120 }),
    );
    dome.position.y = 0.1;
    g.add(dome);
    const lights = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      const l = glow(pick([0xff5050, 0x50ff80, 0x5090ff, 0xffd050]), 0.35, 1);
      l.position.set(Math.cos(a) * 0.95, -0.02, Math.sin(a) * 0.95);
      lights.push(l);
      g.add(l);
    }
    const under = glow(domeCol, 1.6, 0.5);
    under.position.y = -0.25;
    g.add(under);
    g.scale.setScalar(scale);
    g.rotation.x = 0.25;
    return {
      g,
      tick(t) {
        lights.forEach((l, i) => { l.material.opacity = 0.3 + 0.7 * (Math.sin(t * 8 + i * 1.2) > 0 ? 1 : 0.2); });
        g.rotation.y = t * 1.6;
      },
    };
  }

  function makeMothership() {
    const [sx, sy] = edgeSpot(0.55, 0.8);
    const z = -220;
    const { h } = visible(z);
    const u = ufoMesh(h * rand(0.1, 0.16), 0xb07fff);
    at(sx, sy, z, u.g.position);
    const beam = glow(0xb07fff, h * 0.25, 0.25);
    beam.position.y = -h * 0.06;
    const g = new THREE.Group();
    g.add(u.g);
    u.g.position.set(0, 0, 0);
    g.add(beam);
    at(sx, sy, z, g.position);
    let py = sy;
    return {
      obj: g,
      update(dt, t) {
        u.tick(t * 0.3);
        at(sx + Math.sin(t * 0.2) * 0.02, py + Math.sin(t * 0.5) * 0.01, z, g.position);
        beam.material.opacity = 0.15 + 0.1 * Math.sin(t * 2);
        return true;
      },
    };
  }

  // ══════════════ 飞过 ══════════════
  // 随机路线：从画面外进来、穿过、再出去
  function crossPath(depthZ) {
    const ang = rand(0, TAU);
    const d = new THREE.Vector2(Math.cos(ang), Math.sin(ang));
    const perp = new THREE.Vector2(-d.y, d.x).multiplyScalar(rand(-0.6, 0.6));
    const from = perp.clone().addScaledVector(d, -1.35);
    const to = perp.clone().addScaledVector(d, 1.35);
    return { from, to, d, z: depthZ };
  }
  const SPEEDS = [{ k: 0.6, n: '慢' }, { k: 1, n: '中' }, { k: 1.7, n: '快' }];
  const DEPTHS = [
    { n: '近处（从地球前面飞过）', z: () => rand(2.5, 5), front: true },
    { n: '中间', z: () => rand(-40, -15) },
    { n: '远处', z: () => rand(-200, -80) },
  ];

  function makeSatellite() {
    const glb = getGlobe();
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 0.7, 0.7), new THREE.MeshPhongMaterial({ color: 0xd8b35a, specular: 0xffffff, shininess: 70 }));
    g.add(body);
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.04, 0.9), new THREE.MeshPhongMaterial({ color: 0x1a3a8a, specular: 0x88aaff, shininess: 100 }));
      p.position.x = s * 1.7;
      g.add(p);
    }
    const blink = glow(0xff4040, 0.9, 1);
    blink.position.y = 0.5;
    g.add(blink);
    const size = glb.r * rand(0.012, 0.022);
    g.scale.setScalar(size);
    const R = glb.r * rand(1.12, 1.35);
    const inc = rand(-1.1, 1.1);
    const node = rand(0, TAU);
    const period = rand(10, 22) / pick(SPEEDS).k;
    const dir = chance(0.5) ? 1 : -1;
    let t0 = 0;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(inc, node, 0));
    const v = new THREE.Vector3();
    return {
      obj: g,
      update(dt, t) {
        t0 += dt;
        const ang = (t0 / period) * TAU * dir;
        const gl = getGlobe();
        v.set(Math.cos(ang) * R, 0, Math.sin(ang) * R).applyQuaternion(q).add(gl.pos);
        g.position.copy(v);
        g.rotation.y += dt * 0.4;
        g.rotation.z += dt * 0.2;
        blink.material.opacity = Math.sin(t * 6) > 0.6 ? 1 : 0.05;
        return t0 < period * 1.02;
      },
    };
  }

  const meteorFrag = /* glsl */ `
    varying vec2 vUv; uniform float uT; uniform float uA; uniform vec3 uC;
    void main(){
      float x = vUv.x;
      float w = pow(max(1.0 - abs(vUv.y - 0.5) * 2.0, 0.0), 2.5);
      float tail = smoothstep(uT - 0.6, uT, x) * step(x, uT);
      float head = exp(-pow((x - uT) * 40.0, 2.0)) * w;
      float a = (tail * tail * w * 0.9 + head * 1.6) * uA;
      gl_FragColor = vec4(uC * a, a);
    }`;
  function makeMeteorShower() {
    const g = new THREE.Group();
    const n = (rand(5, 15)) | 0;
    const baseAng = rand(0, TAU);
    const z = -900;
    const color = new THREE.Color(pick([0xdbeaff, 0xfff1d6, 0xc8ffe8, 0xffd0f0]));
    const ms = [];
    for (let i = 0; i < n; i++) {
      const m = shaderPlane(1, meteorFrag, { uC: { value: color } });
      m.material.uniforms.uA.value = 0;
      g.add(m);
      ms.push({ m, delay: rand(0, 4), dur: rand(0.7, 1.4) });
    }
    let t0 = 0;
    const placed = new Set();
    return {
      obj: g,
      update(dt) {
        t0 += dt;
        let alive = false;
        for (const it of ms) {
          const tt = (t0 - it.delay) / it.dur;
          if (tt < 0) { alive = true; continue; }
          if (!placed.has(it)) {
            placed.add(it);
            const { h } = visible(z);
            const L = h * rand(0.12, 0.28);
            const ang = baseAng + rand(-0.12, 0.12);
            const [sx, sy] = [rand(-0.9, 0.9), rand(-0.9, 0.9)];
            it.m.scale.set(L, L * 0.02, 1);
            it.m.rotation.z = ang;
            at(sx, sy, z, it.m.position);
          }
          if (tt <= 1) {
            alive = true;
            it.m.material.uniforms.uT.value = tt * 1.25;
            it.m.material.uniforms.uA.value = Math.sin(Math.min(tt, 1) * Math.PI) * 0.9;
          } else it.m.material.uniforms.uA.value = 0;
        }
        return alive;
      },
    };
  }

  function makeComet({ rainbow = false } = {}) {
    const depth = pick(DEPTHS.slice(1));
    const z = depth.z() * 3;
    const path = crossPath(z);
    const speed = pick(SPEEDS);
    const dur = rand(14, 22) / speed.k;
    const { h } = visible(z);
    const head = glow(rainbow ? 0xffffff : pick([0xcfefff, 0xe8fff4, 0xfff6e0]), h * 0.05, 1);
    const tailLen = h * rand(0.25, 0.5);
    const tail = shaderPlane(1, /* glsl */ `
      uniform float uT; uniform float uA; uniform float uRainbow; varying vec2 vUv;
      vec3 hue(float h){ return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
      void main(){
        float x = vUv.x; float y = (vUv.y - 0.5) * 2.0;
        float width = mix(0.08, 1.0, 1.0 - x);
        float body = exp(-pow(y / width, 2.0) * 3.0) * pow(x, 1.6);
        float streak = 0.6 + 0.4 * sin(y * 30.0 + uT * 2.0 + x * 8.0);
        vec3 col = mix(vec3(0.6, 0.85, 1.0), vec3(1.0), x);
        if (uRainbow > 0.5) col = mix(hue(fract(y * 0.5 + x * 0.8 + uT * 0.2)), vec3(1.0), x * 0.5);
        float a = body * streak * uA;
        gl_FragColor = vec4(col * a, a);
      }`, { uRainbow: { value: rainbow ? 1 : 0 } }, { w: 1, h: 1 });
    tail.scale.set(tailLen, tailLen * 0.22, 1);
    const g = new THREE.Group();
    g.add(tail, head);
    let t0 = 0;
    const p = new THREE.Vector2();
    const ang = Math.atan2(path.d.y, path.d.x);
    tail.rotation.z = ang;
    tail.position.set(-Math.cos(ang) * tailLen * 0.5, -Math.sin(ang) * tailLen * 0.5, 0);
    return {
      obj: g,
      update(dt, t) {
        t0 += dt;
        const k = t0 / dur;
        p.lerpVectors(path.from, path.to, k);
        at(p.x, p.y, z, g.position);
        tail.material.uniforms.uT.value = t;
        const fade = Math.min(1, k * 6, (1 - k) * 6);
        tail.material.uniforms.uA.value = fade;
        head.material.opacity = fade;
        return k < 1;
      },
    };
  }

  function makeAsteroid() {
    const geo = new THREE.IcosahedronGeometry(1, 3);
    const pos = geo.attributes.position;
    const v = new THREE.Vector3();
    const seed = rand(0, 100);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = Math.sin(v.x * 3 + seed) * Math.sin(v.y * 4 + seed * 0.7) * Math.sin(v.z * 3.5 + seed * 1.3);
      v.multiplyScalar(1 + n * 0.28 + (Math.random() - 0.5) * 0.06);
      v.x *= 1.3;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    const rock = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ color: pick([0x7a6a5a, 0x6a6a70, 0x8a7050]), flatShading: true, shininess: 6 }));
    const depth = pick(DEPTHS);
    const z = depth.z();
    const path = crossPath(z);
    const { h } = visible(z);
    rock.scale.setScalar(h * (depth.front ? rand(0.02, 0.045) : rand(0.015, 0.04)));
    const speed = pick(SPEEDS);
    const dur = rand(9, 16) / speed.k;
    const spin = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(1.2);
    let t0 = 0;
    const p = new THREE.Vector2();
    return {
      obj: rock,
      update(dt) {
        t0 += dt;
        const k = t0 / dur;
        p.lerpVectors(path.from, path.to, k);
        at(p.x, p.y, z, rock.position);
        rock.rotation.x += spin.x * dt;
        rock.rotation.y += spin.y * dt;
        rock.rotation.z += spin.z * dt;
        return k < 1;
      },
    };
  }

  const UFO_MOVES = ['straight', 'zigzag', 'swoop', 'hover'];
  function makeUfo(opts = {}) {
    const depth = opts.depth ?? pick(DEPTHS);
    const z = opts.z ?? depth.z();
    const path = opts.path ?? crossPath(z);
    const move = opts.move ?? pick(UFO_MOVES);
    const speed = opts.speed ?? pick(SPEEDS);
    const { h } = visible(z);
    const u = ufoMesh(h * (depth.front ? rand(0.025, 0.04) : rand(0.02, 0.05)), opts.hue);
    const dur = (move === 'hover' ? rand(9, 13) : rand(6, 11)) / speed.k;
    const perp = new THREE.Vector2(-path.d.y, path.d.x);
    const offset = opts.offset ?? new THREE.Vector2();
    let t0 = 0;
    const p = new THREE.Vector2();
    return {
      obj: u.g,
      update(dt, t) {
        t0 += dt;
        let k = t0 / dur;
        if (move === 'hover') {
          // 飞进来，停一下，然后嗖一声飞走
          k = k < 0.35 ? (k / 0.35) * 0.45 : k < 0.65 ? 0.45 + Math.sin((k - 0.35) * 20) * 0.003 : 0.45 + Math.pow((k - 0.65) / 0.35, 2.2) * 0.6;
        }
        p.lerpVectors(path.from, path.to, k).add(offset);
        if (move === 'zigzag') p.addScaledVector(perp, Math.sin(t0 * 4) * 0.08);
        if (move === 'swoop') p.addScaledVector(perp, Math.sin(k * Math.PI) * 0.35);
        p.y += Math.sin(t0 * 3) * 0.01;
        at(p.x, p.y, z, u.g.position);
        u.tick(t);
        return t0 < dur;
      },
    };
  }

  function makeFleet() {
    const depth = pick(DEPTHS.slice(1));
    const z = depth.z();
    const path = crossPath(z);
    const speed = pick(SPEEDS);
    const n = (rand(3, 6)) | 0;
    const hue = pick([0x7fe8ff, 0x9fff9f, 0xff9ff0]);
    const g = new THREE.Group();
    const subs = [];
    const back = new THREE.Vector2(-path.d.x, -path.d.y);
    const side = new THREE.Vector2(-path.d.y, path.d.x);
    for (let i = 0; i < n; i++) {
      const row = Math.ceil(i / 2);
      const s = i === 0 ? 0 : i % 2 ? 1 : -1;
      const offset = back.clone().multiplyScalar(row * 0.09).addScaledVector(side, s * row * 0.07);
      const u = makeUfo({ depth, z, path, move: 'straight', speed, hue, offset });
      g.add(u.obj);
      subs.push(u);
    }
    return { obj: g, update(dt, t) { let alive = false; for (const s of subs) alive = s.update(dt, t) || alive; return alive; } };
  }

  function makeRocket() {
    const g = new THREE.Group();
    const white = new THREE.MeshPhongMaterial({ color: 0xf2f2f2, shininess: 60 });
    const red = new THREE.MeshPhongMaterial({ color: pick([0xd8322a, 0x2a6ad8, 0x222222]), shininess: 60 });
    const bodyM = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 2, 24), white);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.7, 24), red);
    nose.position.y = 1.35;
    g.add(bodyM, nose);
    for (let i = 0; i < 3; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.6, 0.45), red);
      const a = (i / 3) * TAU;
      fin.position.set(Math.cos(a) * 0.3, -0.8, Math.sin(a) * 0.3);
      fin.rotation.y = -a;
      g.add(fin);
    }
    const flame = glow(0xffa040, 1.4, 1);
    flame.position.y = -1.4;
    const flame2 = glow(0xffffff, 0.6, 1);
    flame2.position.y = -1.2;
    g.add(flame, flame2);
    const depth = pick(DEPTHS);
    const z = depth.z();
    const path = crossPath(z);
    const { h } = visible(z);
    g.scale.setScalar(h * (depth.front ? 0.018 : rand(0.012, 0.025)));
    const speed = pick(SPEEDS);
    const dur = rand(6, 11) / speed.k;
    const ang = Math.atan2(path.d.y, path.d.x);
    g.rotation.z = ang - Math.PI / 2;
    // 烟
    const smoke = [];
    const smokeG = new THREE.Group();
    for (let i = 0; i < 40; i++) {
      const s = glow(0xbfc8d8, 1, 0);
      smokeG.add(s);
      smoke.push({ s, life: 0 });
    }
    const root = new THREE.Group();
    root.add(g, smokeG);
    let t0 = 0;
    let si = 0;
    let acc = 0;
    const p = new THREE.Vector2();
    return {
      obj: root,
      update(dt, t) {
        t0 += dt;
        const k = t0 / dur;
        p.lerpVectors(path.from, path.to, k);
        at(p.x, p.y, z, g.position);
        flame.scale.setScalar(g.scale.x * (1.2 + Math.random() * 0.6));
        flame2.scale.setScalar(g.scale.x * 0.6);
        acc += dt;
        if (acc > 0.05) {
          acc = 0;
          const it = smoke[si++ % smoke.length];
          it.life = 1;
          it.s.position.copy(g.position).add(new THREE.Vector3(-Math.cos(ang), -Math.sin(ang), 0).multiplyScalar(g.scale.x * 1.6));
        }
        for (const it of smoke) {
          it.life = Math.max(0, it.life - dt * 0.6);
          it.s.material.opacity = it.life * 0.12;
          it.s.scale.setScalar(g.scale.x * (1 + (1 - it.life) * 4));
        }
        return k < 1.05;
      },
    };
  }

  function makeSupernova() {
    const [sx, sy] = edgeSpot(0.5, 0.9);
    const z = -700;
    const { h } = visible(z);
    const col = new THREE.Color(pick([0xbfe0ff, 0xffd0a0, 0xffb0e0]));
    const flash = glow(0xffffff, h * 0.02, 1);
    const shell = shaderPlane(h * 0.4, /* glsl */ `
      uniform float uT; uniform float uA; uniform vec3 uC; varying vec2 vUv;
      void main(){ vec2 p = vUv * 2.0 - 1.0; float r = length(p);
        float ring = exp(-pow((r - uT) / (0.05 + uT * 0.12), 2.0));
        float a = ring * uA * smoothstep(1.0, 0.9, r);
        gl_FragColor = vec4(uC * a, a); }`, { uC: { value: col } });
    const g = new THREE.Group();
    g.add(shell, flash);
    at(sx, sy, z, g.position);
    let t0 = 0;
    const dur = 9;
    return {
      obj: g,
      update(dt) {
        t0 += dt;
        const k = t0 / dur;
        const burst = Math.exp(-Math.pow((t0 - 0.6) / 0.35, 2));
        flash.scale.setScalar(h * (0.02 + burst * 0.18 + k * 0.03));
        flash.material.opacity = Math.max(burst, 0.8 * (1 - k));
        shell.material.uniforms.uT.value = Math.min(0.95, k * 1.1);
        shell.material.uniforms.uA.value = (1 - k) * 0.9;
        return k < 1;
      },
    };
  }

  function makeJellyfish() {
    const z = rand(-30, -12);
    const path = crossPath(z);
    path.from.multiplyScalar(0.9);
    path.to.multiplyScalar(0.9);
    const { h } = visible(z);
    const size = h * rand(0.07, 0.11);
    const c1 = new THREE.Color(pick([0xff7fd8, 0x7fd8ff, 0xb08cff]));
    const g = new THREE.Group();
    const domeMat = new THREE.ShaderMaterial({
      uniforms: { uC: { value: c1 }, uT: { value: 0 } },
      vertexShader: /* glsl */ `varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `uniform vec3 uC; uniform float uT; varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.0); float veins = 0.5 + 0.5 * sin(atan(vP.z, vP.x) * 10.0 + uT);
          float a = (f * 0.9 + 0.12) * (0.7 + 0.3 * veins); gl_FragColor = vec4(uC * a + vec3(1.0) * f * 0.3, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20, 0, TAU, 0, Math.PI * 0.55), domeMat);
    g.add(dome);
    const tentacles = [];
    for (let i = 0; i < 9; i++) {
      const pts = new Float32Array(24 * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: c1, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending }));
      const a = (i / 9) * TAU;
      tentacles.push({ line, pts, a, r: rand(0.3, 0.8), len: rand(2.2, 3.6), ph: rand(0, TAU) });
      g.add(line);
    }
    const core = glow(c1, 1.6, 0.6);
    core.position.y = 0.2;
    g.add(core);
    g.scale.setScalar(size);
    const dur = rand(28, 40);
    let t0 = 0;
    const p = new THREE.Vector2();
    return {
      obj: g,
      update(dt, t) {
        t0 += dt;
        const k = t0 / dur;
        p.lerpVectors(path.from, path.to, k);
        const pulse = Math.sin(t * 1.6);
        at(p.x, p.y + Math.sin(t * 0.8) * 0.03, z, g.position);
        dome.scale.set(1 + pulse * 0.08, 1 - pulse * 0.1, 1 + pulse * 0.08);
        domeMat.uniforms.uT.value = t;
        for (const tn of tentacles) {
          for (let j = 0; j < 24; j++) {
            const s = j / 23;
            const sway = Math.sin(t * 1.8 - s * 5 + tn.ph) * 0.35 * s;
            tn.pts[j * 3] = Math.cos(tn.a) * tn.r * (1 - s * 0.3) + sway;
            tn.pts[j * 3 + 1] = -s * tn.len;
            tn.pts[j * 3 + 2] = Math.sin(tn.a) * tn.r * (1 - s * 0.3) + Math.cos(t * 1.3 - s * 4 + tn.ph) * 0.2 * s;
          }
          tn.line.geometry.attributes.position.needsUpdate = true;
        }
        g.rotation.z = Math.sin(t * 0.5) * 0.15;
        return k < 1;
      },
    };
  }

  // ───────────── 开场：随机挑这次的天空 ─────────────
  const sessionBackdrops = [];
  {
    const r = Math.random();
    const n = r < 0.05 ? 0 : r < 0.62 ? 1 : 2;
    const used = new Set();
    for (let i = 0; i < n; i++) {
      let def;
      for (let k = 0; k < 10; k++) { def = weighted(BACKDROPS); if (!used.has(def.id)) break; }
      used.add(def.id);
      sessionBackdrops.push(add(def, def.make({})));
    }
  }

  function spawn(id) {
    const def = [...BACKDROPS, ...FLYBYS].find((d) => d.id === id) || weighted(FLYBYS);
    return add(def, def.make({}));
  }

  let fade = 1;
  return {
    BACKDROPS,
    FLYBYS,
    spawn,
    list: () => live.map((x) => `${x.def.name}${x.variant ? `（${x.variant}）` : ''}`),
    update(dt, t, zoomT) {
      // 放大看国家时，太空的东西慢慢隐藏，也不放新的
      fade += ((zoomT > 0.2 ? 0 : 1) - fade) * Math.min(1, dt * 3);
      if (zoomT < 0.2) {
        nextFly -= dt;
        if (nextFly <= 0) {
          spawn();
          nextFly = rand(8, 24);
        }
      }
      for (let i = live.length - 1; i >= 0; i--) {
        const it = live[i];
        it.obj.visible = fade > 0.02;
        const keep = it.update(dt, t);
        if (!keep) {
          scene.remove(it.obj);
          disposeTree(it.obj);
          live.splice(i, 1);
        }
      }
    },
  };
}
