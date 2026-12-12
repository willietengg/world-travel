import WebKit

// A check for development only: launch the app with WT_SELFTEST=1 and it prints what works, then quits.
//   WT_SELFTEST=1 "build/Build/Products/Debug/World Travel.app/Contents/MacOS/World Travel"
// Run it twice: the second run shows that saved data survived a restart.
enum SelfTest {
    static let errorCatcher = """
    window.__wtErrors = [];
    addEventListener('error', e => window.__wtErrors.push(String(e.message || e.target?.src || e.target?.href || 'error')), true);
    addEventListener('unhandledrejection', e => window.__wtErrors.push('promise: ' + String(e.reason)));
    const _ce = console.error; console.error = (...a) => { window.__wtErrors.push(a.map(String).join(' ')); _ce(...a); };
    """

    static let script = """
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    for (let i = 0; i < 40 && !(window.__wt && window.__wt.countries?.length); i++) await wait(250);
    const r = { origin: location.origin, errors: window.__wtErrors.slice(0, 10) };
    const wt = window.__wt;
    r.countries = wt?.countries?.length ?? 0;
    r.globeDrawn = !!document.querySelector('#scene canvas');
    r.loadingGone = getComputedStyle(document.querySelector('#loading')).opacity === '0' || document.querySelector('#loading').classList.contains('hidden') || !document.querySelector('#loading').offsetParent;
    r.gestureButtonHidden = getComputedStyle(document.querySelector('#handBtn')).display === 'none';
    r.hint = document.querySelector('#hint').textContent;
    r.fredokaLoaded = (await document.fonts.load('600 20px Fredoka')).length > 0;
    r.indexedDB = (await indexedDB.databases()).map(d => d.name);
    r.storage = 'persist' in navigator.storage ? await navigator.storage.persisted() : 'n/a';

    // Survives a restart?
    r.markFromLastRun = localStorage.getItem('wt-selftest-mark');
    localStorage.setItem('wt-selftest-mark', new Date().toISOString());

    // Save one real photo through the app's own code, read it back, delete it.
    try {
      const c = wt.countries.find(x => x.name === 'Japan') || wt.countries[0];
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
      const g = cv.getContext('2d'); g.fillStyle = '#e33'; g.fillRect(0, 0, 320, 240);
      const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.9));
      const before = (await wt.store.list(c.key)).length;
      await wt.saveFiles([new File([blob], 'selftest.jpg', { type: 'image/jpeg' })], c, null);
      const list = await wt.store.list(c.key);
      r.photoSaved = list.length === before + 1;
      const mine = list[list.length - 1];
      if (mine) await wt.store.remove(mine.id);
      r.photoRemoved = (await wt.store.list(c.key)).length === before;
      await wt.refreshCounts?.();
    } catch (e) { r.photoError = String(e); }
    return JSON.stringify(r, null, 2);
    """

    static func runIfAsked(in web: WKWebView) {
        guard ProcessInfo.processInfo.environment["WT_SELFTEST"] == "1" else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .success(let v): print("SELFTEST", v ?? "nil")
                case .failure(let e): print("SELFTEST FAILED", e)
                }
                fflush(stdout)
                if ProcessInfo.processInfo.environment["WT_SELFTEST_STAY"] != "1" { NSApp.terminate(nil) }
            }
        }
    }
}
