// Scripted browser run of the Act I slice (optional dev tool; needs Playwright + Chromium).
// Usage: npm start (in another terminal), then `node scripts/e2e.cjs` → screenshots/ .
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const URL = process.env.URL || 'http://localhost:5173/?debug';
const OUT = path.join(__dirname, '..', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  portrait: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  landscape: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true },
};

function check(cond, msg) {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  console.log(`  ok - ${msg}`);
}

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  for (const [name, opts] of Object.entries(VIEWPORTS)) {
    console.log(name);
    const ctx = await browser.newContext({ deviceScaleFactor: 2, ...opts });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
    await page.goto(URL);
    await page.waitForTimeout(400);
    if (name === 'desktop') await page.screenshot({ path: path.join(OUT, `${name}-0-title.png`) });
    await page.click('#ovButton');
    await page.waitForTimeout(300);
    check(await page.evaluate(() => window.__df.mode === 'playing'), 'dive started');

    // Radio: tune to the SURVEYOR distress loop.
    await page.evaluate(() => window.__df.controls.setFreq(88.1));
    await page.waitForTimeout(3000);
    const transcript = await page.textContent('#transcript');
    check(transcript.includes('MAYDAY'), 'tuning 88.1 Hz reveals the distress log');
    await page.keyboard.press('Space');
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT, `${name}-1-radio.png`) });

    // Bulkhead: park above it, match 118.4 Hz, hold PING.
    await page.evaluate(() => {
      const g = window.__df.game;
      g.bell.x = g.bell.px = g.world.bulkhead.x;
      g.bell.y = g.bell.py = 345;
      window.__df.controls.setFreq(118.4);
    });
    if (opts.hasTouch) {
      const box = await page.locator('#ping').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(1300);
      await page.screenshot({ path: path.join(OUT, `${name}-2-resonance.png`) });
      await page.waitForTimeout(1100);
      await page.mouse.up();
    } else {
      await page.keyboard.down('Space');
      await page.waitForTimeout(1300);
      await page.screenshot({ path: path.join(OUT, `${name}-2-resonance.png`) });
      await page.waitForTimeout(1100);
      await page.keyboard.up('Space');
    }
    check(await page.evaluate(() => window.__df.game.bulkhead.open), 'holding a matched tone shatters the bulkhead');
    check(await page.evaluate(() => window.__df.game.maw.state !== 'dormant'), 'the Lure-Maw is awake');

    // Cavern: go silent, ping to see it.
    await page.evaluate(() => {
      const g = window.__df.game;
      g.bell.x = g.bell.px = g.maw.x - 55;
      g.bell.y = g.bell.py = g.maw.y - 30;
    });
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__df.controls.setFreq(300));
    await page.keyboard.press('Space');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT, `${name}-3-maw.png`) });
    check(await page.evaluate(() => window.__df.game.bell.silent), 'silent mode on');

    // Finish: Relay 7.
    await page.evaluate(() => {
      const g = window.__df.game;
      g.maw.state = 'patrol';
      g.maw.x = g.world.mawWaypoints[0].x;
      g.maw.y = g.world.mawWaypoints[0].y;
      g.bell.x = g.bell.px = g.world.beacon.x;
      g.bell.y = g.bell.py = g.world.beacon.y - 25;
    });
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(3000);
    await page.keyboard.up('KeyS');
    await page.waitForTimeout(1800);
    check(await page.evaluate(() => window.__df.game.status === 'won'), 'reaching Relay 7 wins');
    check(await page.isVisible('#overlay'), 'end card shown');
    await page.screenshot({ path: path.join(OUT, `${name}-4-win.png`) });
    await ctx.close();
  }
  await browser.close();
  if (errors.length) {
    console.log(errors.join('\n'));
    process.exit(1);
  }
  console.log('no page errors');
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
