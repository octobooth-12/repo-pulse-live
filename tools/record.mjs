import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';

const run = promisify(execFile);
const OUT = process.argv[2];
const R = 'octobooth-12/repo-pulse-live';
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/pulse-rec-profile',
  '--hide-scrollbars', '--window-size=1600,1000', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });

let page;
for (let i = 0; i < 60 && !page; i++) {
  try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {}
  if (!page) await sleep(250);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0, n = 0;
const pending = new Map();
const frames = [];
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); return; }
  if (msg.method === 'Page.screencastFrame') {
    const file = `f${String(n++).padStart(5, '0')}.jpg`;
    writeFileSync(`${OUT}/${file}`, Buffer.from(msg.params.data, 'base64'));
    frames.push({ file, t: msg.params.metadata.timestamp });
    send('Page.screencastFrameAck', { sessionId: msg.params.sessionId });
  }
});
const scroll = (top) => send('Runtime.evaluate', { expression: `window.scrollTo({ top: ${top}, behavior: 'smooth' })` });

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://localhost:4173/?poll=3' });
await sleep(3000);
await send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1600, maxHeight: 1000, everyNthFrame: 3 });
log('recording');
await sleep(5000);

const { stdout } = await run('gh', ['issue', 'create', '-R', R, '-t', '👋 Live demo: hello from the audience',
  '-b', 'Opened live while recording the Repo Pulse demo video.']);
const num = stdout.trim().split('/').pop();
log('opened issue', stdout.trim());
await sleep(9000);
await scroll('document.body.scrollHeight');
log('scrolled to PR lifecycle + CI health');
await sleep(9000);
await scroll(0);

const deadline = Date.now() + 75_000;
while (Date.now() < deadline) {
  const { stdout: c } = await run('gh', ['api', `repos/${R}/issues/${num}/comments`]);
  if (JSON.parse(c).some((x) => x.user.type === 'Bot')) { log('agent replied on GitHub'); break; }
  await sleep(2000);
}
await sleep(8000);
await send('Page.stopScreencast');
writeFileSync(`${OUT}/frames.json`, JSON.stringify(frames));
log('frames', frames.length);
ws.close();
chrome.kill();
process.exit(0);
