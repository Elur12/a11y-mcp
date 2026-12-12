// Copy this file and fixtures/checkout.html into an empty directory outside the repo.
// In that directory, using Node 24, run the following commands.
//   npm init -y
//   npm install --ignore-scripts @guidepup/virtual-screen-reader@0.33.0 jsdom@29.1.1
//   node probe.mjs
// Only run the checked-in fixture. JSDOM executes its inline script with Node privileges.
import { readFileSync } from "node:fs";
import { virtual } from "@guidepup/virtual-screen-reader";
import { JSDOM } from "jsdom";

const html = readFileSync(new URL("./checkout.html", import.meta.url), "utf8");

for (const variant of ["a", "b", "c", "d"]) {
  const { window } = new JSDOM(html, {
    url: `http://localhost/?case=${variant}`,
    runScripts: "dangerously",
  });
  const { document } = window;
  await virtual.start({ container: document.body, window });
  try {
    async function record(step, action) {
      await virtual.clearSpokenPhraseLog();
      await action();
      console.log(variant, step, document.activeElement.tagName, await virtual.spokenPhraseLog());
    }
    const press = (key) => record(key, () => virtual.press(key));
    await press("Tab");
    await record("type", () => virtual.type("123"));
    await press("Tab");
    await press("Enter");
    if (document.activeElement.tagName === "BUTTON") await press("Shift+Tab");
    await record("next", () => virtual.next());
    await record("next", () => virtual.next());
  } finally {
    await virtual.stop();
    window.close();
  }
}
