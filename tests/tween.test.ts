// Runs with `node --test tests/` (Node 22.18+ runs TypeScript directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerpText } from "../src/dashboard/atoms/tween.ts";

test("lerpText ends exactly on the target text", () => {
  assert.equal(lerpText("40 % used", "73 % used", 1), "73 % used");
  assert.equal(lerpText("48.3 °C", "51.0 °C", 1), "51.0 °C");
  assert.equal(lerpText("1.2M", "1.3M", 1), "1.3M");
});

test("lerpText interpolates with the target's decimals", () => {
  assert.equal(lerpText("0 % used", "100 % used", 0.5), "50 % used");
  assert.equal(lerpText("40.0 °C", "50.0 °C", 0.25), "42.5 °C");
});

test("lerpText refuses texts of a different shape (they snap)", () => {
  assert.equal(lerpText("–", "48.3 °C", 0), null);
  assert.equal(lerpText("999K", "1M", 0), null);
  assert.equal(lerpText("48 °C", "118 °F", 0), null);
});
