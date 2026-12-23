/* Salve · barcode scanner for packaged food (EAN-13, EAN-8, UPC-A).
 * Uses the phone's own reader (BarcodeDetector: Chrome on Android). Phones without it (iPhone) load zxing-wasm from
 * vendor/zxing, about 1 MB, only the first time they scan.
 */
const SCAN = (() => {
  let detect = null;                              // (video) => Promise<digits | null>

  /** Digits of a valid EAN-13 / EAN-8 / UPC-A (12 digits, padded to 13), or null if the check digit is wrong. */
  function valid(code) {
    let s = String(code || '').replace(/\D/g, '');
    if (s.length === 12) s = '0' + s;
    if (s.length !== 13 && s.length !== 8 || !+s) return null;
    const sum = [...s].reverse().reduce((t, d, i) => t + d * (i % 2 ? 3 : 1), 0);
    return sum % 10 ? null : s;
  }

  async function reader() {
    if (detect) return detect;
    if ('BarcodeDetector' in window) {
      const has = await BarcodeDetector.getSupportedFormats().catch(() => []);
      const formats = ['ean_13', 'ean_8', 'upc_a'].filter(f => has.includes(f));
      if (formats.includes('ean_13')) {
        const bd = new BarcodeDetector({formats});
        return (detect = async v => { for (const b of await bd.detect(v)) { const c = valid(b.rawValue); if (c) return c; } return null; });
      }
    }
    if (!window.ZXingWASM) await new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'vendor/zxing/reader.js'; s.onload = res;
      s.onerror = () => { s.remove(); rej(new Error('No se pudo cargar el lector: hace falta conexión la primera vez')); };
      document.head.appendChild(s);
    });
    await ZXingWASM.prepareZXingModule({overrides: {locateFile: f => new URL('vendor/zxing/' + f, document.baseURI).href}, fireImmediately: true});
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', {willReadFrequently: true});
    return (detect = async v => {
      const k = Math.min(1, 1280 / v.videoWidth); cv.width = v.videoWidth * k; cv.height = v.videoHeight * k;
      cx.drawImage(v, 0, 0, cv.width, cv.height);
      const found = await ZXingWASM.readBarcodes(cx.getImageData(0, 0, cv.width, cv.height), {formats: ['EAN13', 'EAN8', 'UPCA'], maxNumberOfSymbols: 1});
      return found.length ? valid(found[0].text) : null;
    });
  }

  /** Open the back camera in `video` and resolve with the first code read twice. Resolves null when the video
   *  leaves the page (sheet closed) or the app goes to the background. `onTorch(toggle)` is called if there is a light. */
  async function scan(video, onTorch) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Este navegador no da acceso a la cámara');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}}}); }
    catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Sin permiso para usar la cámara: actívalo en los ajustes del navegador' : 'No se pudo abrir la cámara'); }
    const alive = () => video.isConnected && !document.hidden;
    try {
      if (!alive()) return null;
      video.srcObject = stream; await video.play().catch(() => {});
      const track = stream.getVideoTracks()[0], can = track.getCapabilities ? track.getCapabilities() : {};
      if ((can.focusMode || []).includes('continuous')) track.applyConstraints({advanced: [{focusMode: 'continuous'}]}).catch(() => {});
      if (can.torch && onTorch) { let on = false; onTorch(() => { on = !on; track.applyConstraints({advanced: [{torch: on}]}).catch(() => {}); }); }
      const read = await reader();
      for (let last = null; alive(); await new Promise(r => setTimeout(r, 120))) {
        if (!video.videoWidth) continue;
        const code = await read(video).catch(() => null);
        if (code && code === last) return alive() ? code : null;
        last = code || last;
      }
      return null;
    } finally { stream.getTracks().forEach(t => t.stop()); }
  }
  return {scan, valid};
})();
