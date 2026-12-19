import assert from "node:assert/strict";

export function assertGalleryPaths(manifest, capturedPaths) {
  // The gallery contract uses plain PNG paths in a top-level thumbnail and block list.
  const cover = manifest.match(/^thumbnail:[ \t]+([^\s]+)[ \t]*$/m)?.[1];
  const screens = manifest.match(/^screenshots:[ \t]*\r?\n((?:[ \t]+[^\r\n]+(?:\r?\n|$))+)/m)?.[1];
  assert.ok(cover && screens, "Expected thumbnail and screenshots in the template manifest");
  const paths = [cover, ...screens.trimEnd().split(/\r?\n/).map(line => {
    const path = line.match(/^[ \t]+-[ \t]+([^\s]+)[ \t]*$/)?.[1];
    assert.ok(path, "Expected a plain PNG path in the screenshots list");
    return path;
  })];
  assert.deepEqual(capturedPaths, paths, "Gallery captures must match the template manifest in order");
}
