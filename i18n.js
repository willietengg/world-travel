// 中文 / English 界面文字
const STR = {
  zh: {
    loading: '正在准备地球…',
    stats: '{c} 个国家 · {p} 张照片',
    styleReal: '写实',
    styleFun: '好玩',
    save: '＋ 保存照片',
    hand: '✋ 手势',
    handOff: '✋ 关手势',
    handLoading: '加载中…',
    back: '← 地球',
    toGrid: '排成一排排',
    toScatter: '散开',
    addHere: '＋ 加照片',
    emptyBig: '这里还没有照片',
    addEmpty: '＋ 加照片到这个国家',
    saveTitle: '保存旅游照片',
    saveStep1: '① 在地球上点一个国家（或用手指指着它停一下），或在下面搜索',
    searchCountry: '搜索国家，例如 Japan / 日本',
    picked: '已选：',
    cityOptional: '城市（可以不选）',
    searchCity: '搜索城市，例如 成都',
    wholeCountry: '整个国家（不指定城市）',
    pickFiles: '② 选择照片',
    pickFilesFor: '② 选择要存到 {x} 的照片',
    localOnly: '照片只存在这台电脑的浏览器里，不会上传。',
    lbDelete: '删除这张',
    lbClose: '关闭',
    confirmDelete: '删除这张照片？删除后不能恢复。',
    nPhotos: '{n} 张照片',
    noPhotos: '还没有照片',
    cityAdd: '＋ 上传照片到这里',
    cityClose: '关闭',
    attrib: '卫星图 © Esri, Maxar, Earthstar Geographics',
    saving: '正在保存照片…',
    saved: '已保存 {n} 张到 {x}',
    badFiles: '这些照片打不开（iPhone 的 HEIC 请先转成 JPG）',
    dropFirst: '先选一个国家，再把照片拖进来',
    handOn: '手势已开启：把手举到摄像头前',
    noCam: '没有摄像头权限，请在浏览器里允许摄像头',
    handFail: '手势开不了：{x}',
    gOpen: '✋ 张开手', gPoint: '☝️ 一根手指', gTwo: '✌️ 两根手指', gFist: '✊ 握拳', gOther: '🤏 …', gNone: '没看到手',
    hintLightbox: '✌️ 两根手指往下滑、👋 挥手 或 ✊ 握拳：关闭这张照片',
    hintSave: '☝️ 指着一个国家停一下，或在右边搜索，就选好要存照片的国家',
    hintGlobeHand: '✋ 张开手 上下左右移：转地球  ·  ✊ 握拳：地球乱转  ·  ☝️ 一根手指指着国家停一下：飞进去',
    hintGlobe: '拖动转地球 · 点国家飞进去看照片 · 开启手势后可以用手控制',
    hintGlobeNoHand: '拖动转地球 · 点国家飞进去看照片',
    hintGlobeMobile: '手指拖动转地球 · 点一下国家飞进去',
    hintScatterHand: '✋ 张开手移动：移地图  ·  ✊ 握拳：排成一排排  ·  ✌️ 两根手指往下滑：回地球  ·  ☝️ 指着城市或照片停一下：打开',
    hintScatter: '滚轮放大缩小 · 拖动移动地图 · 点城市上传照片 · 点照片放大 · Esc 回地球',
    hintScatterMobile: '双指放大 · 拖动移动地图 · 点城市上传照片 · 按「← 地球」回去',
    hintGridHand: '✌️ 两根手指往下滑：回地球  ·  ☝️ 指着照片停一下：放大',
    hintGrid: '点照片放大 · Esc 回地球',
    hintGridMobile: '点照片放大 · 按「← 地球」回去',
    rare: '✨ 罕见', legendary: '🌟 传说级',
    searchAll: '搜索国家或城市，例如 日本、成都',
    searchNone: '找不到',
  },
  en: {
    loading: 'Preparing the globe…',
    stats: '{c} countries · {p} photos',
    styleReal: 'Realistic',
    styleFun: 'Fun',
    save: '＋ Add photos',
    hand: '✋ Gestures',
    handOff: '✋ Gestures off',
    handLoading: 'Loading…',
    back: '← Globe',
    toGrid: 'Arrange',
    toScatter: 'Scatter',
    addHere: '＋ Add',
    emptyBig: 'No photos here yet',
    addEmpty: '＋ Add photos to this country',
    saveTitle: 'Save travel photos',
    saveStep1: '① Click a country on the globe (or point at it), or search below',
    searchCountry: 'Search a country, e.g. Japan',
    picked: 'Selected: ',
    cityOptional: 'City (optional)',
    searchCity: 'Search a city, e.g. Chengdu',
    wholeCountry: 'Whole country (no city)',
    pickFiles: '② Choose photos',
    pickFilesFor: '② Choose photos for {x}',
    localOnly: 'Photos stay in this browser on this computer. Nothing is uploaded.',
    lbDelete: 'Delete',
    lbClose: 'Close',
    confirmDelete: 'Delete this photo? This can’t be undone.',
    nPhotos: '{n} photos',
    noPhotos: 'No photos yet',
    cityAdd: '＋ Add photos here',
    cityClose: 'Close',
    attrib: 'Imagery © Esri, Maxar, Earthstar Geographics',
    saving: 'Saving photos…',
    saved: 'Saved {n} photos to {x}',
    badFiles: 'These photos can’t be opened (convert iPhone HEIC to JPG first)',
    dropFirst: 'Pick a country first, then drop photos in',
    handOn: 'Gestures on: hold your hand up to the camera',
    noCam: 'No camera permission. Please allow the camera in your browser.',
    handFail: 'Gestures could not start: {x}',
    gOpen: '✋ Open hand', gPoint: '☝️ One finger', gTwo: '✌️ Two fingers', gFist: '✊ Fist', gOther: '🤏 …', gNone: 'No hand',
    hintLightbox: '✌️ Two fingers swipe down, 👋 wave or ✊ fist: close this photo',
    hintSave: '☝️ Point at a country and hold, or search on the right, to pick where to save',
    hintGlobeHand: '✋ Open hand, move: turn the globe  ·  ✊ Fist: spin it wildly  ·  ☝️ Point at a country and hold: fly in',
    hintGlobe: 'Drag to turn · Click a country to fly in · Turn on gestures to use your hand',
    hintGlobeNoHand: 'Drag to turn · Click a country to fly in',
    hintGlobeMobile: 'Drag to turn · Tap a country to fly in',
    hintScatterHand: '✋ Open hand, move: move the map  ·  ✊ Fist: arrange  ·  ✌️ Two fingers swipe down: back  ·  ☝️ Point at a city or photo and hold: open',
    hintScatter: 'Scroll to zoom · Drag to move the map · Click a city to add photos · Esc to go back',
    hintScatterMobile: 'Pinch to zoom · Drag to move · Tap a city to add photos · “← Globe” to go back',
    hintGridHand: '✌️ Two fingers swipe down: back to the globe  ·  ☝️ Point at a photo: enlarge',
    hintGrid: 'Click a photo to enlarge · Esc to go back',
    hintGridMobile: 'Tap a photo to enlarge · Tap “← Globe” to go back',
    rare: '✨ Rare', legendary: '🌟 Legendary',
    searchAll: 'Search a country or city, e.g. Japan, Chengdu',
    searchNone: 'No results',
  },
};

let lang = 'zh';
try {
  const saved = localStorage.getItem('wt-lang');
  const q = new URLSearchParams(location.search).get('lang');
  lang = q === 'en' || q === 'zh' ? q : saved === 'en' || saved === 'zh' ? saved : /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
} catch {}

export function getLang() { return lang; }
export function setLang(l) {
  lang = l === 'en' ? 'en' : 'zh';
  try { localStorage.setItem('wt-lang', lang); } catch {}
  document.documentElement.lang = lang === 'zh' ? 'zh' : 'en';
}
export function t(key, vars = {}) {
  const s = STR[lang][key] ?? STR.zh[key] ?? key;
  const out = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  // 英文单数：1 photo、1 country
  return lang === 'en' ? out.replace(/\b1 photos\b/g, '1 photo').replace(/\b1 countries\b/g, '1 country') : out;
}
// 把 HTML 里有 data-i18n / data-i18n-ph 的地方换成现在的语言
export function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  document.documentElement.lang = lang === 'zh' ? 'zh' : 'en';
}
