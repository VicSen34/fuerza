// Usage: node make-icons.js <icons dir>. Salve icon: a kettlebell (daily training at home) with an olive sprig drawn as an "S". Olive trees live for millennia (longevity); Mediterranean and Latin.
const BG = '#2E6E4E', FG = '#F4EFE3', OLIVE = '#D4BE62';
// S stem as cubic segments (start at the top-right tip, end bottom-left)
const SEG = [[[340,154],[318,108],[214,98],[194,160]], [[194,160],[174,222],[340,246],[330,334]], [[330,334],[320,404],[206,418],[170,362]]];
const bez = ([a,b,c,d], t) => { const m = 1 - t; const f = i => m*m*m*a[i] + 3*m*m*t*b[i] + 3*m*t*t*c[i] + t*t*t*d[i];
  const g = i => 3*m*m*(b[i]-a[i]) + 6*m*t*(c[i]-b[i]) + 3*t*t*(d[i]-c[i]); return {x: f(0), y: f(1), dx: g(0), dy: g(1)}; };
const leafD = (L, W) => `M0 0 C ${L*0.25} ${-W*0.62} ${L*0.7} ${-W*0.5} ${L} 0 C ${L*0.7} ${W*0.5} ${L*0.25} ${W*0.62} 0 0 Z`;
const leafAt = (x, y, a, L = 90, W = 34) => `<path transform="translate(${x} ${y}) rotate(${a})" d="${leafD(L, W)}" fill="${FG}"/>`;
function art(sw = 27) {
  // leaves on the outer side of each curve, leaning toward the growing tip (top right)
  const P = (s, t) => bez(SEG[s], t);
  const L = [[0, 0, -12, 72], [0, 0.4, -52, 96], [0, 0.97, -140, 96], [1, 0.88, -44, 96], [2, 0.4, 42, 92]];
  const end = P(2, 1);
  return `<path d="M${SEG[0][0]} ${SEG.map(s => 'C ' + s.slice(1).map(q => q.join(' ')).join(', ')).join(' ')}"
      fill="none" stroke="${FG}" stroke-width="${sw}" stroke-linecap="round"/>
    ${L.map(([s, t, ang, len]) => { const p = P(s, t); return leafAt(p.x.toFixed(1), p.y.toFixed(1), ang, len); }).join('')}
    <ellipse rx="29" ry="23" transform="translate(${end.x - 14} ${end.y - 12}) rotate(40)" fill="${OLIVE}"/>`;
}
const KB = '#3D875F';
// kettlebell silhouette: handle ring on top, round body; the olive S sits inside the body
const kb = () => `<path d="M166 262 C 140 160, 172 104, 256 104 C 340 104, 372 160, 346 262" fill="none" stroke="${KB}" stroke-width="46" stroke-linecap="round"/>
    <path d="M168 426 A 140 140 0 1 1 344 426 Z" fill="${KB}"/>`;
function svg(size = 512, {round = false, scale = 1, bell = false} = {}) {
  const inner = bell ? `${kb()}<g transform="translate(256 310) scale(0.6) translate(-256 -258)">${art(36)}</g>`
                     : `<g transform="translate(256 260) scale(1) translate(-256 -256)">${art()}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
    <rect width="512" height="512" ${round ? 'rx="112"' : ''} fill="${BG}"/>
    <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${inner}</g></svg>`;
}
module.exports = svg;
if (require.main === module) {
  const {chromium} = require('playwright');
  const outDir = process.argv[2] || '.';
  const files = process.argv[2] ? [['icon-512.png', 512, {scale: 0.92, bell: true}], ['icon-192.png', 192, {scale: 0.92, bell: true}],
    ['apple-touch-icon.png', 180, {scale: 0.86, bell: true}], ['icon-maskable-512.png', 512, {scale: 0.74, bell: true}]] : [['preview.png', 512, {round: true, scale: 0.92}], ['preview-kb.png', 512, {round: true, scale: 0.92, bell: true}]];
  (async () => {
    const b = await chromium.launch(), p = await b.newPage();
    for (const [f, n, o] of files) {
      await p.setViewportSize({width: n, height: n});
      await p.setContent(`<html><body style="margin:0">${svg(n, o)}</body></html>`);
      await p.screenshot({path: outDir + '/' + f, omitBackground: true});
    }
    await b.close();
  })();
}
