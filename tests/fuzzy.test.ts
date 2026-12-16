// Runs with `node --test tests/` (Node 22.18+ runs TypeScript directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzzyFilter, fuzzyScore } from "../src/dashboard/services/fuzzy.ts";

const titles = ["Go to Overview", "Go to Server", "Fan boost 10 min", "Fan boost 30 min", "Message an agent"];

test("letters must appear in order", () => {
  assert.equal(fuzzyScore("fb10", "Fan boost 10 min") !== null, true);
  assert.equal(fuzzyScore("xyz", "Fan boost 10 min"), null);
  assert.equal(fuzzyScore("01bf", "Fan boost 10 min"), null);
});

test("empty query keeps everything in order", () => {
  assert.deepEqual(fuzzyFilter("", titles, (t) => t), titles);
});

test("best match first", () => {
  assert.equal(fuzzyFilter("fb30", titles, (t) => t)[0], "Fan boost 30 min");
  assert.equal(fuzzyFilter("serv", titles, (t) => t)[0], "Go to Server");
  assert.equal(fuzzyFilter("msg", titles, (t) => t)[0], "Message an agent");
});
