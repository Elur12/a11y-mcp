import { type Browser, type CDPSession, chromium } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

let browser: Browser;
const hint = "Введите шесть цифр";

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});

afterAll(async () => {
  await browser?.close();
});

async function snapshot(cdp: CDPSession) {
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const visible = nodes.filter((node) => !node.ignored);
  const field = visible.find((node) => node.role?.value === "textbox");
  if (!field) throw new Error("Missing textbox in Chrome accessibility tree");
  expect(field.name?.value).toBe("Почтовый индекс");
  const text = visible.filter((node) => node.role?.value === "StaticText");
  return {
    hintVisible: text.some((node) => node.name?.value === hint),
    description: field.description?.value ?? "",
    invalid: field.properties?.find((p) => p.name === "invalid")?.value.value,
    // RootWebArea can also carry the focused flag.
    focus: visible
      .filter((node) => node.role?.value !== "RootWebArea")
      .filter((node) => node.properties?.some((p) => p.name === "focused" && p.value.value))
      .map((node) => node.role?.value),
  };
}

test.each([
  { variant: "a", refocus: false, linked: false },
  { variant: "b", refocus: true, linked: false },
  { variant: "c", refocus: false, linked: true },
  { variant: "d", refocus: true, linked: true },
])("checkout $variant: refocus=$refocus, linked=$linked", async ({ variant, refocus, linked }) => {
  const page = await browser.newPage();
  try {
    const url = new URL("../../fixtures/checkout.html", import.meta.url);
    url.searchParams.set("case", variant);
    await page.goto(url.href);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Accessibility.enable");
    const keys = page.keyboard;
    await keys.press("Tab");
    const clear = { hintVisible: false, description: "", invalid: "false" };
    expect(await snapshot(cdp)).toEqual({ ...clear, focus: ["textbox"] });

    await keys.type("123");
    await keys.press("Tab");
    await keys.press("Enter");
    expect(await snapshot(cdp)).toEqual({
      hintVisible: true,
      description: linked ? hint : "",
      invalid: String(linked),
      focus: [refocus ? "textbox" : "button"],
    });
    const active = await page.evaluate(() => document.activeElement?.tagName);
    expect(active).toBe(refocus ? "INPUT" : "BUTTON");

    if (!refocus) await keys.press("Shift+Tab");
    await keys.press("End");
    await keys.type("456");
    await keys.press("Tab");
    await keys.press("Enter");
    expect(await snapshot(cdp)).toEqual({ ...clear, focus: ["button"] });
    expect(await page.getByRole("status").innerText()).toBe("Доставка доступна");
  } finally {
    await page.close();
  }
});
