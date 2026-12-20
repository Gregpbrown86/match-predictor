// Builds the online (phone) version into the "site" folder: the same page plus
// one ready-made file of predictions per league. GitHub runs this every 15 minutes.
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, readJson, withOldestAllowed, writeJson } from './lib/data.mjs';
import { LEAGUES } from './lib/leagues.mjs';
import { predict } from './lib/predict.mjs';

const here = (path) => new URL(path, import.meta.url);
await rm(here('./site'), { recursive: true, force: true });
await mkdir(here('./site/data'), { recursive: true });

const ready = [];
for (const league of LEAGUES) {
  const saved = join(DATA_DIR, 'online', `${league.id}.json`);
  let result;
  try {
    result = await withOldestAllowed(60_000, () => predict(league.id));
    // The injury write-ups belong to ESPN, so the public page shows only the status.
    if (league.twoWay) for (const g of result.games) for (const p of [...g.why.homeOut, ...g.why.awayOut]) if (!p.rumour) p.note = p.note.split('. ')[0];
    await writeJson(saved, result);
    console.log(`${league.name}: ${result.games.length} games`, result.warnings);
  } catch (err) {
    result = await readJson(saved, null); // keeps its old time, so the page can say it is out of date
    console.error(`${league.name} failed, ${result ? 'using the last good copy' : 'leaving it out'}:`, err);
  }
  if (!result) continue;
  await writeFile(here(`./site/data/${league.id}.json`), JSON.stringify(result));
  ready.push({ id: league.id, name: league.name, twoWay: !!league.twoWay });
}
if (!ready.length) throw new Error('No league could be predicted');
await writeFile(here('./site/data/leagues.json'), JSON.stringify(ready));

const page = await readFile(here('./public/index.html'), 'utf8');
const head = '<link rel="icon" href="/icon.ico">';
if (!page.includes('<html lang="en">') || !page.includes(head)) throw new Error('public/index.html has changed: update site.mjs');
await writeFile(here('./site/index.html'), page.replace('<html lang="en">', '<html lang="en" data-online>').replace(head, `<link rel="icon" href="icon.ico">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="manifest" href="app.webmanifest">
<meta name="apple-mobile-web-app-title" content="Predictor">
<meta name="theme-color" content="#14693c">
<meta name="robots" content="noindex">`));
await writeFile(here('./site/app.webmanifest'), JSON.stringify({
  name: 'Match Predictor', short_name: 'Predictor', start_url: './', scope: './', display: 'standalone', background_color: '#111613', theme_color: '#14693c',
  icons: [192, 512].map((n) => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any maskable' })),
}));
for (const file of ['icon.ico', 'icon-180.png', 'icon-192.png', 'icon-512.png']) await copyFile(here(`./public/${file}`), here(`./site/${file}`));
