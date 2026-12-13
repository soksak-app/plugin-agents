// Checks the icons of the plugin pages (A81, docs/spec/definitions.md#controls-and-dialogs): the plus icon is the design's svg of 16 by 16,
// stroked with currentColor, and the button 그룹 추가 holds that path with its label.
import assert from "node:assert/strict";
import test from "node:test";
import { iconButtonContent, iconSvg } from "../ui/icon.js";

test("the plus icon is the design's svg: a 16 by 16 box, stroke currentColor 1.6 with round caps and joins, and the path M8 3v10M3 8h10", () => {
  const svg = iconSvg("plus");
  assert.match(svg, /^<svg /);
  for (const attribute of ['width="16"', 'height="16"', 'viewBox="0 0 16 16"', 'fill="none"', 'stroke="currentColor"', 'stroke-width="1.6"', 'stroke-linecap="round"', 'stroke-linejoin="round"']) {
    assert.ok(svg.includes(attribute), `${attribute} is missing from the plus icon`);
  }
  assert.ok(svg.includes('<path d="M8 3v10M3 8h10"/>'), "the plus icon has no path M8 3v10M3 8h10");
});

test("the button 그룹 추가 holds the plus icon's svg before its label", () => {
  const content = iconButtonContent("plus", "그룹 추가");
  assert.ok(content.startsWith(iconSvg("plus")), "the button does not start with the plus icon");
  assert.ok(content.includes('<path d="M8 3v10M3 8h10"/>'), "the button holds no plus path");
  assert.ok(content.endsWith("<span>그룹 추가</span>"), "the button does not end with its label");
});

test("the button with an icon centres the icon and the label on one line", async () => {
  const page = await (await import("node:fs/promises")).readFile(new URL("../ui/definitions.html", import.meta.url), "utf8");
  assert.match(page, /#add-group \{ display: inline-flex; align-items: center; \}/u);
});

test("an icon that the plugin does not define is refused", () => {
  assert.throws(() => iconSvg("minus"), /icon minus is not defined/);
});
