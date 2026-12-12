// World Travel — 写实半粒地球 + 银河星空 + 按国家存照片 + 手势控制
import * as THREE from 'three';
import { geoEquirectangular, geoPath, geoContains, geoBounds, geoCentroid, geoArea, geoCircle } from 'd3-geo';
import { feature } from 'topojson-client';
import { createSpace } from './space.js?v=7';
import { createTrail } from './trail.js?v=1';
import { createCities } from './cities.js?v=13';
import { t, getLang, setLang, applyI18n } from './i18n.js?v=8';
import { initFootprint } from './footprint.js?v=4';

// Mac app 版会在载入前设定 window.WT_APP：用 app 里面的本地文件；手势和摄像头先关掉
const APP = window.WT_APP || null;
const GESTURES = !APP || !!APP.gestures;
// 在 Mac app 里：照片和视频存在 app 里，用 fp('命令') 跟 app 说话（会回一个 Promise）
const fp = APP && window.webkit?.messageHandlers?.fp ? (cmd, args = {}) => window.webkit.messageHandlers.fp.postMessage({ cmd, ...args }) : null;
const NATIVE = !!fp;
const IMG = APP ? './vendor/' : 'https://cdn.jsdelivr.net/npm/three-globe@2.31.1/example/';
const ATLAS = APP ? './vendor/countries-110m.json' : 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/';
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const HAND_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DEG = Math.PI / 180;
const TOON = { value: 0 }; // 1 = 卡通版
const IS_MOBILE = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;
const TAU = Math.PI * 2;

// ───────────────────────── 照片存储（IndexedDB，存在这台电脑的浏览器里） ─────────────────────────
// Mac app：照片记录在 app 里（原文件在 media/，预览图在 thumbs/）
function nativeStore(all) {
  const s = {
    all,
    add(recs) { s.all.push(...recs); },
    async list(country) { return s.all.filter((r) => r.country === country); },
    async remove(id) { return s.removeMany([id]); },
    async removeMany(ids) {
      await fp('remove', { ids });
      const gone = new Set(ids);
      s.all = s.all.filter((r) => !gone.has(r.id));
    },
    async update(ids, patch) {
      await fp('update', { ids, patch });
      const want = new Set(ids);
      for (const r of s.all) if (want.has(r.id)) Object.assign(r, patch);
    },
    async counts() {
      const m = new Map();
      for (const r of s.all) if (r.country) m.set(r.country, (m.get(r.country) || 0) + 1);
      return m;
    },
  };
  return s;
}
const store = NATIVE ? nativeStore(await fp('list')) : await (async () => {
  let db = null;
  try {
    db = await new Promise((res, rej) => {
      const r = indexedDB.open('world-travel', 1);
      r.onupgradeneeded = () => {
        const s = r.result.createObjectStore('photos', { keyPath: 'id', autoIncrement: true });
        s.createIndex('country', 'country');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  } catch (e) {
    console.warn('IndexedDB 不可用，照片只会暂存到关掉页面为止', e);
  }
  const mem = [];
  let memId = 1;
  const os = (mode) => db.transaction('photos', mode).objectStore('photos');
  const wait = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    async add(rec) {
      if (!db) { mem.push({ ...rec, id: memId++ }); return; }
      return wait(os('readwrite').add(rec));
    },
    async list(country) {
      if (!db) return mem.filter((r) => r.country === country);
      return wait(os('readonly').index('country').getAll(country));
    },
    async remove(id) {
      if (!db) { const i = mem.findIndex((r) => r.id === id); if (i >= 0) mem.splice(i, 1); return; }
      return wait(os('readwrite').delete(id));
    },
    async counts() {
      const m = new Map();
      if (!db) { for (const r of mem) m.set(r.country, (m.get(r.country) || 0) + 1); return m; }
      return new Promise((res, rej) => {
        const r = os('readonly').index('country').openKeyCursor();
        r.onsuccess = () => {
          const c = r.result;
          if (c) { m.set(c.key, (m.get(c.key) || 0) + 1); c.continue(); } else res(m);
        };
        r.onerror = () => rej(r.error);
      });
    },
  };
})();

// ───────────────────────── 国家边界 ─────────────────────────
// 有很多块地的国家（例如马来西亚、美国），用最大那块来定中心和范围
function mainPolygon(f) {
  if (f.geometry?.type !== 'MultiPolygon') return f;
  let best = null;
  let bestArea = -1;
  for (const coords of f.geometry.coordinates) {
    const poly = { type: 'Polygon', coordinates: coords };
    const a = geoArea(poly);
    if (a > bestArea) { bestArea = a; best = poly; }
  }
  return best;
}

const topo = await fetch(ATLAS).then((r) => r.json());
const countries = feature(topo, topo.objects.countries).features
  .map((f) => {
    const main = mainPolygon(f);
    return {
      key: String(f.id ?? f.properties.name),
      name: f.properties.name,
      f,
      bounds: geoBounds(f),
      mainBounds: geoBounds(main),
      centroid: geoCentroid(main),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name));
// 放大时看的范围：国家不大就整个国家一起看（例如马来西亚东西两边），太大或跨日期变更线就只看主要那块
for (const c of countries) {
  const [[w, s], [e, n]] = c.bounds;
  const ok = w <= e && e - w <= 50 && n - s <= 50;
  c.viewBounds = ok ? c.bounds : c.mainBounds;
  const [[vw, vs], [ve, vn]] = c.viewBounds;
  c.viewCenter = ok ? [(vw + ve) / 2, (vs + vn) / 2] : c.centroid;
}
// 中英文地名（Natural Earth，存在 data/places.json）
const places = await fetch('data/places.json?v=3').then((r) => r.json());
for (const c of countries) {
  c.info = places.countries[c.key] || places.countries['name:' + c.name] || { en: c.name, zh: c.name, a3: '' };
}
// 小国家和地区（世界地图上太小没有画，例如新加坡、马尔代夫、澳门）：用首都附近一个小圆圈代替
const extra = await fetch('data/extra-countries.json?v=1').then((r) => r.json());
for (const x of extra.countries) {
  const f = { type: 'Feature', id: 'x:' + x.a3, properties: { name: x.en }, geometry: geoCircle().center([x.lon, x.lat]).radius(0.3)() };
  const b = geoBounds(f);
  countries.push({ key: 'x:' + x.a3, name: x.en, f, small: true, bounds: b, mainBounds: b, viewBounds: b,
    centroid: [x.lon, x.lat], viewCenter: [x.lon, x.lat], info: { en: x.en, zh: x.zh, a3: x.a3 } });
}
countries.sort((a, b) => a.name.localeCompare(b.name));
const cname = (c) => (c ? (getLang() === 'zh' ? c.info.zh : c.info.en) : '');
const byKey = new Map(countries.map((c) => [c.key, c]));

function countryAt(lon, lat) {
  for (const c of countries) if (c.small && geoContains(c.f, [lon, lat])) return c; // 小国家先看（例如香港在中国旁边）
  for (const c of countries) {
    if (c.small) continue;
    const [[w, s], [e, n]] = c.bounds;
    if (lat < s - 0.5 || lat > n + 0.5) continue;
    const inLon = w <= e ? lon >= w - 0.5 && lon <= e + 0.5 : lon >= w - 0.5 || lon <= e + 0.5;
    if (inLon && geoContains(c.f, [lon, lat])) return c;
  }
  return null;
}

let counts = new Map();
let fpUI = null; // Footprint 的新功能（去过的国家、整理、分享），开始时才设定

// ───────────────────────── 场景 ─────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x000000, 1);
$('#scene').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const FOV = 32;
const CAM_Z = 10;
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.5, 4000);
camera.position.set(0, 0, CAM_Z);

// 太阳方向（世界坐标）：从左上前方照过来，右边能看到一点晨昏线
const SUN = new THREE.Vector3(-0.62, 0.42, 0.66).normalize();

const loader = new THREE.TextureLoader();
loader.setCrossOrigin('anonymous');
const maxAniso = renderer.capabilities.getMaxAnisotropy();
function tex(url, color = true, onLoad) {
  const t = loader.load(url, onLoad);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

// ───────────────────────── 星空：程序生成的银河 + 真实亮度分布的星星 ─────────────────────────
const NOISE_GLSL = /* glsl */ `
  vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
  vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
  vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
  float snoise(vec3 v){
    const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
    vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
    vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
    vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
    i=mod289(i);
    vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
    float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
    vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
    vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
    vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
    vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
    vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
    vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
    vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
    p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
    vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
    return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
  }
  float fbm(vec3 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*snoise(p); p*=2.03; a*=0.5; } return s*0.5+0.5; }
`;

// 银河所在的平面：从画面左下斜到右上，银河中心在左边
const GAL_C = new THREE.Vector3(-0.36, -0.2, -1).normalize();
const GAL_N = new THREE.Vector3().crossVectors(GAL_C, new THREE.Vector3(0.42, 0.28, -1).normalize()).normalize();
// 远处一个小星系（右下角）
const GALAXY = new THREE.Vector3(0.36, -0.17, -1).normalize();
const GAL_U = new THREE.Vector3().crossVectors(GALAXY, new THREE.Vector3(0, 1, 0)).normalize();
const GAL_V = new THREE.Vector3().crossVectors(GAL_U, GALAXY).normalize();
{
  const a = 0.6; // 星系倾斜角度
  const u = GAL_U.clone().multiplyScalar(Math.cos(a)).addScaledVector(GAL_V, Math.sin(a));
  const v = GAL_V.clone().multiplyScalar(Math.cos(a)).addScaledVector(GAL_U, -Math.sin(a));
  GAL_U.copy(u);
  GAL_V.copy(v);
}

const skyGroup = new THREE.Group();
scene.add(skyGroup);
const skyMat = new THREE.ShaderMaterial({
  uniforms: {
    uGalN: { value: GAL_N }, uGalC: { value: GAL_C },
    uGx: { value: GALAXY }, uGU: { value: GAL_U }, uGV: { value: GAL_V },
  },
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uGalN; uniform vec3 uGalC; uniform vec3 uGx; uniform vec3 uGU; uniform vec3 uGV;
    varying vec3 vDir;
    ${NOISE_GLSL}
    float ridge(vec3 p){ return 1.0 - abs(snoise(p)); }
    void main(){
      vec3 d = normalize(vDir);
      // 扭曲一下坐标，让形状比较自然（画面只看到一小片天空，所以花纹要细）
      vec3 q = d * 9.0 + vec3(fbm(d * 5.0), fbm(d * 5.0 + 5.2), fbm(d * 5.0 + 9.1)) * 1.2;
      float b = dot(d, uGalN) + 0.012 * snoise(d * 7.0);
      float dc = distance(d, uGalC);
      float core = exp(-dc * dc / 0.012);
      float n1 = fbm(q * 0.9);
      float n2 = fbm(q * 2.3 + 3.0);
      float n3 = fbm(q * 6.0 + 9.0);
      float bw = 0.0025 + 0.004 * n1 + 0.006 * core;
      float band = exp(-b * b / bw);
      float halo = exp(-b * b / 0.018);

      float glow = band * (0.25 + 1.1 * pow(n2, 1.6) * (0.55 + 0.7 * n3)) * (0.6 + 2.4 * core)
                 + halo * 0.12 * n1 * (0.6 + core) + core * 0.5 * exp(-b * b / 0.01);

      // 暗的尘埃带：沿着银河方向拉长、边缘柔和
      vec3 q2 = d * 11.0 + uGalN * dot(d, uGalN) * 22.0 + vec3(fbm(d * 6.0), fbm(d * 6.0 + 3.3), 0.0) * 1.2;
      float lane = exp(-pow(b + 0.004, 2.0) / 0.0009);
      float dust = smoothstep(0.50, 0.72, fbm(q2)) * lane;
      dust += smoothstep(0.58, 0.78, fbm(q2 * 2.1 + 31.0)) * band * 0.6;
      dust = clamp(dust, 0.0, 1.0);
      glow *= 1.0 - 0.8 * dust;

      vec3 cool = vec3(0.62, 0.72, 1.0);
      vec3 warm = vec3(1.0, 0.84, 0.66);
      vec3 col = mix(cool, warm, clamp(core * 1.5, 0.0, 1.0)) * glow * 0.06;

      // 彩色星云（粉红的氢、青蓝的氧、紫色）——小块、靠近银河
      float neb1 = smoothstep(0.66, 0.88, fbm(q * 1.6 + 40.0)) * exp(-b * b / 0.006);
      float neb2 = smoothstep(0.68, 0.90, fbm(q * 1.3 + 77.0)) * exp(-b * b / 0.012);
      float neb3 = smoothstep(0.70, 0.92, fbm(q * 2.0 + 120.0)) * exp(-b * b / 0.004);
      col += vec3(0.95, 0.25, 0.45) * neb1 * (0.5 + 0.8 * n3) * 0.06 * (1.0 - 0.6 * dust);
      col += vec3(0.20, 0.65, 0.85) * neb2 * (0.5 + 0.7 * n2) * 0.035;
      col += vec3(0.62, 0.38, 0.98) * neb3 * 0.03;

      // 银河外面很淡的彩色雾
      col += vec3(0.20, 0.16, 0.42) * pow(fbm(d * 3.0 + 100.0), 3.0) * 0.025;
      col += vec3(0.10, 0.22, 0.35) * pow(fbm(d * 2.4 + 200.0), 4.0) * 0.02;

      // 远处的小星系
      float gx = dot(d - uGx, uGU);
      float gy = dot(d - uGx, uGV);
      float gr = (gx * gx) / (0.028 * 0.028) + (gy * gy) / (0.008 * 0.008);
      float gal = exp(-gr * 1.2) * 0.05 + exp(-gr * 18.0) * 0.30;
      gal *= 1.0 - 0.6 * exp(-pow(gy + 0.0025, 2.0) / 0.000004) * step(gr, 1.0); // 一条暗线
      col += vec3(0.95, 0.88, 1.0) * gal * step(0.9, dot(d, uGx));

      col += vec3(0.003, 0.004, 0.008);
      // 防止暗部出现色阶
      col += (fract(sin(dot(d.xy * 1000.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.0015;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
      #include <colorspace_fragment>
    }`,
  side: THREE.BackSide,
  depthWrite: false,
});
// 星空背景只在开始时画一次，存成立方体贴图（每一帧重画太慢）
const skyCube = new THREE.WebGLCubeRenderTarget(IS_MOBILE ? 1024 : 1536, { type: THREE.HalfFloatType, generateMipmaps: false });
{
  const bake = new THREE.Scene();
  bake.add(new THREE.Mesh(new THREE.SphereGeometry(100, 96, 48), skyMat));
  new THREE.CubeCamera(1, 1000, skyCube).update(renderer, bake);
  skyMat.dispose();
}
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1800, 64, 32),
  new THREE.ShaderMaterial({
    uniforms: { uCube: { value: skyCube.texture } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform samplerCube uCube; varying vec3 vDir;
      void main(){ gl_FragColor = vec4(textureCube(uCube, normalize(vDir)).rgb, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  }),
);
sky.renderOrder = -10;
skyGroup.add(sky);

// 卡通版的天空：紫蓝色，一团一团粉粉的星云（第一次切换时才画）
let toonCube = null;
function getToonCube() {
  if (toonCube) return toonCube;
  toonCube = new THREE.WebGLCubeRenderTarget(IS_MOBILE ? 512 : 768, { type: THREE.HalfFloatType, generateMipmaps: false });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uGalN: { value: GAL_N } },
    vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uGalN; varying vec3 vDir;
      ${NOISE_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        float y = d.y + 0.25 * snoise(d * 2.0);
        vec3 low = vec3(0.020, 0.030, 0.110);
        vec3 top = vec3(0.045, 0.018, 0.120);
        vec3 col = mix(low, top, smoothstep(-0.5, 0.6, y));
        float n1 = fbm(d * 3.2 + 3.0);
        float n2 = fbm(d * 3.6 + 11.0);
        float n3 = fbm(d * 4.0 + 23.0);
        // 几团粉色、青色、紫色星云（边缘清楚一点才像卡通，但不要太多）
        col = mix(col, vec3(0.20, 0.05, 0.16), smoothstep(0.62, 0.64, n1) * 0.85);
        col = mix(col, vec3(0.42, 0.12, 0.30), smoothstep(0.69, 0.71, n1) * 0.8);
        col = mix(col, vec3(0.03, 0.14, 0.20), smoothstep(0.64, 0.66, n2) * 0.8);
        col = mix(col, vec3(0.07, 0.30, 0.34), smoothstep(0.71, 0.73, n2) * 0.7);
        col = mix(col, vec3(0.11, 0.06, 0.28), smoothstep(0.65, 0.67, n3) * 0.8);
        // 银河变成一条亮亮的彩带
        float b = dot(d, uGalN) + 0.02 * snoise(d * 6.0);
        float band = smoothstep(0.09, 0.075, abs(b)) ;
        float band2 = smoothstep(0.04, 0.03, abs(b + 0.01 * snoise(d * 12.0)));
        col = mix(col, col + vec3(0.07, 0.05, 0.13), band * 0.8);
        col = mix(col, col + vec3(0.12, 0.10, 0.18), band2 * 0.7);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const bake = new THREE.Scene();
  bake.add(new THREE.Mesh(new THREE.SphereGeometry(100, 96, 48), mat));
  new THREE.CubeCamera(1, 1000, toonCube).update(renderer, bake);
  mat.dispose();
  return toonCube;
}

function pointsMaterial({ flare = 0, twinkle = 0.12 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPR: { value: renderer.getPixelRatio() },
      uFlare: { value: flare },
      uTwinkle: { value: twinkle },
      uAlpha: { value: 1 },
      uToon: TOON,
    },
    vertexShader: /* glsl */ `
      attribute float aSize; attribute float aPhase; attribute vec3 aColor;
      uniform float uTime; uniform float uPR; uniform float uTwinkle; uniform float uToon;
      varying float vTw; varying vec3 vColor; varying float vSize;
      vec3 hue(float h){ return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float twk = mix(uTwinkle, max(uTwinkle, 0.45), uToon);
        float tw = 1.0 - twk + twk * sin(uTime * (0.7 + fract(aPhase * 7.13) * 2.6) + aPhase * 6.2831);
        vTw = tw; vSize = aSize * (1.0 + uToon * 1.3);
        vec3 pastel = mix(vec3(1.0), hue(fract(aPhase * 3.7)), 0.45) * (0.5 + length(aColor) * 0.6);
        vColor = mix(aColor, pastel, uToon * 0.85);
        gl_PointSize = max(vSize * uPR, 1.5);
        if (uToon > 0.5 && aSize < 2.2 && fract(aPhase * 13.1) > 0.3) gl_PointSize = 0.0; // 卡通版星星少一点
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFlare; uniform float uAlpha; uniform float uToon;
      varying float vTw; varying vec3 vColor; varying float vSize;
      float star5(vec2 p, float r, float rf) {
        const vec2 k1 = vec2(0.809016994375, -0.587785252292);
        const vec2 k2 = vec2(-k1.x, k1.y);
        p.x = abs(p.x);
        p -= 2.0 * max(dot(k1, p), 0.0) * k1;
        p -= 2.0 * max(dot(k2, p), 0.0) * k2;
        p.x = abs(p.x);
        p.y -= r;
        vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
        float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
        return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
      }
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        if (uToon > 0.5) {
          // 卡通：大的是五角星，小的是圆点
          float a;
          if (vSize > 6.0) {
            float sd = star5(vec2(p.x, -p.y), 0.42, 0.45);
            a = smoothstep(0.03, -0.02, sd) + exp(-dot(p, p) * 18.0) * 0.25;
          } else {
            a = smoothstep(0.5, 0.3, length(p));
          }
          a *= vTw * uAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor * a, a);
          return;
        }
        float d = length(p);
        float core = exp(-d*d*30.0);
        float halo = exp(-d*d*6.0) * 0.18;
        float big = smoothstep(4.0, 9.0, vSize);
        float fx = max(0.0, 1.0 - abs(p.x) * 18.0) * max(0.0, 1.0 - abs(p.y) * 2.0);
        float fy = max(0.0, 1.0 - abs(p.y) * 18.0) * max(0.0, 1.0 - abs(p.x) * 2.0);
        float a = (core + halo + (fx + fy) * uFlare * (0.25 + 0.75 * big)) * vTw * uAlpha;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vColor * a, a);
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
}

function makePoints(n, place, matOpts) {
  const pos = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const phase = new Float32Array(n);
  const color = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const s = place(i, v, col);
    pos.set([v.x, v.y, v.z], i * 3);
    size[i] = s;
    phase[i] = Math.random();
    color.set([col.r, col.g, col.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  return new THREE.Points(g, pointsMaterial(matOpts));
}

// 恒星颜色：大部分偏白，少数偏蓝或偏橙
// 镜头只看得到地球后面那一片天，星星集中放在那里
function skyDir(v) {
  do { v.randomDirection(); } while (v.z > -0.6);
  return v;
}
const STAR_TINTS = [
  [0.62, 0xbfd0ff], [0.8, 0xffffff], [0.9, 0xfff2df], [0.97, 0xffd9a8], [1.0, 0xffb98a],
];
function starTint(col) {
  const r = Math.random();
  for (const [p, c] of STAR_TINTS) if (r <= p) return col.set(c);
  return col.set(0xffffff);
}
const stars = makePoints(26000, (i, v, col) => {
  // 银河附近的星星更密
  for (let k = 0; k < 8; k++) {
    skyDir(v);
    const b = v.dot(GAL_N);
    if (Math.random() < 0.25 + 0.75 * Math.exp((-b * b) / 0.03)) break;
  }
  v.multiplyScalar(1500);
  starTint(col);
  const r = Math.random();
  const bright = 0.3 + 0.7 * Math.pow(Math.random(), 2.4);
  col.multiplyScalar(bright);
  if (r > 0.997) { col.setScalar(1).lerp(starTint(new THREE.Color()), 0.5); return 6 + Math.random() * 4; }
  if (r > 0.97) return 2.4 + Math.random() * 1.6;
  return 1.2 + Math.random() * 1.1;
}, { flare: 0.35, twinkle: 0.1 });
skyGroup.add(stars);
const milkyDust = makePoints(50000, (i, v, col) => {
  for (let k = 0; k < 30; k++) {
    skyDir(v);
    const b = v.dot(GAL_N);
    const core = Math.exp(-v.distanceToSquared(GAL_C) / 0.1);
    if (Math.random() < Math.exp((-b * b) / (0.005 + 0.02 * core)) * (0.5 + 0.5 * core)) break;
  }
  v.multiplyScalar(1500);
  col.set(Math.random() < 0.6 ? 0xdfe6ff : 0xfff0dc).multiplyScalar(0.16 + Math.random() * 0.4);
  return 1.0 + Math.random() * 0.4;
}, { flare: 0, twinkle: 0.05 });
skyGroup.add(milkyDust);

// 几团星团（一小撮挤在一起的亮星）
const CLUSTERS = [
  new THREE.Vector3(-0.52, 0.30, -1), new THREE.Vector3(0.6, 0.38, -1), new THREE.Vector3(0.12, -0.42, -1),
  new THREE.Vector3(-0.15, 0.48, -1), new THREE.Vector3(0.75, -0.05, -1),
].map((v) => v.normalize());
const clusters = makePoints(900, (i, v, col) => {
  const c = CLUSTERS[i % CLUSTERS.length];
  const r = Math.pow(Math.random(), 2.2) * 0.022;
  v.randomDirection().multiplyScalar(r).add(c).normalize().multiplyScalar(1500);
  col.set(Math.random() < 0.75 ? 0xcfdcff : 0xfff2e0).multiplyScalar(0.35 + Math.random() * 0.65);
  return 1.2 + Math.pow(Math.random(), 4) * 3.5;
}, { flare: 0.4, twinkle: 0.08 });
skyGroup.add(clusters);

// 流星：每隔几秒在画面里划过一颗
const meteorMat = new THREE.ShaderMaterial({
  uniforms: { uT: { value: 0 }, uAlpha: { value: 0 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    varying vec2 vUv; uniform float uT; uniform float uAlpha;
    void main(){
      float x = vUv.x;
      float w = pow(max(1.0 - abs(vUv.y - 0.5) * 2.0, 0.0), 2.5);
      float tail = smoothstep(uT - 0.6, uT, x) * step(x, uT);
      float head = exp(-pow((x - uT) * 40.0, 2.0)) * w;
      float a = (tail * tail * w * 0.9 + head * 1.6) * uAlpha;
      gl_FragColor = vec4(vec3(0.86, 0.93, 1.0) * a, a);
    }`,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
});
const meteor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), meteorMat);
meteor.visible = false;
meteor.renderOrder = -5;
scene.add(meteor);
const met = { wait: 2.5, t: 0, dur: 1.1, on: false };
function spawnMeteor() {
  const D = 1400;
  const { h, w } = visibleSize(-D);
  const side = Math.random() < 0.5 ? -1 : 1;
  const ang = side > 0 ? -Math.PI + 0.35 + Math.random() * 0.4 : -0.35 - Math.random() * 0.4; // 往下斜着划
  const L = h * (0.18 + Math.random() * 0.14);
  const sx = side * (0.15 + Math.random() * 0.3) * w;
  const sy = (0.1 + Math.random() * 0.35) * h;
  meteor.scale.set(L, L * 0.02, 1);
  meteor.rotation.set(0, 0, ang);
  meteor.position.set(sx + (Math.cos(ang) * L) / 2, sy + (Math.sin(ang) * L) / 2, -D);
  met.t = 0;
  met.on = true;
  meteor.visible = true;
}
function updateMeteor(dt) {
  if (!met.on) {
    met.wait -= dt;
    if (met.wait <= 0 && view.zoomT < 0.1) spawnMeteor();
    return;
  }
  met.t += dt;
  const p = met.t / met.dur;
  meteorMat.uniforms.uT.value = p * 1.25;
  meteorMat.uniforms.uAlpha.value = Math.sin(Math.min(p, 1) * Math.PI) * 0.9;
  if (p >= 1) {
    met.on = false;
    meteor.visible = false;
    met.wait = 4 + Math.random() * 8;
  }
}

// ───────────────────────── 地球（写实：昼夜、城市灯光、云、海面反光、大气） ─────────────────────────
// globeRoot(位置/大小) → globeTilt(上下) → earthSpin(左右)
const globeRoot = new THREE.Group();
const globeTilt = new THREE.Group();
const earthSpin = new THREE.Group();
globeRoot.add(globeTilt);
globeTilt.add(earthSpin);
scene.add(globeRoot);

let pending = 4;
const ready = () => { if (--pending <= 0) $('#loading').classList.add('hidden'); };
const dayTex = tex(IMG + 'img/earth-blue-marble.jpg', true, ready);
const nightTex = tex(IMG + 'img/earth-night.jpg', true, ready);
const waterTex = tex(IMG + 'img/earth-water.png', false, ready);
const bumpTex = tex(IMG + 'img/earth-topology.png', false);
const cloudTex = tex(IMG + 'clouds/clouds.png', false, ready);
for (const t of [dayTex, nightTex, waterTex, bumpTex, cloudTex]) t.wrapS = THREE.RepeatWrapping;

const SURFACE_VERT = /* glsl */ `
  varying vec2 vUv; varying vec3 vN; varying vec3 vE; varying vec3 vNo; varying vec3 vPos;
  void main() {
    vUv = uv;
    vec3 n = normalize(position);
    vec3 e = vec3(n.z, 0.0, -n.x);
    e = length(e) < 1e-4 ? vec3(1.0, 0.0, 0.0) : normalize(e);
    vec3 no = cross(n, e);
    mat3 m = mat3(modelMatrix);
    vN = normalize(m * n); vE = normalize(m * e); vNo = normalize(m * no);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const earthUniforms = {
  uDay: { value: dayTex },
  uNight: { value: nightTex },
  uWater: { value: waterTex },
  uBump: { value: bumpTex },
  uClouds: { value: cloudTex },
  uSun: { value: SUN },
  uDim: { value: 1 },
  uCloudShift: { value: 0 },
  uCloudShadow: { value: 1 },
  uSpec: { value: 1 },
  uToon: TOON,
  uTexel: { value: new THREE.Vector2(1 / 4096, 1 / 2048) },
};
// 地表着色：整粒地球和放大时的高清卫星图共用同一套光影（才不会像一张平面地图）
function surfaceFrag(isPatch) {
  return /* glsl */ `
    uniform sampler2D uDay, uNight, uWater, uBump, uClouds;
    uniform vec3 uSun; uniform float uDim; uniform float uCloudShift; uniform float uCloudShadow; uniform vec2 uTexel; uniform float uSpec; uniform float uToon;
    ${isPatch ? 'uniform sampler2D uMap, uMask, uEdge; uniform vec4 uBox; uniform float uFade; uniform float uSpot;' : ''}
    varying vec2 vUv; varying vec3 vN; varying vec3 vE; varying vec3 vNo; varying vec3 vPos;
    void main() {
      ${isPatch ? 'vec2 guv = uBox.xy + vUv * uBox.zw;' : 'vec2 guv = vUv;'}
      vec3 N0 = normalize(vN);
      vec3 V = normalize(cameraPosition - vPos);
      float water = texture2D(uWater, guv).r;
      // 地形起伏（山脉阴影）——卫星图本身已经有阴影，就不再加
      float bumpK = ${isPatch ? '0.0' : '3.0'};
      float hL = texture2D(uBump, guv - vec2(uTexel.x, 0.0)).r;
      float hR = texture2D(uBump, guv + vec2(uTexel.x, 0.0)).r;
      float hD = texture2D(uBump, guv - vec2(0.0, uTexel.y)).r;
      float hU = texture2D(uBump, guv + vec2(0.0, uTexel.y)).r;
      vec3 N = normalize(N0 - (normalize(vE) * (hR - hL) + normalize(vNo) * (hU - hD)) * bumpK * (1.0 - water));
      float ndl0 = dot(N0, uSun);
      float ndl = dot(N, uSun);
      float day = smoothstep(-0.10, 0.20, ndl0);

      ${isPatch
        ? 'vec3 albedo = texture2D(uMap, vUv).rgb * 1.06;'
        : 'vec3 albedo = texture2D(uDay, guv).rgb;'}
      albedo = mix(albedo, albedo * vec3(0.92, 0.97, 1.06), water); // 海洋稍冷
      float diff = clamp(ndl, 0.0, 1.0);
      vec3 col = albedo * (0.02 + 1.3 * diff);

      // 云的影子
      float cs = texture2D(uClouds, guv + vec2(uCloudShift + 0.0012, -0.0008)).a;
      col *= 1.0 - cs * 0.38 * day * uCloudShadow;

      // 海面反光
      vec3 H = normalize(uSun + V);
      float nh = max(dot(N0, H), 0.0);
      col += vec3(1.0, 0.9, 0.75) * pow(nh, mix(120.0, 600.0, 1.0 - uSpec)) * water * day * 0.7 * uSpec;
      col += vec3(0.30, 0.45, 0.65) * pow(nh, 10.0) * water * day * 0.06 * uSpec;

      // 夜晚的城市灯光
      vec3 lights = texture2D(uNight, guv).rgb;
      col += lights * vec3(1.0, 0.75, 0.45) * pow(1.0 - day, 1.6) * 1.4 * (1.0 - water * 0.8);

      // 大气层：边缘泛蓝，晨昏线泛橙
      float vd = max(dot(N0, V), 0.0);
      float rim = pow(1.0 - vd, 2.6);
      vec3 atm = mix(vec3(1.0, 0.45, 0.18), vec3(0.30, 0.56, 1.0), smoothstep(-0.05, 0.35, ndl0));
      col = mix(col, atm * (0.25 + 0.9 * day), clamp(rim * smoothstep(-0.25, 0.25, ndl0) * 0.85, 0.0, 1.0));
      col += atm * pow(1.0 - vd, 6.0) * day * 0.35;
      // 一层很薄的蓝色空气感（放大时更像从太空往下看）
      col = mix(col, vec3(0.42, 0.58, 0.85) * (0.2 + 0.8 * day), 0.06);

      if (uToon > 0.5) {
        // 卡通：颜色更鲜艳、分成几块明暗、海是亮亮的蓝绿色
        vec3 base = ${isPatch ? 'texture2D(uMap, vUv).rgb' : 'texture2D(uDay, guv).rgb'};
        float l = dot(base, vec3(0.299, 0.587, 0.114));
        vec3 sb = pow(base, vec3(1.0 / 2.2));                 // 换成眼睛看到的亮度再处理
        float sl = dot(sb, vec3(0.299, 0.587, 0.114));
        sb = clamp(mix(vec3(sl), sb, 1.7) * 1.18 + 0.06, 0.0, 1.0);
        sb = floor(sb * 5.0 + 0.5) / 5.0;
        base = pow(sb, vec3(2.2));
        vec3 sea = mix(vec3(0.10, 0.36, 0.85), vec3(0.22, 0.65, 0.95), smoothstep(0.0, 0.06, l));
        base = mix(base, sea, smoothstep(0.35, 0.65, water));
        float band = mix(0.55, 1.0, smoothstep(-0.06, 0.04, ndl0)); // 只分白天和晚上两块
        col = base * band;
        float cs2 = texture2D(uClouds, guv + vec2(uCloudShift + 0.004, -0.003)).a;
        col *= 1.0 - smoothstep(0.42, 0.5, cs2) * 0.2 * uCloudShadow;
        col += vec3(1.0) * smoothstep(0.9975, 0.9988, nh) * water * 0.7 * smoothstep(0.7, 0.95, uSpec);
        col = mix(col, vec3(0.70, 0.85, 1.0), smoothstep(0.55, 1.0, 1.0 - vd) * 0.6);
      }
      ${isPatch ? `
      // 选中的国家：外面稍微暗下来，国家边缘一圈柔和的白光
      float inside = texture2D(uMask, vUv).a;
      float edge = texture2D(uEdge, vUv).a;
      col *= mix(1.0 - 0.42 * uSpot, 1.0, inside);
      col += vec3(0.86, 0.94, 1.0) * edge * 0.85 * uSpot;
      float fade = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.95, vUv.x) * smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.95, vUv.y);
      gl_FragColor = vec4(col * uDim, fade * uFade);` : `
      gl_FragColor = vec4(col * uDim, 1.0);`}
      #include <colorspace_fragment>
    }`;
}
const earthMat = new THREE.ShaderMaterial({
  uniforms: earthUniforms,
  vertexShader: SURFACE_VERT,
  fragmentShader: surfaceFrag(false),
});
const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 128), earthMat);
earthSpin.add(earth);

// 云层（自己慢慢飘）
const cloudMat = new THREE.ShaderMaterial({
  uniforms: { uClouds: { value: cloudTex }, uSun: { value: SUN }, uOpacity: { value: 0.92 }, uToon: TOON },
  vertexShader: SURFACE_VERT,
  fragmentShader: /* glsl */ `
    uniform sampler2D uClouds; uniform vec3 uSun; uniform float uOpacity; uniform float uToon;
    varying vec2 vUv; varying vec3 vN; varying vec3 vE; varying vec3 vNo; varying vec3 vPos;
    void main() {
      vec3 N = normalize(vN);
      vec3 V = normalize(cameraPosition - vPos);
      float c = texture2D(uClouds, vUv).a;
      float ndl = dot(N, uSun);
      float lit = smoothstep(-0.12, 0.35, ndl) * (0.35 + 0.75 * clamp(ndl, 0.0, 1.0));
      vec3 col = mix(vec3(1.0, 0.62, 0.38), vec3(1.0), smoothstep(0.0, 0.3, ndl)) * lit;
      float edge = smoothstep(0.0, 0.25, dot(N, V)); // 边缘淡出，看起来更有厚度
      float a = smoothstep(0.05, 0.95, c) * uOpacity * (0.55 + 0.45 * edge);
      if (uToon > 0.5) {
        // 卡通云：一团一团、边缘干净
        a = smoothstep(0.40, 0.47, c) * uOpacity;
        col = mix(vec3(0.72, 0.78, 0.95), vec3(1.0), step(0.15, ndl)) * mix(0.55, 1.0, smoothstep(-0.2, 0.1, ndl));
        col = mix(col, vec3(0.82, 0.88, 1.0), (1.0 - smoothstep(0.47, 0.55, c)) * 0.35); // 云的边缘带一点蓝
      }
      gl_FragColor = vec4(col, a);
      #include <colorspace_fragment>
    }`,
  transparent: true,
  depthWrite: false,
});
const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.006, 160, 110), cloudMat);
earthSpin.add(clouds);

// 外层大气光晕（被太阳照到的一侧比较亮）
const atmoMat = new THREE.ShaderMaterial({
  uniforms: { uSun: { value: SUN }, uI: { value: 1 }, uToon: TOON },
  vertexShader: /* glsl */ `
    varying vec3 vNW; varying vec3 vPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vPos = wp.xyz;
      vNW = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uSun; uniform float uI; uniform float uToon; varying vec3 vNW; varying vec3 vPos;
    void main() {
      vec3 V = normalize(cameraPosition - vPos);
      float d = dot(normalize(vNW), V);
      float i = pow(clamp(-d / 0.30, 0.0, 1.0), 2.4);
      float sunF = smoothstep(-0.45, 0.45, dot(normalize(vNW), uSun));
      vec3 col = mix(vec3(0.9, 0.45, 0.2), vec3(0.32, 0.6, 1.0), smoothstep(-0.2, 0.3, dot(normalize(vNW), uSun)));
      if (uToon > 0.5) { col = mix(vec3(1.0, 0.55, 0.85), vec3(0.55, 0.85, 1.0), smoothstep(-0.3, 0.4, dot(normalize(vNW), uSun))); sunF = 0.7 + 0.3 * sunF; }
      float a = i * (0.12 + 0.95 * sunF) * uI * 1.25;
      gl_FragColor = vec4(col * a, a);
      #include <colorspace_fragment>
    }`,
  side: THREE.BackSide,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
});
globeTilt.add(new THREE.Mesh(new THREE.SphereGeometry(1.045, 128, 96), atmoMat));
const outline = new THREE.Mesh(new THREE.SphereGeometry(1.022, 96, 64), new THREE.MeshBasicMaterial({ color: 0x1c1640, side: THREE.BackSide }));
outline.visible = false;
globeTilt.add(outline);

// 国界 + 去过的国家（画在透明贴图上）
function makeLayer(w, h, radius) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  const mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 192, 128), mat);
  earthSpin.add(mesh);
  const proj = geoEquirectangular().scale(w / TAU).translate([w / 2, h / 2]).precision(0.1);
  const ctx = canvas.getContext('2d');
  return { canvas, ctx, tex: t, mat, mesh, path: geoPath(proj, ctx), w, h };
}
const baseLayer = makeLayer(4096, 2048, 1.0016);
const hoverLayer = makeLayer(2048, 1024, 1.003);

function drawBase() {
  const { ctx, path, w, h } = baseLayer;
  const toon = TOON.value > 0.5;
  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  const been = fpUI ? fpUI.visitedSet() : new Set();
  for (const c of countries) {
    if (counts.has(c.key) || !been.has(c.key)) continue; // 去过、还没有照片：淡淡地填一点
    ctx.beginPath();
    path(c.f);
    ctx.fillStyle = toon ? 'rgba(255, 200, 120, 0.22)' : 'rgba(170, 210, 255, 0.09)';
    ctx.fill();
  }
  for (const c of countries) {
    if (counts.has(c.key)) continue;
    ctx.beginPath();
    path(c.f);
    ctx.strokeStyle = toon ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.20)';
    ctx.lineWidth = toon ? 2.2 : 1.2;
    ctx.stroke();
  }
  for (const c of countries) {
    if (!counts.has(c.key)) continue;
    ctx.beginPath();
    path(c.f);
    ctx.fillStyle = toon ? 'rgba(255, 140, 200, 0.30)' : 'rgba(255, 255, 255, 0.10)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(190, 225, 255, 0.3)'; // 光晕（不用模糊，比较快）
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  baseLayer.tex.needsUpdate = true;
}

let hovered = null;
function drawHover(c, gold = false) {
  const { ctx, path, w, h } = hoverLayer;
  ctx.clearRect(0, 0, w, h);
  if (c) {
    ctx.beginPath();
    path(c.f);
    ctx.fillStyle = TOON.value > 0.5 ? 'rgba(255, 200, 235, 0.35)' : gold ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    ctx.lineJoin = 'round';
    // 光晕用一条宽的半透明线代替模糊（大国家用模糊会很卡）
    ctx.strokeStyle = 'rgba(170, 215, 255, 0.28)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  hoverLayer.tex.needsUpdate = true;
}

// 去过的国家：发光小点
const glowTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.16, 'rgba(225,240,255,0.9)');
  grd.addColorStop(0.5, 'rgba(140,190,255,0.2)');
  grd.addColorStop(1, 'rgba(120,170,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const markers = new THREE.Group();
earthSpin.add(markers);

function latLonToLocal(lon, lat, r = 1) {
  const u = (lon + 180) / 360;
  const v = (90 - lat) / 180;
  return new THREE.Vector3(
    -Math.cos(u * TAU) * Math.sin(v * Math.PI) * r,
    Math.cos(v * Math.PI) * r,
    Math.sin(u * TAU) * Math.sin(v * Math.PI) * r,
  );
}
function lonToSpin(lon) { return -Math.PI / 2 - lon * DEG; }

function rebuildMarkers() {
  for (const m of markers.children) m.material.dispose();
  markers.clear();
  for (const [key] of counts) {
    const c = byKey.get(key);
    if (!c) continue;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.position.copy(latLonToLocal(c.centroid[0], c.centroid[1], 1.012));
    s.userData.phase = Math.random() * TAU;
    markers.add(s);
  }
}

// ───────────────────────── 放大到国家时的高清卫星图（Esri World Imagery） ─────────────────────────
const patch = { mesh: null, token: 0, loading: false, at: null };
function mercY(lat, z) {
  const r = clamp(lat, -85, 85) * DEG;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 256 * 2 ** z;
}
function loadImg(url) {
  return new Promise((res) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => (im.decode ? im.decode().then(() => res(im), () => res(im)) : res(im)); // 先在背景解码，画的时候才不会卡
    im.onerror = () => res(null);
    im.src = url;
  });
}
async function loadPatch(c, R, center = c.viewCenter) {
  const token = ++patch.token;
  patch.loading = true;
  // 盖住整个画面（多留一点边），分辨率跟屏幕差不多；新的图好了才换掉旧的（不会闪）
  const { h, w } = visibleSize(0);
  const [lon0, lat0] = center;
  const halfH = Math.asin(Math.min(1, h / 2 / R)) / DEG;
  const halfW = Math.asin(Math.min(1, w / 2 / R)) / DEG;
  const latHalf = halfH * 1.45 + 0.05;
  const lonHalf = Math.min(170, (halfW * 1.45 + 0.05) / Math.max(0.15, Math.cos(lat0 * DEG)));
  const n0 = clamp(lat0 + latHalf, -84, 84);
  const s0 = clamp(lat0 - latHalf, -84, 84);
  const w0 = Math.max(-180, lon0 - lonHalf);
  const e0 = Math.min(180, lon0 + lonHalf);
  const lonSpan = e0 - w0;
  const screenPx = innerWidth * renderer.getPixelRatio();
  const needPxPerDeg = (screenPx / (2 * halfW)) * 1.1;
  const maxW = IS_MOBILE ? 2048 : 4096;
  let z = Math.min(Math.ceil(Math.log2((needPxPerDeg * 360) / 256)), Math.floor(Math.log2((maxW * 360) / (256 * lonSpan))));
  z = clamp(z, 2, 16);
  let tiles;
  for (;;) {
    const scale = 256 * 2 ** z;
    const tx0 = Math.floor(((w0 + 180) / 360) * scale / 256);
    const tx1 = Math.floor(((((e0 + 180) / 360) * scale) - 1) / 256);
    const ty0 = Math.floor(mercY(n0, z) / 256);
    const ty1 = Math.floor((mercY(s0, z) - 1) / 256);
    tiles = { scale, tx0, tx1, ty0, ty1 };
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= (IS_MOBILE ? 120 : 240) || z <= 2) break;
    z--;
  }
  const { scale, tx0, tx1, ty0, ty1 } = tiles;
  const gx0 = ((w0 + 180) / 360) * scale;
  const gx1 = ((e0 + 180) / 360) * scale;
  const merc = document.createElement('canvas');
  merc.width = (tx1 - tx0 + 1) * 256;
  merc.height = (ty1 - ty0 + 1) * 256;
  const mctx = merc.getContext('2d');
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push(loadImg(`${ESRI}${z}/${ty}/${tx}`).then((im) => im && mctx.drawImage(im, (tx - tx0) * 256, (ty - ty0) * 256)));
    }
  }
  await Promise.all(jobs);
  if (token !== patch.token || !album.open) { if (token === patch.token) patch.loading = false; return; }

  // 从墨卡托投影换成经纬度投影（一行一行搬）
  const OW = clamp(Math.round(gx1 - gx0), 2, maxW);
  const OH = clamp(Math.round((OW * (n0 - s0)) / (e0 - w0)), 2, maxW);
  const out = document.createElement('canvas');
  out.width = OW;
  out.height = OH;
  const octx = out.getContext('2d');
  for (let j = 0; j < OH; j++) {
    const lat = n0 - ((j + 0.5) / OH) * (n0 - s0);
    const sy = mercY(lat, z) - ty0 * 256;
    octx.drawImage(merc, gx0 - tx0 * 256, sy, gx1 - gx0, 1, 0, j, OW, 1);
  }
  const mapTex = new THREE.CanvasTexture(out);
  mapTex.colorSpace = THREE.SRGBColorSpace;
  mapTex.anisotropy = maxAniso;

  // 国家形状（用来做聚光和白色光边）
  const MW = Math.min(OW, 2048);
  const MH = Math.max(2, Math.round((MW * OH) / OW));
  const k = MW / ((e0 - w0) * DEG);
  // 纵向比例可能因为上面的限制而不同，用 transform 修正
  const ky = MH / ((n0 - s0) * DEG) / k;
  const mask = document.createElement('canvas');
  mask.width = MW;
  mask.height = MH;
  const mk = mask.getContext('2d');
  mk.setTransform(1, 0, 0, ky, 0, 0);
  const mpath = geoPath(geoEquirectangular().scale(k).translate([-w0 * DEG * k, n0 * DEG * k]).precision(0.05), mk);
  mk.filter = 'blur(2px)';
  mk.fillStyle = '#fff';
  mk.beginPath();
  mpath(c.f);
  mk.fill();
  const edge = document.createElement('canvas');
  edge.width = MW;
  edge.height = MH;
  const ek = edge.getContext('2d');
  ek.setTransform(1, 0, 0, ky, 0, 0);
  const epath = geoPath(geoEquirectangular().scale(k).translate([-w0 * DEG * k, n0 * DEG * k]).precision(0.05), ek);
  ek.lineJoin = 'round';
  ek.strokeStyle = '#fff';
  ek.filter = 'blur(7px)';
  ek.globalAlpha = 0.55;
  ek.lineWidth = (MW / 1400) * 9;
  ek.beginPath(); epath(c.f); ek.stroke();
  ek.filter = 'blur(0.6px)';
  ek.globalAlpha = 1;
  ek.lineWidth = Math.max(1.2, (MW / 1400) * 1.8);
  ek.beginPath(); epath(c.f); ek.stroke();
  const maskTex = new THREE.CanvasTexture(mask);
  const edgeTex = new THREE.CanvasTexture(edge);

  const geo = new THREE.SphereGeometry(1.0008, 160, 120, (w0 + 180) * DEG, (e0 - w0) * DEG, (90 - n0) * DEG, (n0 - s0) * DEG);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...earthUniforms,
      uMap: { value: mapTex },
      uMask: { value: maskTex },
      uEdge: { value: edgeTex },
      uBox: { value: new THREE.Vector4((w0 + 180) / 360, (s0 + 90) / 180, (e0 - w0) / 360, (n0 - s0) / 180) },
      uFade: { value: 0 },
      uSpot: { value: 1 },
    },
    vertexShader: SURFACE_VERT,
    fragmentShader: surfaceFrag(true),
    transparent: true,
    depthWrite: false,
  });
  const prevFade = patch.mesh ? patch.mesh.material.uniforms.uFade.value : 0;
  removePatch();
  mat.uniforms.uFade.value = prevFade;
  patch.loading = false;
  patch.mesh = new THREE.Mesh(geo, mat);
  patch.mesh.renderOrder = 1;
  baseLayer.mesh.renderOrder = 2;
  hoverLayer.mesh.renderOrder = 3;
  earthSpin.add(patch.mesh);
  $('#attrib').classList.remove('hidden');
  patch.loading = false;
}
function removePatch() {
  if (!patch.mesh) return;
  earthSpin.remove(patch.mesh);
  patch.mesh.geometry.dispose();
  const u = patch.mesh.material.uniforms;
  u.uMap.value.dispose();
  u.uMask.value.dispose();
  u.uEdge.value.dispose();
  patch.mesh.material.dispose();
  patch.mesh = null;
  $('#attrib').classList.add('hidden');
}

// ───────────────────────── 画面布局 ─────────────────────────
const view = { zoomT: 0, zoomTarget: 0, zoomR: 6, zoomRTarget: 6, albumR0: 6, dim: 1, dimTarget: 1 };

function visibleSize(z) {
  const h = 2 * (CAM_Z - z) * Math.tan((FOV * DEG) / 2);
  return { h, w: h * camera.aspect };
}
// 整粒地球放在画面中间，直径约占画面高度（或宽度，取小的）的 60%
function globeRadius() {
  const { h, w } = visibleSize(0);
  return w < h ? w * 0.42 : Math.min(h, w) * 0.3; // 手机竖屏：地球占宽度约 84%
}
// 放大看一个国家时，地球要多大：让国家占画面高度约 42%
function zoomRadiusFor(c) {
  const [[w, s], [e, n]] = c.viewBounds;
  let lonSpan = e - w;
  if (lonSpan < 0) lonSpan += 360;
  const latSpan = n - s;
  const ext = Math.max(latSpan, lonSpan * Math.cos(((s + n) / 2) * DEG), 1.2) * DEG;
  const vs = visibleSize(0);
  return clamp((Math.min(vs.h, vs.w * 1.15) * 0.42) / ext, globeRadius() * 1.8, 90);
}
function layoutGlobe() {
  const S = globeRadius();
  const yN = -visibleSize(0).h * 0.015;
  const t = view.zoomT;
  const k = t * t * (3 - 2 * t);
  const R = view.zoomR;
  const scale = Math.exp(lerp(Math.log(S), Math.log(R), k));
  const { h } = visibleSize(0);
  globeRoot.scale.setScalar(scale);
  // 放大时：国家正对镜头、在画面中间（从上往下看）
  globeRoot.position.set(0, lerp(yN, -h * 0.03, k), lerp(0, -scale, k));
}

// ───────────────────────── 控制状态 ─────────────────────────
const START_LON = 101.7;
const normalTilt = (lat) => lat * DEG * 0.85; // 让这个纬度差不多正对着镜头
const ctrl = {
  spin: lonToSpin(START_LON),
  tilt: normalTilt(4),
  spinVel: 0,
  tiltVel: 0,
  shownSpin: lonToSpin(START_LON),
  shownTilt: normalTilt(4),
  lastInteract: performance.now(),
};
const TILT_MIN = -1.35;
const TILT_MAX = 1.35;

// ───────────────────────── 相册：放大到国家，照片散落在旁边 ─────────────────────────
const photoGroup = new THREE.Group();
scene.add(photoGroup);
const album = { open: false, country: null, items: [], leaving: [], mode: 'scatter', orbit: 0, orbitVel: 0, token: 0 };

const albumSparkles = makePoints(380, (i, v, col) => {
  const a = Math.random() * TAU;
  const r = 0.9 + Math.random() * 3.4;
  v.set(Math.cos(a) * r * 1.4, Math.sin(a) * r * 0.85, 0.3 + Math.random() * 2.6);
  col.set(Math.random() < 0.6 ? 0xffffff : 0xcfe6ff);
  return 3 + Math.random() * 9;
}, { flare: 1, twinkle: 0.6 });
albumSparkles.material.uniforms.uAlpha.value = 0;
albumSparkles.renderOrder = 13;
scene.add(albumSparkles);

const glowFrag = /* glsl */ `
  uniform float uTime; uniform vec2 uSize; uniform vec2 uInner; uniform float uPhase; uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    vec2 q = abs(p) - uInner;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float glow = exp(-max(d, 0.0) * 16.0) * step(-0.02, d);
    float pulse = 0.7 + 0.3 * sin(uTime * 2.3 + uPhase);
    float ang = atan(p.y, p.x);
    float sweep = pow(0.5 + 0.5 * sin(ang - uTime * 1.7 + uPhase), 10.0);
    vec3 col = vec3(0.75, 0.86, 1.0) * glow * pulse * 0.6 + vec3(1.0) * glow * sweep;
    float a = glow * (0.45 * pulse + 0.8 * sweep) * uOpacity;
    gl_FragColor = vec4(col * uOpacity, a);
  }`;

// 圆角矩形的距离函数（照片、玻璃框、影子共用）
const RRECT_GLSL = /* glsl */ `
  float rrect(vec2 p, vec2 hs, float r) {
    vec2 q = abs(p) - hs + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }`;
const PLANE_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

function makePhotoItem(rec, t) {
  const aspect = t.image.width / t.image.height || 1.5;
  // 照片：圆角 + 一道很淡的玻璃反光
  const mat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: t }, uOpacity: { value: 0 }, uSize: { value: new THREE.Vector2(aspect, 1) } },
    vertexShader: PLANE_VERT,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uOpacity; uniform vec2 uSize; varying vec2 vUv;
      ${RRECT_GLSL}
      void main() {
        vec2 p = (vUv - 0.5) * uSize;
        float d = rrect(p, uSize * 0.5, 0.035);
        float a = 1.0 - smoothstep(-0.003, 0.002, d);
        vec3 col = texture2D(uMap, vUv).rgb;
        float glare = smoothstep(0.18, 0.0, abs(vUv.x - vUv.y * 0.8 - 0.05)) * 0.07;
        col += glare;
        gl_FragColor = vec4(col, a * uOpacity);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(aspect, 1), mat);
  // 磨砂玻璃边框
  const fw = aspect + 0.12;
  const fh = 1.12;
  const frame = new THREE.Mesh(
    new THREE.PlaneGeometry(fw, fh),
    new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 }, uSize: { value: new THREE.Vector2(fw, fh) }, uToon: TOON },
      vertexShader: PLANE_VERT,
      fragmentShader: /* glsl */ `
        uniform float uOpacity; uniform vec2 uSize; uniform float uToon; varying vec2 vUv;
        ${RRECT_GLSL}
        void main() {
          vec2 p = (vUv - 0.5) * uSize;
          float d = rrect(p, uSize * 0.5, 0.07);
          float inside = 1.0 - smoothstep(-0.003, 0.002, d);
          float rim = (1.0 - smoothstep(0.0, 0.012, abs(d + 0.006))) * 0.55;
          float top = smoothstep(-0.6, 0.6, p.y) * 0.12;
          vec3 col = vec3(0.86, 0.92, 1.0);
          float a = (0.16 + top) * inside + rim * inside;
          if (uToon > 0.5) { col = vec3(1.0, 0.98, 0.96); a = inside; } // 卡通：白色贴纸边
          gl_FragColor = vec4(col, a * uOpacity);
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  frame.position.z = -0.004;
  mesh.add(frame);
  // 柔和的影子，让照片看起来浮在地图上面
  const sw = aspect + 0.8;
  const sh = 1.8;
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(sw, sh),
    new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 }, uSize: { value: new THREE.Vector2(sw, sh) }, uHalf: { value: new THREE.Vector2(fw / 2, fh / 2) }, uToon: TOON },
      vertexShader: PLANE_VERT,
      fragmentShader: /* glsl */ `
        uniform float uOpacity; uniform vec2 uSize; uniform vec2 uHalf; uniform float uToon; varying vec2 vUv;
        ${RRECT_GLSL}
        void main() {
          vec2 p = (vUv - 0.5) * uSize;
          float d = rrect(p, uHalf, 0.08);
          float a = (1.0 - smoothstep(-0.06, 0.3, d)) * 0.5;
          vec3 sc = uToon > 0.5 ? vec3(0.25, 0.10, 0.45) : vec3(0.0, 0.01, 0.03);
          gl_FragColor = vec4(sc, a * uOpacity);
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  shadow.position.set(0.06, -0.1, -0.03);
  mesh.add(shadow);
  const m = 0.22;
  const glowMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: new THREE.Vector2(aspect + m * 2, 1 + m * 2) },
      uInner: { value: new THREE.Vector2(aspect / 2 + 0.06, 0.56) },
      uPhase: { value: Math.random() * TAU },
      uOpacity: { value: 0 },
    },
    vertexShader: PLANE_VERT,
    fragmentShader: glowFrag,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(aspect + m * 2, 1 + m * 2), glowMat);
  glow.position.z = -0.01;
  mesh.add(glow);
  // 照片一定要画在卫星图之后，框和影子才不会被盖掉
  shadow.renderOrder = 10;
  frame.renderOrder = 11;
  glow.renderOrder = 11;
  mesh.renderOrder = 12;
  mesh.scale.setScalar(0.01);
  return {
    rec, tex: t, mesh, frame, shadow, glow, aspect, opacity: 0,
    seed: { ja: Math.random() - 0.5, rr: 0.9 + Math.random() * 0.22, z: 0.7 + Math.random() * 1.7, tz: (Math.random() - 0.5) * 0.32 },
    target: { pos: new THREE.Vector3(), rot: new THREE.Euler(), scale: 1, opacity: 1 },
  };
}

function disposeItem(it) {
  it.mesh.geometry.dispose();
  it.mesh.material.dispose();
  it.frame.geometry.dispose();
  it.frame.material.dispose();
  it.shadow.geometry.dispose();
  it.shadow.material.dispose();
  it.glow.geometry.dispose();
  it.glow.material.dispose();
  it.tex.dispose();
  if (it.url.startsWith('blob:')) URL.revokeObjectURL(it.url);
  photoGroup.remove(it.mesh);
}

async function openAlbum(c, { keepMode = false, focus = null } = {}) {
  const token = ++album.token;
  const prevMode = album.mode;
  const already = album.open && album.country === c;
  if (album.open) clearAlbumItems(false);
  album.open = true;
  album.country = c;
  album.mode = keepMode ? prevMode : 'scatter';
  if (!keepMode) { album.orbit = 0; album.orbitVel = 0; }
  // 转到国家（或搜索的城市）正上方，然后放大；刚存完照片就留在原来的画面
  const stay = already && keepMode && !focus;
  const center = focus ? [focus.lon, focus.lat] : c.viewCenter;
  if (!stay) {
    ctrl.spin = ctrl.shownSpin + wrapAngle(lonToSpin(center[0]) - ctrl.shownSpin);
    ctrl.tilt = center[1] * DEG;
    ctrl.spinVel = 0;
    const R0 = zoomRadiusFor(c);
    const R = focus ? Math.max(R0, visibleSize(0).h / (5 * DEG)) : R0; // 搜城市：放大到看得清那个城市
    view.zoomRTarget = R;
    if (!already) { view.zoomR = R; view.albumR0 = R0; }
  }
  album.pendingCard = focus; // 飞到城市后，自动打开它的上传卡片
  view.zoomTarget = 1;
  view.dimTarget = 1;
  setHover(null);
  drawHover(c, true);
  closeSavePanel();
  updateAlbumUI();
  if (!already) { loadPatch(c, view.zoomR, center); patch.at = { lon: center[0], lat: center[1], R: view.zoomR }; cities.show(c); }

  const recs = (await store.list(c.key)).sort((a, b) => a.addedAt - b.addedAt);
  if (token !== album.token) return;
  const items = await Promise.all(recs.map(async (rec) => {
    const url = rec.blob ? URL.createObjectURL(rec.blob) : `thumbs/${rec.id}.jpg`;
    const t = await loader.loadAsync(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    const it = makePhotoItem(rec, t);
    it.url = url;
    it.mesh.position.set(0, -visibleSize(0).h * 0.03, 0); // 从国家中间飞出来
    return it;
  }));
  if (token !== album.token) { items.forEach(disposeItem); return; }
  album.items = items;
  items.forEach((it) => photoGroup.add(it.mesh));
  cities.restyle(cityCounts());
  updateAlbumUI();
}

function clearAlbumItems(flyHome) {
  const leaving = album.items;
  album.items = [];
  if (!flyHome) { leaving.forEach(disposeItem); return; }
  for (const it of leaving) {
    it.target.pos.set(0, -visibleSize(0).h * 0.03, 0);
    it.target.scale = 0.01;
    it.target.opacity = 0;
  }
  album.leaving.push(...leaving);
  setTimeout(() => {
    for (const it of leaving) disposeItem(it);
    album.leaving = album.leaving.filter((x) => !leaving.includes(x));
  }, 800);
}

// 飞进国家后：可以放大缩小、拖动地图
const ZOOM_MAX = 900;
function zoomBy(f) {
  if (!album.open) return;
  view.zoomRTarget = clamp(view.zoomRTarget * f, view.albumR0 * 0.55, ZOOM_MAX);
}
function panBy(dx, dy) {
  // 拖多少像素 → 地球转多少角度（放得越大转得越少，地图会跟着手指走）
  const k = visibleSize(0).h / innerHeight / view.zoomR;
  ctrl.spin += dx * k;
  ctrl.tilt = clamp(ctrl.tilt + dy * k, -1.5, 1.5);
}
function viewCenter() {
  let lon = (-(ctrl.shownSpin + Math.PI / 2) / DEG) % 360;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  return [lon, ctrl.shownTilt / DEG];
}

// 这个国家里，每个城市有几张照片
function cityCounts() {
  const m = new Map();
  for (const it of album.items) if (it.rec.city) m.set(it.rec.city.id, (m.get(it.rec.city.id) || 0) + 1);
  return m;
}

function closeAlbum() {
  if (!album.open) return;
  closeCityCard();
  album.token++;
  patch.token++;
  patch.loading = false;
  patch.at = null;
  closeLightbox();
  clearAlbumItems(true);
  const c = album.country;
  cities.hide();
  album.open = false;
  ctrl.spinVel = 0;
  ctrl.tiltVel = 0;
  hovered = undefined;
  setHover(null);
  view.zoomTarget = 0;
  view.dimTarget = 1;
  ctrl.tilt = clamp(normalTilt(c.viewCenter[1]), TILT_MIN, TILT_MAX);
  ctrl.lastInteract = performance.now();
  setTimeout(() => { if (!album.open) removePatch(); }, 900);
  updateAlbumUI();
}

function setAlbumMode(mode) {
  if (!album.open || album.mode === mode) return;
  album.mode = mode;
  view.dimTarget = mode === 'grid' ? 0.35 : 1;
  updateAlbumUI();
}

function albumTargets(dt) {
  const n = album.items.length;
  if (!n) return;
  if (album.mode === 'scatter') {
    const userTurning = hand.gesture === 'open' || drag.active;
    if (!userTurning) {
      album.orbit += album.orbitVel * dt;
      album.orbitVel *= Math.exp(-dt * 2.5);
      album.orbit += dt * 0.04; // 很慢地自己飘
    }
    // 有城市的照片：围在那个城市旁边；没指定城市的：围着整个国家
    const groups = new Map();
    const loose = [];
    for (const it of album.items) {
      const id = it.rec.city?.id;
      if (id) { if (!groups.has(id)) groups.set(id, []); groups.get(id).push(it); }
      else loose.push(it);
    }
    for (const list of groups.values()) {
      const c0 = list[0].rec.city;
      const anchor = earthSpin.localToWorld(latLonToLocal(c0.lon, c0.lat, 1.0)).project(camera);
      const m = list.length;
      list.forEach((it, j) => {
        const s = it.seed;
        const { h, w } = visibleSize(s.z);
        const ax = (anchor.x * w) / 2;
        const ay = (anchor.y * h) / 2;
        const sc = Math.min(h, w * 1.3) * 0.072 * clamp(Math.sqrt(4 / m), 0.65, 1);
        let x;
        let y;
        if (m === 1) {
          // 一张：放在城市右上方，不盖住城市名字
          x = ax + sc * 1.1;
          y = ay + sc * 1.0;
        } else {
          // 几张：围成一圈，中间留给城市
          const a = (j / m) * TAU + album.orbit + s.ja * 0.4;
          const r = sc * (1.05 + 0.1 * m);
          x = ax + Math.cos(a) * r * 1.25;
          y = ay + Math.sin(a) * r * 0.9;
        }
        it.target.pos.set(x, y, s.z);
        it.target.rot.set(0, 0, s.tz);
        it.target.scale = sc;
        it.target.opacity = 1;
      });
    }
    const nl = loose.length;
    const shrink = clamp(Math.sqrt(9 / Math.max(1, nl)), 0.5, 1);
    loose.forEach((it, i) => {
      const n = nl;
      const s = it.seed;
      const { h, w } = visibleSize(s.z);
      const portrait = w < h;
      const rx = portrait ? w * 0.28 : Math.min(w * 0.40, h * 0.7);
      const ry = portrait ? h * 0.3 : h * 0.32;
      const ring = n > 9 && i % 2 ? 0.78 : 1.06;
      const a = (i / n) * TAU + (s.ja * TAU * 0.5) / n + album.orbit;
      const k = s.rr * ring;
      const x = Math.cos(a) * rx * k;
      const y = Math.sin(a) * ry * k - h * 0.06;
      it.target.pos.set(x, y, s.z);
      it.target.rot.set(-y / h * 0.35, x / w * 0.5, s.tz);
      it.target.scale = Math.min(h, w * 1.3) * 0.155 * shrink;
      it.target.opacity = 1;
    });
  } else {
    const zG = 1.8;
    const { h, w } = visibleSize(zG);
    const areaW = w * 0.9;
    const areaH = h * 0.6;
    const cy = -h * 0.04;
    let best = { cols: 1, cell: 0 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const cell = Math.min(areaW / cols / 1.4, areaH / rows);
      if (cell > best.cell) best = { cols, cell };
    }
    const cols = best.cols;
    const rows = Math.ceil(n / cols);
    const cellW = areaW / cols;
    const cellH = areaH / rows;
    album.items.forEach((it, i) => {
      const row = Math.floor(i / cols);
      const inRow = row === rows - 1 ? n - row * cols : cols;
      const col = i - row * cols;
      it.target.pos.set((col - (inRow - 1) / 2) * cellW, cy + ((rows - 1) / 2 - row) * cellH, zG);
      it.target.rot.set(0, 0, 0);
      it.target.scale = Math.min(cellH * 0.84, (cellW * 0.88) / it.aspect);
      it.target.opacity = 1;
    });
  }
}

function updateItems(list, dt, t) {
  const k = ease(dt, 5.5);
  for (const it of list) {
    it.mesh.position.lerp(it.target.pos, k);
    it.mesh.rotation.x += wrapAngle(it.target.rot.x - it.mesh.rotation.x) * k;
    it.mesh.rotation.y += wrapAngle(it.target.rot.y - it.mesh.rotation.y) * k;
    it.mesh.rotation.z += wrapAngle(it.target.rot.z - it.mesh.rotation.z) * k;
    it.mesh.scale.setScalar(lerp(it.mesh.scale.x, it.target.scale, k));
    it.opacity = lerp(it.opacity, it.target.opacity, k);
    it.mesh.material.uniforms.uOpacity.value = it.opacity;
    it.frame.material.uniforms.uOpacity.value = it.opacity;
    it.shadow.material.uniforms.uOpacity.value = it.opacity;
    it.glow.material.uniforms.uOpacity.value = it.opacity;
    it.glow.material.uniforms.uTime.value = t;
  }
}

// ───────────────────────── 界面 ─────────────────────────
const hintEl = $('#hint');
function updateHint() {
  if (lightbox.open) { hintEl.textContent = t('hintLightbox'); return; }
  if (save.open) { hintEl.textContent = t('hintSave'); return; }
  if (!album.open) {
    hintEl.textContent = hand.on
      ? t('hintGlobeHand')
      : t(IS_MOBILE ? 'hintGlobeMobile' : GESTURES ? 'hintGlobe' : 'hintGlobeNoHand');
  } else if (album.mode === 'scatter') {
    hintEl.textContent = hand.on
      ? t('hintScatterHand')
      : t(IS_MOBILE ? 'hintScatterMobile' : 'hintScatter');
  } else {
    hintEl.textContent = hand.on
      ? t('hintGridHand')
      : t(IS_MOBILE ? 'hintGridMobile' : 'hintGrid');
  }
}

function updateStats() {
  if (fpUI) return fpUI.afterChange(false);
  let total = 0;
  for (const v of counts.values()) total += v;
  $('#stats').textContent = t('stats', { c: counts.size, p: total });
}

function updateAlbumUI() {
  document.body.classList.toggle('album', album.open);
  document.body.classList.toggle('zoomed', album.open);
  $('#albumBar').classList.toggle('hidden', !album.open);
  $('#saveBtn').classList.toggle('hidden', album.open);
  if (album.open) {
    const n = album.items.length || counts.get(album.country.key) || 0;
    $('#albumTitle').textContent = cname(album.country);
    $('#albumSub').textContent = t('nPhotos', { n });
    $('#layoutBtn').textContent = t(album.mode === 'scatter' ? 'toGrid' : 'toScatter');
    $('#layoutBtn').classList.toggle('hidden', n === 0);
    $('#albumEmpty').classList.toggle('hidden', n !== 0);
  } else {
    $('#albumEmpty').classList.add('hidden');
  }
  updateHint();
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

// 城市：名字（看现在是中文还是英文）、这个国家有哪些城市
const cityName = (city) => (city ? (getLang() === 'zh' ? city.zh || city.en : city.en) : '');
function citiesOfCountry(c) {
  const a3 = c.info.a3;
  return places.cities
    .filter((x) => x[6] === a3 || (a3 === 'SDS' && x[6] === 'SSD'))
    .map((x) => ({ id: `${x[6]}:${x[0]}`, en: x[0], zh: x[1], lon: x[2], lat: x[3], pop: x[4], cap: x[5] }))
    .sort((a, b) => (b.cap === 2) - (a.cap === 2) || b.pop - a.pop);
}

// 保存照片面板
const save = { open: false, picked: null, city: null };
function openSavePanel(preset) {
  save.open = true;
  $('#savePanel').classList.remove('hidden');
  if (preset) pickCountry(preset);
  renderCountryList();
  updateHint();
}
function closeSavePanel() {
  if (!save.open) return;
  save.open = false;
  $('#savePanel').classList.add('hidden');
  updateHint();
}
function refreshPickButton() {
  const c = save.picked;
  $('#pickedName').textContent = c ? (save.city ? `${cityName(save.city)}, ${cname(c)}` : cname(c)) : '—';
  $('#pickFiles').disabled = !c;
  $('#pickFiles').textContent = c ? t('pickFilesFor', { x: save.city ? cityName(save.city) : cname(c) }) : t('pickFiles');
}
function pickCountry(c) {
  if (save.picked !== c) { save.city = null; $('#citySearch').value = ''; }
  save.picked = c;
  $('#cityPick').classList.toggle('hidden', !c);
  refreshPickButton();
  renderCountryList();
  renderCityList();
}
function pickCity(city) {
  save.city = city;
  refreshPickButton();
  renderCityList();
}
function renderCityList() {
  const list = $('#cityList');
  list.innerHTML = '';
  const c = save.picked;
  if (!c) return;
  const q = $('#citySearch').value.trim().toLowerCase();
  const whole = document.createElement('div');
  whole.textContent = t('wholeCountry');
  if (!save.city) whole.classList.add('sel');
  whole.onclick = () => pickCity(null);
  list.appendChild(whole);
  const rows = citiesOfCountry(c).filter((x) => !q || x.en.toLowerCase().includes(q) || (x.zh && x.zh.includes(q))).slice(0, 80);
  for (const city of rows) {
    const d = document.createElement('div');
    d.textContent = cityName(city);
    if (save.city?.id === city.id) d.classList.add('sel');
    d.onclick = () => pickCity(city);
    list.appendChild(d);
  }
}
function renderCountryList() {
  const q = $('#countrySearch').value.trim().toLowerCase();
  const list = $('#countryList');
  list.innerHTML = '';
  const zh = getLang() === 'zh';
  const rows = countries
    .filter((c) => !q || c.info.en.toLowerCase().includes(q) || c.info.zh.includes(q) || c.name.toLowerCase().includes(q))
    .sort((a, b) => cname(a).localeCompare(cname(b), zh ? 'zh-Hans-CN' : 'en'))
    .slice(0, 200);
  for (const c of rows) {
    const d = document.createElement('div');
    d.textContent = cname(c);
    if (counts.has(c.key)) {
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = t('nPhotos', { n: counts.get(c.key) });
      d.appendChild(n);
    }
    if (save.picked === c) d.classList.add('sel');
    d.onclick = () => { pickCountry(c); focusCountry(c); };
    list.appendChild(d);
  }
}
function focusCountry(c) {
  ctrl.spin = ctrl.shownSpin + wrapAngle(lonToSpin(c.centroid[0]) - ctrl.shownSpin);
  ctrl.tilt = clamp(normalTilt(c.centroid[1]), TILT_MIN, TILT_MAX);
  ctrl.spinVel = 0;
  ctrl.lastInteract = performance.now();
}

// 选照片：记住要存到哪个国家、哪个城市
let fileTarget = null;
function chooseFilesFor(c, city = null) {
  if (NATIVE) { closeSavePanel(); fpUI.importPick(c ? { c, city } : null); return; }
  fileTarget = { c, city };
  $('#fileInput').value = '';
  $('#fileInput').click();
}

async function saveFiles(files, c, city = null) {
  let n = 0;
  toast(t('saving'));
  const cityRec = city ? { id: city.id, en: city.en, zh: city.zh, lon: city.lon, lat: city.lat } : null;
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
      const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * s);
      cv.height = Math.round(bmp.height * s);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      bmp.close?.();
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.88));
      await store.add({
        country: c.key, countryName: c.info.en, city: cityRec,
        name: f.name, blob, w: cv.width, h: cv.height, addedAt: Date.now(), taken: f.lastModified,
      });
      n++;
    } catch (e) {
      console.warn('这张照片打不开', f.name, e);
    }
  }
  if (!n) { toast(t('badFiles')); return; }
  toast(t('saved', { n, x: city ? cityName(city) : cname(c) }));
  closeCityCard();
  await refreshCounts();
  openAlbum(c, { keepMode: album.open && album.country === c });
}

async function refreshCounts() {
  counts = await store.counts();
  drawBase();
  rebuildMarkers();
  updateStats();
  if (save.open) renderCountryList();
}

// 单张放大
const lightbox = { open: false, item: null };
function openLightbox(it) {
  lightbox.open = true;
  lightbox.item = it;
  const video = it.rec.kind === 'video';
  const full = it.rec.file ? `media/${it.rec.file}` : it.url; // app 里看原图 / 原视频
  $('#lbImg').classList.toggle('hidden', video);
  $('#lbVideo').classList.toggle('hidden', !video);
  if (video) { $('#lbVideo').src = full; $('#lbVideo').play().catch(() => {}); }
  else $('#lbImg').src = full;
  const d = new Date(it.rec.taken || it.rec.addedAt);
  const c = byKey.get(it.rec.country);
  const where = [it.rec.city ? cityName(it.rec.city) : '', c ? cname(c) : it.rec.countryName].filter(Boolean).join(getLang() === 'zh' ? '，' : ', ');
  $('#lbCap').textContent = `${where} · ${d.toLocaleDateString(getLang() === 'zh' ? 'zh-CN' : 'en-GB')}`;
  $('#lightbox').classList.remove('hidden');
  updateHint();
}
function closeLightbox() {
  if (!lightbox.open) return;
  lightbox.open = false;
  lightbox.item = null;
  $('#lbVideo').pause();
  $('#lbVideo').removeAttribute('src');
  $('#lightbox').classList.add('hidden');
  updateHint();
}

// 按钮
$('#saveBtn').onclick = () => (NATIVE ? fpUI.importPick() : save.open ? closeSavePanel() : openSavePanel(hovered));
$('#sortBtn').onclick = () => fpUI.openSorter();
$('#shareBtn').onclick = () => album.country && fpUI.shareCard(album.country);
$('#ccShare').onclick = () => cityCard.city && album.country && fpUI.shareCard(album.country, cityCard.city);
$('#saveClose').onclick = closeSavePanel;
$('#countrySearch').oninput = renderCountryList;
$('#citySearch').oninput = renderCityList;
$('#pickFiles').onclick = () => save.picked && chooseFilesFor(save.picked, save.city);
$('#fileInput').onchange = (e) => { const files = [...e.target.files]; if (files.length && fileTarget) saveFiles(files, fileTarget.c, fileTarget.city); };
$('#backBtn').onclick = closeAlbum;
$('#layoutBtn').onclick = () => setAlbumMode(album.mode === 'scatter' ? 'grid' : 'scatter');
$('#addHere').onclick = () => album.country && chooseFilesFor(album.country);
$('#addEmpty').onclick = () => album.country && chooseFilesFor(album.country);
$('#lbClose').onclick = closeLightbox;
$('#lightbox').onclick = (e) => { if (e.target.id === 'lightbox') closeLightbox(); };
$('#lbDelete').onclick = async () => {
  const it = lightbox.item;
  if (!it) return;
  if (!confirm(t('confirmDelete'))) return;
  await store.remove(it.rec.id);
  closeLightbox();
  await refreshCounts();
  if (album.open) openAlbum(album.country, { keepMode: true });
  if (fpUI?.sorterOpen) fpUI.openSorter();
};
$('#handBtn').onclick = () => (hand.on ? stopHand() : startHand());
if (!GESTURES) $('#handBtn').style.display = 'none';

// 城市小卡片：点城市（或城市的小点）后出现，可以上传照片到这个城市
const cityCard = { open: false, city: null };
function cityPhotoCount(city) {
  return album.items.filter((it) => it.rec.city?.id === city.id).length;
}
function openCityCard(city, px, py) {
  cityCard.open = true;
  cityCard.city = city;
  const el = $('#cityCard');
  $('#ccName').textContent = cityName(city);
  const n = cityPhotoCount(city);
  $('#ccSub').textContent = n ? t('nPhotos', { n }) : t('noPhotos');
  el.classList.remove('hidden');
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const x = clamp(px, w / 2 + 10, innerWidth - w / 2 - 10);
  const y = clamp(py, h + 70, innerHeight - 20);
  el.style.left = x + 'px';
  el.style.top = y + 'px';
}
function closeCityCard() {
  cityCard.open = false;
  cityCard.city = null;
  $('#cityCard').classList.add('hidden');
}
$('#ccClose').onclick = closeCityCard;
$('#zoomIn').onclick = () => zoomBy(1.7);
$('#zoomOut').onclick = () => zoomBy(1 / 1.7);
$('#ccAdd').onclick = () => cityCard.city && album.country && chooseFilesFor(album.country, cityCard.city);

// ───── 搜索：国家或城市（中文、英文都可以）─────
const a3ToCountry = new Map(countries.map((c) => [c.info.a3, c]));
if (a3ToCountry.has('SDS')) a3ToCountry.set('SSD', a3ToCountry.get('SDS'));
const toCityRec = (x) => ({ id: `${x[6]}:${x[0]}`, en: x[0], zh: x[1], lon: x[2], lat: x[3], pop: x[4], cap: x[5] });
const search = { results: [], sel: 0 };
// 按开头找：打 C → C 开头的国家（按字母排）和 C 开头的大城市（按人口排）
// 名字里任何一个词的开头也算（例如 York → New York）；打 3 个字以上，名字中间有也会找出来
function matchScore(names, q, ql) {
  let best = 9;
  for (const n of names) {
    if (!n) continue;
    const nl = n.toLowerCase();
    if (nl.startsWith(ql) || n.startsWith(q)) best = Math.min(best, 0);
    else if (nl.split(/[\s\-'’.()]+/).some((w) => w.startsWith(ql))) best = Math.min(best, 1);
    else if (q.length >= 3 && (nl.includes(ql) || n.includes(q))) best = Math.min(best, 2);
    else if (/[一-鿿]/.test(q) && q.length >= 2 && n.includes(q)) best = Math.min(best, 2);
  }
  return best;
}
function runSearch(q) {
  q = q.trim();
  const ql = q.toLowerCase();
  if (!q) return [];
  const zh = getLang() === 'zh';
  const cs = [];
  for (const c of countries) {
    const sc = matchScore([c.info.zh, c.info.en, c.name], q, ql);
    if (sc < 9) cs.push({ type: 'country', c, score: sc });
  }
  cs.sort((a, b) => a.score - b.score || cname(a.c).localeCompare(cname(b.c), zh ? 'zh-Hans-CN' : 'en'));
  const ct = [];
  for (const x of places.cities) {
    const sc = matchScore([x[1], x[0]], q, ql);
    if (sc < 9) {
      const c = a3ToCountry.get(x[6]) || a3ToCountry.get(x[7]);
      if (c) ct.push({ type: 'city', c, city: toCityRec(x), score: sc });
    }
  }
  ct.sort((a, b) => a.score - b.score || b.city.pop - a.city.pop);
  // 国家最多 8 个，城市最多 6 个（打越多字，城市越多）
  const nCountry = Math.min(cs.length, 8);
  const nCity = q.length === 1 ? 5 : 8;
  return [...cs.slice(0, nCountry), ...ct.slice(0, nCity)];
}
function renderSearch() {
  const box = $('#searchResults');
  const q = $('#searchInput').value.trim();
  document.body.classList.toggle('searching', !!q);
  if (!q) { box.classList.add('hidden'); return; }
  search.results = runSearch(q);
  search.sel = 0;
  box.innerHTML = '';
  if (!search.results.length) {
    box.innerHTML = `<div class="none">${t('searchNone')}</div>`;
  }
  search.results.forEach((r, i) => {
    const d = document.createElement('div');
    d.className = 'r' + (i === 0 ? ' on' : '');
    const n = r.type === 'country' ? counts.get(r.c.key) || 0 : 0;
    d.innerHTML = `<span class="ico">${r.type === 'country' ? '🌍' : '📍'}</span><span class="nm"></span><span class="sub"></span>`;
    d.querySelector('.nm').textContent = r.type === 'country' ? cname(r.c) : cityName(r.city);
    d.querySelector('.sub').textContent = r.type === 'country' ? (n ? t('nPhotos', { n }) : '') : cname(r.c);
    d.onmousedown = (e) => { e.preventDefault(); goSearch(r); };
    box.appendChild(d);
  });
  box.classList.remove('hidden');
}
function goSearch(r) {
  if (!r) return;
  $('#searchInput').value = '';
  $('#searchResults').classList.add('hidden');
  document.body.classList.remove('searching');
  $('#searchInput').blur();
  closeLightbox();
  closeSavePanel();
  closeCityCard();
  const go = () => openAlbum(r.c, { focus: r.type === 'city' ? r.city : null });
  if (album.open && album.country !== r.c) { closeAlbum(); setTimeout(go, 1000); } // 先退出来，再飞去新的地方
  else go();
}
$('#searchInput').addEventListener('input', renderSearch);
$('#searchInput').addEventListener('focus', renderSearch);
$('#searchInput').addEventListener('blur', () => setTimeout(() => { $('#searchResults').classList.add('hidden'); document.body.classList.remove('searching'); }, 150));
$('#searchInput').addEventListener('keydown', (e) => {
  const rows = [...$('#searchResults').querySelectorAll('.r')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    search.sel = clamp(search.sel + (e.key === 'ArrowDown' ? 1 : -1), 0, Math.max(0, rows.length - 1));
    rows.forEach((d, i) => d.classList.toggle('on', i === search.sel));
  } else if (e.key === 'Enter') {
    goSearch(search.results[search.sel]);
  } else if (e.key === 'Escape') {
    $('#searchInput').value = '';
    $('#searchResults').classList.add('hidden');
    $('#searchInput').blur();
  }
});
addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); $('#searchInput').focus(); }
});

// 中文 / English 切换
function refreshLanguage() {
  applyI18n();
  if (NATIVE) $('#saveBtn').textContent = t('saveApp');
  markSeg('#langBtn', getLang());
  markSeg('#styleBtn', TOON.value > 0.5 ? 'fun' : 'real');
  $('#handBtn').textContent = t(hand.on ? 'handOff' : 'hand');
  $('#gestureLabel').textContent = t(GESTURE_KEY[hand.gesture] || 'gNone');
  updateStats();
  updateAlbumUI();
  refreshPickButton();
  if (save.open) { renderCountryList(); renderCityList(); }
  if (cityCard.open) { $('#ccName').textContent = cityName(cityCard.city); const n = cityPhotoCount(cityCard.city); $('#ccSub').textContent = n ? t('nPhotos', { n }) : t('noPhotos'); }
  if (typeof cities !== 'undefined') cities.restyle();
  fpUI?.refreshLanguage();
}
// 「中文 / EN」「写实 / 好玩」：现在用的那个亮起来；点哪一边就换到哪一边，点中间就切换
function markSeg(sel, v) {
  $(sel).querySelectorAll('.seg').forEach((el) => el.classList.toggle('active', el.dataset.v === v));
}
function segPick(e, cur, a, b) {
  const v = e.target.closest('.seg')?.dataset.v;
  return v || (cur === a ? b : a);
}
$('#langBtn').onclick = (e) => {
  const v = segPick(e, getLang(), 'zh', 'en');
  if (v !== getLang()) { setLang(v); refreshLanguage(); }
};

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (fpUI?.visitedOpen) return;
  if (e.key === 'Escape') { if (lightbox.open) closeLightbox(); else if (cityCard.open) closeCityCard(); else if (save.open) closeSavePanel(); else closeAlbum(); }
  if (e.key === 'g' && album.open) setAlbumMode(album.mode === 'scatter' ? 'grid' : 'scatter');
});

// 拖照片进来也能存
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
  const c = album.open ? album.country : save.picked || hovered;
  if (!files.length) return;
  if (!c) { toast(t('dropFirst')); openSavePanel(); return; }
  saveFiles(files, c, album.open ? cityCard.city : save.city);
});

// ───────────────────────── 鼠标 / 触控 ─────────────────────────
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const mouse = { x: 0, y: 0, inside: false };
const drag = { active: false, id: null, x: 0, y: 0, moved: 0 };
const canvasEl = renderer.domElement;

function rayFrom(px, py) {
  ndc.set((px / innerWidth) * 2 - 1, -(py / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return raycaster;
}
const tmpSphere = new THREE.Sphere();
const tmpHit = new THREE.Vector3();
function countryAtScreen(px, py) {
  if (album.open || view.zoomT > 0.05) return null;
  const rc = rayFrom(px, py);
  tmpSphere.set(globeRoot.position, globeRoot.scale.x);
  if (!rc.ray.intersectSphere(tmpSphere, tmpHit)) return null;
  const p = earthSpin.worldToLocal(tmpHit.clone()).normalize();
  const lat = Math.asin(clamp(p.y, -1, 1)) / DEG;
  let u = Math.atan2(p.z, -p.x) / TAU;
  if (u < 0) u += 1;
  return countryAt(u * 360 - 180, lat);
}
function photoAtScreen(px, py) {
  if (!album.open || !album.items.length) return null;
  const hits = rayFrom(px, py).intersectObjects(album.items.map((it) => it.mesh), false);
  if (!hits.length) return null;
  return album.items.find((it) => it.mesh === hits[0].object) || null;
}

function activate(px, py) {
  if (lightbox.open) return;
  if (album.open) {
    const it = photoAtScreen(px, py);
    if (it) { closeCityCard(); openLightbox(it); return; }
    const city = cities.pick(px, py);
    if (city) openCityCard(city, px, py);
    else closeCityCard();
    return;
  }
  const c = countryAtScreen(px, py);
  if (!c) return;
  if (save.open) { pickCountry(c); return; }
  openAlbum(c);
}

const pointers = new Map(); // 手机双指放大用
let pinchDist = 0;
canvasEl.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    drag.moved = 999; // 双指不算点击
  }
  if (pointers.size > 1) return;
  drag.active = true;
  drag.id = e.pointerId;
  drag.x = e.clientX;
  drag.y = e.clientY;
  drag.moved = 0;
  canvasEl.setPointerCapture(e.pointerId);
});
canvasEl.addEventListener('pointermove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  mouse.inside = true;
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist > 0 && album.open) zoomBy(d / pinchDist);
    pinchDist = d;
    return;
  }
  if (!drag.active || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  drag.x = e.clientX;
  drag.y = e.clientY;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  if (album.open) {
    if (album.mode === 'scatter') panBy(dx, dy);
  } else {
    const k = 3.6 / innerWidth;
    ctrl.spin += dx * k;
    ctrl.tilt = clamp(ctrl.tilt + dy * k, TILT_MIN, TILT_MAX);
    ctrl.spinVel = dx * k * 60;
    ctrl.lastInteract = performance.now();
  }
});
const endDrag = (e) => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchDist = 0;
  if (!drag.active || e.pointerId !== drag.id) return;
  drag.active = false;
  if (drag.moved < (e.pointerType === 'touch' ? 14 : 6)) activate(e.clientX, e.clientY);
};
canvasEl.addEventListener('pointerup', endDrag);
canvasEl.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinchDist = 0; drag.active = false; });
// 滚轮 / 触控板双指：放大缩小（飞进国家后才有）
canvasEl.addEventListener('wheel', (e) => {
  if (!album.open) return;
  e.preventDefault();
  const dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
  zoomBy(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0022)));
}, { passive: false });
canvasEl.addEventListener('pointerleave', () => { mouse.inside = false; });

// ───────────────────────── 手势追踪（MediaPipe Hand Landmarker） ─────────────────────────
const hand = {
  on: false,
  starting: false,
  landmarker: null,
  stream: null,
  lastVideoTime: -1,
  lastT: 0,
  gesture: 'none',
  cand: 'none',
  candN: 0,
  prevPalm: null,
  hist: [],
  lastSwipe: 0,
  lockUntil: 0,
  seenAt: 0,
  votes: [],
  hist2: [],
  cursor: { x: 0, y: 0, tx: undefined, ty: 0, visible: false },
};
const video = $('#cam');
const camCtx = $('#camDraw').getContext('2d');
const GESTURE_KEY = { open: 'gOpen', point: 'gPoint', two: 'gTwo', fist: 'gFist', other: 'gOther', none: 'gNone' };

async function startHand() {
  if (!GESTURES || hand.starting) return;
  hand.starting = true;
  $('#handBtn').textContent = t('handLoading');
  try {
    if (!hand.landmarker) {
      const { HandLandmarker, FilesetResolver } = await import(`${MP}/vision_bundle.mjs`);
      const fileset = await FilesetResolver.forVisionTasks(`${MP}/wasm`);
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: HAND_MODEL, delegate },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      try {
        hand.landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch {
        hand.landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
      }
    }
    hand.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
    video.srcObject = hand.stream;
    await video.play();
    hand.on = true;
    $('#camBox').classList.remove('hidden');
    $('#handBtn').textContent = t('handOff');
    $('#handBtn').classList.add('on');
    toast(t('handOn'));
  } catch (e) {
    console.error(e);
    toast(e?.name === 'NotAllowedError' ? t('noCam') : t('handFail', { x: e?.message || e }));
    $('#handBtn').textContent = t('hand');
  } finally {
    hand.starting = false;
    updateHint();
  }
}

function stopHand() {
  hand.on = false;
  hand.stream?.getTracks().forEach((t) => t.stop());
  hand.stream = null;
  $('#camBox').classList.add('hidden');
  $('#handBtn').textContent = t('hand');
  $('#handBtn').classList.remove('on');
  processHand(null, null, performance.now());
  updateHint();
}

// 用 3D 关节角度判断手指直不直（手指对着镜头也认得出来）
function bend(P, a, b, c) {
  const v1x = P[b].x - P[a].x, v1y = P[b].y - P[a].y, v1z = (P[b].z || 0) - (P[a].z || 0);
  const v2x = P[c].x - P[b].x, v2y = P[c].y - P[b].y, v2z = (P[c].z || 0) - (P[b].z || 0);
  const l = Math.hypot(v1x, v1y, v1z) * Math.hypot(v2x, v2y, v2z) || 1;
  return (v1x * v2x + v1y * v2y + v1z * v2z) / l; // 1 = 直，越小越弯
}
function fingerStraight(P, mcp) {
  // 两个关节都要够直
  return Math.min(bend(P, mcp, mcp + 1, mcp + 2), bend(P, mcp + 1, mcp + 2, mcp + 3));
}
// cur = 现在的手势：已经是这个手势时，标准放宽一点，免得在两个手势之间跳来跳去
function classify(lm, world, cur = 'none') {
  const P = world || lm;
  const s = [5, 9, 13, 17].map((m) => fingerStraight(P, m));
  const nStraight = (v) => s.filter((x) => x > v).length;
  if (cur === 'open' && nStraight(0.55) >= 4 - (s[3] > 0.3 ? 1 : 0) && Math.min(...s) > 0.3) return 'open';
  if (cur === 'point' && s[0] > 0.55 && s[1] < 0.62 && s[2] < 0.62 && s[3] < 0.62) return 'point';
  if (cur === 'fist' && Math.max(...s) < 0.55) return 'fist';
  if (cur === 'two' && s[0] > 0.55 && s[1] > 0.55 && s[2] < 0.62 && s[3] < 0.62) return 'two';
  const ext = s.map((v) => v > 0.72);
  const curled = s.map((v) => v < 0.45);
  if (ext[0] && ext[1] && ext[2] && ext[3]) return 'open';
  if (ext[0] && ext[1] && curled[2] && curled[3]) return 'two'; // ✌️ 食指 + 中指
  if (ext[0] && curled[1] && curled[2] && curled[3]) return 'point';
  if (s[0] > 0.6 && s[1] < 0.55 && s[2] < 0.55 && s[3] < 0.55 && s[0] - s[1] > 0.3) return 'point';
  if (curled[0] && curled[1] && curled[2] && curled[3]) return 'fist';
  return 'other';
}
function palmCenter(lm) {
  const ids = [0, 5, 9, 13, 17];
  let x = 0;
  let y = 0;
  for (const i of ids) { x += lm[i].x; y += lm[i].y; }
  return { x: x / ids.length, y: y / ids.length };
}

// One Euro 滤波：手不动时把抖动压掉，手快速移动时几乎不延迟
function oneEuro(minCutoff, beta, dCutoff = 1.2) {
  let x = null;
  let dx = 0;
  let t = 0;
  const alpha = (cut, dt) => { const r = TAU * cut * dt; return r / (r + 1); };
  return {
    reset() { x = null; dx = 0; },
    get speed() { return dx; },
    f(v, now) {
      if (x === null) { x = v; t = now; dx = 0; return v; }
      const dt = Math.max(0.004, (now - t) / 1000);
      t = now;
      dx += alpha(dCutoff, dt) * ((v - x) / dt - dx);
      x += alpha(minCutoff + beta * Math.abs(dx), dt) * (v - x);
      return x;
    },
  };
}
const palmF = { x: oneEuro(1.0, 9), y: oneEuro(1.0, 9) };
const tipF = { x: oneEuro(0.7, 12), y: oneEuro(0.7, 12) };

function setGesture(g) {
  if (hand.gesture === g) return;
  const prev = hand.gesture;
  hand.gesture = g;
  $('#gestureLabel').textContent = t(GESTURE_KEY[g] || 'gOther');
  if (g === 'open' || prev === 'open') { palmF.x.reset(); palmF.y.reset(); hand.prevPalm = null; hand.hist.length = 0; }
  if (g === 'fist') {
    if (lightbox.open) closeLightbox();
    else if (album.open && album.mode === 'scatter' && album.items.length) setAlbumMode('grid');
  }
}

function onPalmMove(dx, dy, dt) {
  if (lightbox.open) return;
  if (performance.now() < hand.lockUntil) return; // 刚挥完手，这一下不算转动
  if (Math.abs(dx) > 0.15 || Math.abs(dy) > 0.15) return; // 追踪跳了一下，忽略
  const step = Math.max(dt, 1 / 120);
  if (!album.open) {
    const ds = -dx * 4.2;
    const dtl = dy * 3.6;
    ctrl.spin += ds;
    ctrl.tilt = clamp(ctrl.tilt + dtl, TILT_MIN, TILT_MAX);
    // 放手后的惯性：用最近几帧的平均速度，不会突然甩一下
    ctrl.spinVel = lerp(ctrl.spinVel, ds / step, 0.35);
    ctrl.tiltVel = lerp(ctrl.tiltVel, dtl / step, 0.35);
    ctrl.lastInteract = performance.now();
  } else if (album.mode === 'scatter') {
    // 飞进国家后：张开手上下左右移 = 移动地图（像拖地图一样）
    const g = 1.7;
    panBy(-dx * innerWidth * g, dy * innerHeight * g);
  }
}

// ✌️ 两根手指往下滑：0.45 秒内往下移动超过画面的 15%
function checkTwoDown(now, y) {
  if (!(album.open || lightbox.open)) return;
  const h = hand.hist2;
  h.push({ t: now, y });
  while (h.length && now - h[0].t > 450) h.shift();
  if (h.length < 3 || now - hand.lastSwipe < 900) return;
  // 从这段时间里手最高的地方开始算（手先抬起再往下滑也认得）
  let top = 0;
  for (let i = 1; i < h.length; i++) if (h[i].y < h[top].y) top = i;
  const d = y - h[top].y;
  if (d < 0.15 || h.length - 1 - top < 2) return;
  let down = 0;
  for (let i = top + 1; i < h.length; i++) if (h[i].y > h[i - 1].y) down++;
  if (down < (h.length - 1 - top) * 0.7) return;
  hand.lastSwipe = now;
  h.length = 0;
  hand.lockUntil = now + 700;
  onSwipe();
}

function onSwipe() {
  if (lightbox.open) closeLightbox();
  else if (album.open) closeAlbum();
}

// 快速挥手：0.35 秒内整只手往同一个方向移动超过画面的 30%
function checkSwipe(now, x) {
  if (!(album.open || lightbox.open)) return; // 在地球上挥手只会转地球
  hand.hist.push({ t: now, x });
  while (hand.hist.length && now - hand.hist[0].t > 350) hand.hist.shift();
  const h = hand.hist;
  if (h.length < 4 || now - hand.lastSwipe < 900) return;
  const d = x - h[0].x;
  if (Math.abs(d) < 0.3) return;
  // 大部分时间都朝同一个方向，才算挥手（不是来回晃）
  let same = 0;
  for (let i = 1; i < h.length; i++) if (Math.sign(h[i].x - h[i - 1].x) === Math.sign(d)) same++;
  if (same < (h.length - 1) * 0.7) return;
  hand.lastSwipe = now;
  hand.hist.length = 0;
  hand.lockUntil = now + 700;
  onSwipe();
}

const wildSpin = { t: 0, next: 0, dir: 1, tilt: 0 }; // 握拳时地球乱转用
const LOST_MS = 220; // 追踪丢了一两帧，先当作手还在
const GESTURE_NEED = { open: 3, point: 3, two: 3, fist: 4, other: 4 };
function processHand(lm, world, now) {
  if (!lm) {
    if (hand.gesture !== 'none' && now - hand.seenAt < LOST_MS) { hand.prevPalm = null; return; }
    hand.votes.length = 0;
    setGesture('none');
    hand.prevPalm = null;
    hand.hist.length = 0;
    hand.cursor.visible = false;
    palmF.x.reset(); palmF.y.reset(); tipF.x.reset(); tipF.y.reset();
    return;
  }
  hand.seenAt = now;
  ctrl.lastInteract = now; // 手在画面里就不自动转

  // 看最近 6 帧投票，一两帧认错不会让手势跳掉
  const g = classify(lm, world, hand.gesture);
  hand.votes.push(g);
  if (hand.votes.length > 6) hand.votes.shift();
  if (g !== hand.gesture) {
    const nG = hand.votes.filter((v) => v === g).length;
    const nCur = hand.votes.filter((v) => v === hand.gesture).length;
    if (nG >= (GESTURE_NEED[g] || 3) && nCur <= 2) setGesture(g);
  }

  const dt = hand.lastT ? (now - hand.lastT) / 1000 : 1 / 30;
  hand.lastT = now;

  const raw = palmCenter(lm);
  if (hand.gesture === 'open') {
    const palm = { x: palmF.x.f(raw.x, now), y: palmF.y.f(raw.y, now) };
    if (hand.prevPalm) onPalmMove(palm.x - hand.prevPalm.x, palm.y - hand.prevPalm.y, dt);
    hand.prevPalm = palm;
    checkSwipe(now, raw.x);
  } else {
    hand.prevPalm = null;
    hand.hist.length = 0;
  }
  if (hand.gesture === 'two') checkTwoDown(now, (lm[8].y + lm[12].y + raw.y * 2) / 4);
  else hand.hist2.length = 0;

  // 一根手指（"other" 时也继续跟着，免得光标一闪一闪）
  if (hand.gesture === 'point' || (hand.gesture === 'other' && hand.cursor.visible)) {
    const tip = lm[8];
    const fx = tipF.x.f(tip.x, now);
    const fy = tipF.y.f(tip.y, now);
    hand.cursor.tx = clamp((1 - fx - 0.15) / 0.7, 0, 1) * innerWidth;
    hand.cursor.ty = clamp((fy - 0.1) / 0.62, 0, 1) * innerHeight;
    if (!hand.cursor.visible) { hand.cursor.x = hand.cursor.tx; hand.cursor.y = hand.cursor.ty; }
    hand.cursor.visible = true;
  } else {
    hand.cursor.visible = false;
    tipF.x.reset(); tipF.y.reset();
  }
}
// 每一帧画面都把光标往目标滑一点（摄像头 30 帧，屏幕 60 帧以上，这样不会一格一格跳）
function stepHandCursor(dt) {
  const c = hand.cursor;
  if (!c.visible || c.tx === undefined) return;
  const k = ease(dt, 22);
  c.x = lerp(c.x, c.tx, k);
  c.y = lerp(c.y, c.ty, k);
}

const CONNECT = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
function drawCam(lm) {
  const W = 640;
  const H = 480;
  camCtx.clearRect(0, 0, W, H);
  if (!lm) return;
  camCtx.strokeStyle = 'rgba(127,212,255,0.9)';
  camCtx.lineWidth = 4;
  camCtx.beginPath();
  for (const [a, b] of CONNECT) { camCtx.moveTo(lm[a].x * W, lm[a].y * H); camCtx.lineTo(lm[b].x * W, lm[b].y * H); }
  camCtx.stroke();
  camCtx.fillStyle = '#ffcf6b';
  for (const p of lm) { camCtx.beginPath(); camCtx.arc(p.x * W, p.y * H, 5, 0, TAU); camCtx.fill(); }
}

function pollHand(now) {
  if (!hand.on || !hand.landmarker || video.readyState < 2) return;
  if (video.currentTime === hand.lastVideoTime) return;
  hand.lastVideoTime = video.currentTime;
  const res = hand.landmarker.detectForVideo(video, now);
  const lm = res.landmarks?.[0] || null;
  processHand(lm, res.worldLandmarks?.[0] || null, now);
  drawCam(lm);
}

// ───────────────────────── 指着停一下 = 点击 ─────────────────────────
const DWELL = 0.8;
const GRACE = 350; // 手抖一下离开目标，0.35 秒内回来不算重来
const dwell = { target: null, start: 0, lostAt: 0, fired: false, t: 0 };
const cursorEl = $('#cursor');
const tipEl = $('#tip');

function setHover(c) {
  if (hovered === c) return;
  if (album.open && c === null) { hovered = null; return; }
  hovered = c;
  drawHover(c);
}

let lastPointer = null; // 给城市标签用：光标现在在哪里
function updatePointer() {
  const now = performance.now();
  const useHand = hand.cursor.visible && !lightbox.open;
  cursorEl.classList.toggle('hidden', !useHand);
  let px;
  let py;
  if (useHand) {
    px = hand.cursor.x;
    py = hand.cursor.y;
    cursorEl.style.transform = `translate(${px}px, ${py}px)`;
    if (typeof trail !== 'undefined') trail.add(px, py); // 手势光标也有流星尾巴
  } else if (mouse.inside && !drag.active && !lightbox.open) {
    px = mouse.x;
    py = mouse.y;
  }

  lastPointer = px !== undefined ? { x: px, y: py } : null;
  let target = null;
  if (px !== undefined) target = album.open ? photoAtScreen(px, py) || (useHand ? cities.pick(px, py) : null) : countryAtScreen(px, py);

  // 手指停留计时（有一点容错）
  if (useHand) {
    if (target && target === dwell.target) {
      dwell.lostAt = 0;
    } else if (dwell.target && (!dwell.lostAt || now - dwell.lostAt < GRACE)) {
      if (!dwell.lostAt) dwell.lostAt = now;
      target = dwell.target; // 先当作还指着原来的
    } else {
      dwell.target = target;
      dwell.start = now;
      dwell.lostAt = 0;
      dwell.fired = false;
    }
    dwell.t = dwell.target ? (now - dwell.start) / 1000 : 0;
    if (dwell.target && !dwell.fired && dwell.t >= DWELL) {
      dwell.fired = true;
      const t = dwell.target;
      if (album.open) { if (t.rec) openLightbox(t); else openCityCard(t, px, py); }
      else if (save.open) pickCountry(t);
      else openAlbum(t);
    }
  } else {
    dwell.target = null;
    dwell.t = 0;
    dwell.fired = false;
    dwell.lostAt = 0;
  }
  cursorEl.style.setProperty('--p', dwell.fired ? 1 : clamp(dwell.t / DWELL, 0, 1));

  if (!album.open) setHover(target);
  if (target && !album.open) ctrl.lastInteract = now; // 指着国家时地球不自己转

  if (target && !album.open) {
    const n = counts.get(target.key) || 0;
    tipEl.innerHTML = `${cname(target)}${n ? ` · <b>${t('nPhotos', { n })}</b>` : ''}`;
    tipEl.style.left = px + 'px';
    tipEl.style.top = py + 'px';
    tipEl.classList.remove('hidden');
  } else {
    tipEl.classList.add('hidden');
  }
}

// ───────────────────────── 动画循环 ─────────────────────────
let last = performance.now();
let time = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;

  pollHand(now);
  stepHandCursor(dt);

  // 握拳：地球乱乱转（有一个稳定的速度，方向和上下会随机变）；放开拳头就靠惯性慢慢停下来
  if (hand.gesture === 'fist' && !album.open && !lightbox.open && !drag.active) {
    const w = wildSpin;
    w.t += dt;
    if (w.t > w.next) {
      if (Math.random() < 0.4) w.dir = -w.dir;
      w.tilt = (Math.random() - 0.5) * 2;
      w.next = w.t + 1.2 + Math.random() * 2.2;
    }
    if (ctrl.tilt >= TILT_MAX - 0.02) w.tilt = -Math.abs(w.tilt) - 0.3;
    if (ctrl.tilt <= TILT_MIN + 0.02) w.tilt = Math.abs(w.tilt) + 0.3;
    ctrl.spinVel = lerp(ctrl.spinVel, w.dir * (2.6 + 0.7 * Math.sin(w.t * 1.6)), ease(dt, 2.5));
    ctrl.tiltVel = lerp(ctrl.tiltVel, w.tilt + 0.35 * Math.sin(w.t * 2.2), ease(dt, 3));
    ctrl.lastInteract = now;
  }
  // 地球转动：手/鼠标放开后带一点惯性，久了没人动就慢慢自转
  const controlling = drag.active || (hand.gesture === 'open' && !album.open);
  if (!controlling && !album.open) {
    ctrl.spin += ctrl.spinVel * dt;
    ctrl.tilt = clamp(ctrl.tilt + ctrl.tiltVel * dt, TILT_MIN, TILT_MAX);
    if (now - ctrl.lastInteract > 5000) ctrl.spin += dt * 0.04;
  }
  ctrl.spinVel *= Math.exp(-dt * 2.2);
  ctrl.tiltVel *= Math.exp(-dt * 3);
  // 飞进国家、已经放大好以后，拖动地图要跟得快
  const turnRate = album.open && view.zoomT > 0.97 ? 14 : album.open || view.zoomT > 0.01 ? 3.2 : 10;
  if (album.open && view.zoomT > 0.97) view.zoomR = Math.exp(lerp(Math.log(view.zoomR), Math.log(view.zoomRTarget), ease(dt, 8)));
  ctrl.shownSpin = lerp(ctrl.shownSpin, ctrl.spin, ease(dt, turnRate));
  ctrl.shownTilt = lerp(ctrl.shownTilt, ctrl.tilt, ease(dt, turnRate * 0.8));
  earthSpin.rotation.y = ctrl.shownSpin;
  globeTilt.rotation.x = ctrl.shownTilt;
  clouds.rotation.y += dt * 0.004;
  earthUniforms.uCloudShift.value = -clouds.rotation.y / TAU;

  // 放大/缩小（转到位后再放大）
  const aligned = Math.abs(wrapAngle(ctrl.spin - ctrl.shownSpin)) < 0.35 && Math.abs(ctrl.tilt - ctrl.shownTilt) < 0.3;
  if (view.zoomTarget === 0 || aligned || view.zoomT > 0.02) {
    view.zoomT = lerp(view.zoomT, view.zoomTarget, ease(dt, view.zoomTarget ? 2.0 : 2.6));
  }
  view.dim = lerp(view.dim, view.dimTarget, ease(dt, 3));
  layoutGlobe();
  earthUniforms.uDim.value = view.dim;
  const zf = album.open ? view.zoomR / view.albumR0 : 1; // 飞进来后又放大了几倍
  const deep = zf > 1.3 || cityCard.open; // 放大看城市时，中间那句「这里还没有照片」先收起来
  if (deep !== view.deep) { view.deep = deep; document.body.classList.toggle('deep', deep); }
  cloudMat.uniforms.uOpacity.value = lerp(0.92, 0.3, view.zoomT) / (1 + (zf - 1) * 0.6);
  earthUniforms.uCloudShadow.value = 1 - view.zoomT * 0.5;
  earthUniforms.uSpec.value = 1 - view.zoomT * 0.75; // 放大时海面反光别糊成一大片
  baseLayer.mat.opacity = view.dim * lerp(1, 0.3, view.zoomT) * clamp(1.5 - (album.open ? view.zoomR / view.albumR0 - 1 : 0) * 0.45, 0, 1); // 放大时别的国界淡一点
  atmoMat.uniforms.uI.value = view.dim;
  let patchFade = 0;
  if (patch.mesh) {
    const u = patch.mesh.material.uniforms;
    u.uFade.value = lerp(u.uFade.value, album.open ? 1 : 0, ease(dt, 3));
    patchFade = u.uFade.value;
    // 国界资料比较粗，放得很大时光边会对不准海岸线，所以慢慢淡掉
    u.uSpot.value = lerp(u.uSpot.value, clamp(1.5 - (zf - 1) * 0.45, 0, 1), ease(dt, 4));
  }
  hoverLayer.mat.opacity = 1 - patchFade; // 卫星图出来后，用它自己的光边

  skyGroup.rotation.y = Math.sin(ctrl.shownSpin) * 0.1; // 地球转的时候星空跟着轻轻晃一点
  skyGroup.rotation.x = ctrl.shownTilt * 0.04;
  stars.material.uniforms.uTime.value = time;
  clusters.material.uniforms.uTime.value = time;
  updateMeteor(dt);
  if (typeof space !== 'undefined') {
    space.update(dt, time, view.zoomT);
    SUN.copy(SKY_SUN).lerp(FRONT_SUN, view.zoomT).normalize();
  }
  // 地图在不在动（拖动、放大缩小中）
  const moveAmt = Math.abs(ctrl.spin - ctrl.shownSpin) + Math.abs(ctrl.tilt - ctrl.shownTilt) + Math.abs(Math.log(view.zoomRTarget / view.zoomR)) * 0.2;
  const moving = album.open && view.zoomT > 0.97 && moveAmt > 0.0004;
  if (moving) view.lastMove = now;
  if (typeof cities !== 'undefined') {
    cities.setZoom(zf);
    cities.update(dt, view.zoomT, lastPointer, moving);
  }
  // 从搜索飞到城市：到了就打开那个城市的卡片
  if (album.open && album.pendingCard && view.zoomT > 0.97 && !moving && Math.abs(Math.log(view.zoomRTarget / view.zoomR)) < 0.05) {
    const city = album.pendingCard;
    album.pendingCard = null;
    const p = earthSpin.localToWorld(latLonToLocal(city.lon, city.lat, 1)).project(camera);
    openCityCard(city, ((p.x + 1) / 2) * innerWidth, ((1 - p.y) / 2) * innerHeight - 8);
  }
  // 停下来后，如果看的地方换了或放大了很多，重新载入清晰的卫星图
  if (album.open && view.zoomT > 0.97 && !moving && patch.at && now - (view.lastMove || 0) > 450) {
    const [lon, lat] = viewCenter();
    const span = visibleSize(0).h / view.zoomR / DEG; // 画面高度大约几度
    const moved = Math.hypot((lon - patch.at.lon) * Math.cos(lat * DEG), lat - patch.at.lat) > span * 0.3;
    const zoomed = view.zoomR / patch.at.R > 1.5 || view.zoomR / patch.at.R < 0.67;
    if ((moved || zoomed) && !patch.loading) {
      patch.at = { lon, lat, R: view.zoomR };
      loadPatch(album.country, view.zoomR, [lon, lat]);
    }
  }

  for (const m of markers.children) {
    const s = 0.045 + 0.016 * Math.sin(time * 2.4 + m.userData.phase);
    m.scale.setScalar(s * (1 - view.zoomT * 0.7));
    m.material.opacity = view.dim * (1 - view.zoomT);
  }

  if (album.open) albumTargets(dt);
  updateItems(album.items, dt, time);
  updateItems(album.leaving, dt, time);
  const sp = albumSparkles.material.uniforms;
  sp.uTime.value = time;
  sp.uAlpha.value = lerp(sp.uAlpha.value, album.open && album.items.length ? 1 : 0, ease(dt, 3));
  albumSparkles.visible = sp.uAlpha.value > 0.01;
  albumSparkles.rotation.z += dt * 0.03;

  updatePointer();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function onResize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  cities.relayout();
}
addEventListener('resize', onResize);

// ───────────────────────── 开始 ─────────────────────────
fpUI = initFootprint({
  t, getLang, fp, store, countries, byKey, a3ToCountry, places, cname, cityName, toCityRec, countryAt, citiesOfCountry, toast,
  refreshCounts, getCounts: () => counts, openAlbum, getAlbum: () => album, drawBase,
  openLightboxRec: (rec) => openLightbox({ rec, url: rec.blob ? URL.createObjectURL(rec.blob) : `thumbs/${rec.id}.jpg` }),
});
await fpUI.loadProfile();
document.body.classList.toggle('native', NATIVE);
drawHover(null);
await refreshCounts();
if (!fpUI.onboarded) setTimeout(() => fpUI.openVisited(), 1200); // 第一次打开：问去过哪些国家
updateAlbumUI();

// 飞进国家后显示城市
const cities = createCities({ THREE, earthSpin, camera, latLonToLocal, isToon: () => TOON.value > 0.5, getLang, places, getGlobe: () => ({ pos: globeRoot.position, r: globeRoot.scale.x }) });

// 鼠标 / 手指经过的地方拖出一道流星光
const trail = createTrail({ isToon: () => TOON.value > 0.5 });
addEventListener('pointermove', (e) => trail.add(e.clientX, e.clientY), { passive: true });

// 写实 / 卡通 切换（会记住上次选的）
function setStyle(toon) {
  TOON.value = toon ? 1 : 0;
  document.body.classList.toggle('toon', toon);
  sky.material.uniforms.uCube.value = toon ? getToonCube().texture : skyCube.texture;
  milkyDust.visible = !toon;
  outline.visible = toon;
  drawBase();
  if (album.open) drawHover(album.country, true); else drawHover(hovered);
  cities.restyle();
  markSeg('#styleBtn', toon ? 'fun' : 'real');
  try { localStorage.setItem('wt-style', toon ? 'toon' : 'real'); } catch {}
}
$('#styleBtn').onclick = (e) => {
  const cur = TOON.value > 0.5 ? 'fun' : 'real';
  const v = segPick(e, cur, 'real', 'fun');
  if (v !== cur) setStyle(v === 'fun');
};
markSeg('#styleBtn', TOON.value > 0.5 ? 'fun' : 'real');
{
  let saved = null;
  try { saved = localStorage.getItem('wt-style'); } catch {}
  if (saved === 'toon' || new URLSearchParams(location.search).get('style') === 'toon') setStyle(true);
}

// 太空随机事件（每次打开都不一样）
let tagTimer = 0;
function showSpaceTag(def) {
  const el = $('#spaceTag');
  el.textContent = `${t(def.rarity)}${getLang() === 'zh' ? '：' : ': '}${getLang() === 'zh' ? def.name : def.en}`;
  el.classList.add('show');
  clearTimeout(tagTimer);
  tagTimer = setTimeout(() => el.classList.remove('show'), 7000);
}
const space = createSpace({
  THREE, scene, camera, CAM_Z, FOV, NOISE_GLSL, SUN, TOON,
  getGlobe: () => ({ pos: globeRoot.position, r: globeRoot.scale.x }),
  onTag: showSpaceTag,
});
window.__space = space;
refreshLanguage(); // 按现在的语言把所有字放好
// 太空事件可能把太阳移到别的方向；放大看国家时改回从前面照，国家才不会在阴影里
const SKY_SUN = SUN.clone();
const FRONT_SUN = new THREE.Vector3(-0.35, 0.45, 0.82).normalize();
requestAnimationFrame(frame);

// 测试用（在浏览器控制台里可以模拟手势）
window.__wt = {
  processHand: (lm, now, world = null) => processHand(lm, world, now),
  classify,
  state: () => ({
    gesture: hand.gesture,
    albumOpen: album.open,
    albumMode: album.mode,
    country: album.country?.name,
    items: album.items.length,
    lightbox: lightbox.open,
    spin: ctrl.spin,
    tilt: ctrl.tilt,
    zoomT: view.zoomT,
    orbit: album.orbit,
    hovered: hovered?.name,
    patch: !!patch.mesh,
    cities: typeof cities !== 'undefined' ? cities.count() : 0,
    cityDots: typeof cities !== 'undefined' ? cities.dots() : 0,
    cursor: { ...hand.cursor },
  }),
  openAlbumByName: (name) => openAlbum(countries.find((c) => c.name === name)),
  focusByName: (name) => focusCountry(countries.find((c) => c.name === name)),
  countries,
  store,
  refreshCounts,
  saveFiles,
  fpUI: () => fpUI,
  dbg: { scene, sky, stars, milkyDust, clusters, renderer, camera },
  bench(n = 20) {
    const gl = renderer.getContext();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) renderer.render(scene, camera);
    gl.finish();
    return (performance.now() - t0) / n;
  },
};
