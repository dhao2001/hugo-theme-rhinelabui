import { readFile, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { bootFixture, captureMoments, BOOT_TIMING, BOOT_FRAMES } from "../../tests/boot-harness.mjs";

export const viewport = { width: 1920, height: 1080 };

export async function run({ browser, work, directory, output }) {
  const page = await browser.newPage({ viewport });
  await bootFixture(page);
  const measurements = {};
  for (const [name, time] of Object.entries(captureMoments)) {
    measurements[name] = await page.evaluate(time => {
      const state = window.bootState.seek(time);
      return { time, step: state.step, lines: state.auth,
        boxes: [...document.querySelectorAll(".rl-boot-auth-line")].map(line => {
          const box = line.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        }) };
    }, time);
    await page.screenshot({ path: join(directory, `${name}.png`) });
  }
  await output.save("summary.json", measurements);
  await page.close();

  const context = await browser.newContext({ viewport,
    recordVideo: { dir: work, size: viewport } });
  const videoPage = await context.newPage();
  await bootFixture(videoPage, { manual: false });
  await videoPage.waitForTimeout(BOOT_FRAMES.welcomeEnd * 1000 / BOOT_TIMING.fps + 100);
  await videoPage.evaluate(() => window.bootState.release());
  await videoPage.waitForTimeout(BOOT_TIMING.fadeSeconds * 1000 + 100);
  const video = videoPage.video();
  await context.close();
  const recorded = await video.path();
  await copyFile(recorded, join(directory, "boot.webm"));

  const sheet = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const cells = await Promise.all(Object.entries(captureMoments).map(async ([name, time]) => {
    const image = (await readFile(join(directory, `${name}.png`))).toString("base64");
    return `<figure><img src="data:image/png;base64,${image}"><figcaption>${name} · ${time.toFixed(3)} s</figcaption></figure>`;
  }));
  await sheet.setContent(`<style>body{margin:0;padding:12px;background:#202420;color:white;font:14px sans-serif;display:grid;grid-template-columns:repeat(4,1fr);gap:12px}figure{margin:0}img{width:100%;display:block}figcaption{padding:7px 0}</style>${cells.join("")}`);
  await sheet.screenshot({ path: join(directory, "contact-sheet.png"), fullPage: true });
  const authCells = cells.filter((_, i) => /blink|three-dots/.test(Object.keys(captureMoments)[i]));
  await sheet.setContent(`<style>body{margin:0;padding:12px;background:#202420;color:white;font:18px sans-serif;display:grid;grid-template-columns:repeat(2,1fr);gap:12px}figure{margin:0}img{width:100%;display:block}figcaption{padding:7px 0}</style>${authCells.join("")}`);
  await sheet.screenshot({ path: join(directory, "auth-blink-contact-sheet.png"), fullPage: true });
  await sheet.close();
}
