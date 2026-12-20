// Local web server. Only reachable from this computer.
// With --open it behaves like a desktop app: it opens its own window and
// shuts down shortly after that window is closed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { withOldestAllowed } from './lib/data.mjs';
import { leagueById, LEAGUES } from './lib/leagues.mjs';
import { predict } from './lib/predict.mjs';

const PORT = Number(process.env.PORT) || 4180;
const url = `http://localhost:${PORT}`;
const asApp = process.argv.includes('--open');
const MINUTE = 60_000;

const state = new Map(LEAGUES.map((l) => [l.id, { latest: null, running: null }]));
// fresh = re-download everything that changes, unless that was done in the last minute.
async function getPredictions(id, fresh) {
  const s = state.get(id);
  const maxAge = fresh ? MINUTE : 10 * MINUTE;
  const good = () => s.latest && Date.now() - s.latest.at < maxAge && (!fresh || s.latest.fresh);
  if (good()) return s.latest.data;
  if (s.running) {
    const data = await s.running;
    if (!fresh || good()) return data;
  }
  s.running ??= withOldestAllowed(fresh ? MINUTE : Infinity, async () => {
    const data = await predict(id);
    s.latest = { at: Date.now(), data, fresh };
    return data;
  }).finally(() => { s.running = null; });
  return s.running;
}

let windows = 0, closing = null;
function windowOpened(res) {
  clearTimeout(closing);
  windows++;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  res.write(': open\n\n');
  res.on('close', () => {
    windows--;
    // The pause lets a page reload without stopping the app.
    if (asApp && windows === 0) closing = setTimeout(() => process.exit(), 5000);
  });
}

const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/icon.ico': ['icon.ico', 'image/x-icon'] };
const server = createServer(async (req, res) => {
  try {
    const { pathname, searchParams } = new URL(req.url, url);
    const sendJson = (value) => res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
    if (pathname === '/api/leagues') sendJson(LEAGUES.map(({ id, name, twoWay }) => ({ id, name, twoWay: !!twoWay })));
    else if (pathname === '/api/predictions') {
      const league = leagueById(searchParams.get('league') ?? 'epl');
      if (league) sendJson(await getPredictions(league.id, searchParams.has('fresh')));
      else res.writeHead(404).end();
    } else if (pathname === '/api/open') {
      windowOpened(res);
    } else if (Object.hasOwn(FILES, pathname)) {
      const [file, type] = FILES[pathname];
      const body = await readFile(new URL(`./public/${file}`, import.meta.url));
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }).end(body);
    } else res.writeHead(404).end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
});

function openWindow() {
  if (!asApp) return;
  const browser = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .flatMap((dir) => [`${dir}\\Microsoft\\Edge\\Application\\msedge.exe`, `${dir}\\Google\\Chrome\\Application\\chrome.exe`])
    .find((path) => existsSync(path));
  const [command, args] = browser ? [browser, [`--app=${url}`, '--window-size=900,950']] : ['explorer.exe', [url]];
  spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
}
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`Already running at ${url}`);
  openWindow();
});
server.listen(PORT, 'localhost', () => {
  console.log(`Match Predictor is running at ${url}`);
  openWindow();
  // If no window ever connects, do not stay running unseen.
  if (asApp) closing = setTimeout(() => process.exit(), 2 * MINUTE);
});
