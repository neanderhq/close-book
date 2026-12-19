import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { assertGalleryPaths } from "../scripts/support/gallery-manifest.mjs";

const manifest = await readFile(new URL("../.neander/template.yaml", import.meta.url), "utf8");
const paths = [
  ".neander/screenshots/cover.png",
  ".neander/screenshots/task-review.png",
  ".neander/screenshots/period-history.png",
];

test("the gallery follows the declared cover and screenshot order", () => {
  assert.doesNotThrow(() => assertGalleryPaths(manifest, paths));
});

test("the gallery rejects missing, unexpected, renamed or reordered captures", () => {
  const [cover, review, history] = paths;
  for (const captures of [
    [cover, review],
    [...paths, ".neander/screenshots/extra.png"],
    [cover, ".neander/screenshots/review.png", history],
    [cover, history, review],
  ]) {
    assert.throws(() => assertGalleryPaths(manifest, captures), /match the template manifest in order/);
  }
});
