const test = require("node:test");
const assert = require("node:assert/strict");
const setGradleBlock = require("./gradleBlock");

// Run a plugin's Gradle edit on some contents, as Expo does.
async function run(plugin, contents) {
  const { mods } = plugin({ name: "App", slug: "app" });
  const config = await mods.android.appBuildGradle({
    modRequest: { nextMod: (config) => config },
    modResults: { contents },
  });
  return config.modResults.contents;
}

test("a changed block replaces the earlier one and leaves the rest alone", () => {
  const before = "android {\n}\n";
  let contents = setGradleBlock(before, "first", "\nold {\n}\n");
  contents = setGradleBlock(contents, "second", "other {\n}");
  contents = setGradleBlock(contents, "first", "new {\n}");
  assert.equal(contents.match(/first/g).length, 2);
  assert.equal(contents.includes("old"), false);
  assert.ok(contents.startsWith(before));
  assert.equal(contents, setGradleBlock(contents, "first", "new {\n}"));
  assert.match(contents, /other \{\n\}/);
});

test("refuses a block that lost its end", () => {
  const contents = setGradleBlock("", "first", "old {\n}").replace(/\/\/ End.*\n/, "");
  assert.throws(() => setGradleBlock(contents, "first", "new {\n}"), /has no end/);
});

for (const name of ["withPreviewSigning", "withWindowsBuildPaths"])
  test(`${name} leaves one current block however often it runs`, async () => {
    const plugin = require(`./${name}`);
    const once = await run(plugin, "android {\n}\n");
    assert.equal(await run(plugin, once), once);
    const older = once.replace(/cmake|keyAlias/, "older");
    assert.notEqual(older, once);
    assert.equal(await run(plugin, older), once);
  });
