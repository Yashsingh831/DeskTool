// Checks every ribbon tab of a running Desk window (--remote-debugging-port=9223): no button may be cut off or out of reach.
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>      (or --open=write, --open=show)
//   DESK_TEST=1 node tests/ribbon-check.js grid|write|show        (SHOTS=<folder> also saves pictures)
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223, APP = process.argv[2] || 'grid';
let fails = 0, ws, nid = 0; const pend = new Map();
const cdp = (method, params = {}) => new Promise(r => { pend.set(++nid, r); ws.send(JSON.stringify({ id: nid, method, params })); });
const ev = async x => { const m = await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text); return m.result.result.value; };
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}`}`); };
(async () => {
  const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page' && t.url.endsWith(APP + '.html'));
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r)); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  for (const width of [1920, 1366, 1100, 900]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 860, deviceScaleFactor: 1, mobile: false });
    for (const tab of await ev(`[...document.querySelectorAll('.rtabs button')].map(b => b.textContent)`)) {
      const cut = await ev(`(async () => { [...document.querySelectorAll('.rtabs button')].find(b => b.textContent === ${JSON.stringify(tab)}).click(); await new Promise(r => setTimeout(r, 40));
        const p = document.querySelector('.ribbon .panel').getBoundingClientRect();
        return [...document.querySelectorAll('.panel .items > :not(.br), .panel .gname')].filter(e => { const r = e.getBoundingClientRect(), g = e.closest('.group').getBoundingClientRect(), n = e.closest('.group').querySelector('.gname').getBoundingClientRect(); return r.width && (r.right > p.right + 1 || r.bottom > p.bottom + 1 || r.right > g.right + 1 || (!e.classList.contains('gname') && r.bottom > n.top + 2)); }).map(e => e.title || e.textContent); })()`);
      eq(`${APP} ${width}px ${tab}: everything is visible`, cut, []);
      if (process.env.SHOTS) require('fs').writeFileSync(`${process.env.SHOTS}/${APP}-${width}-${tab.replace(/\W/g, '')}.png`, Buffer.from((await cdp('Page.captureScreenshot', { clip: { x: 0, y: 0, width, height: 300, scale: 1 } })).result.data, 'base64'));
    }
  }
  await cdp('Emulation.clearDeviceMetricsOverride');
  console.log(fails ? `${fails} FAILED` : 'all ribbon checks OK'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
