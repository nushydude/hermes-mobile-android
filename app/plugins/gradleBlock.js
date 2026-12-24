/**
 * Put a named block at the end of a Gradle file, in place of any earlier version of the block. Expo
 * runs plugins again on a project that it generated before.
 */
module.exports = function setGradleBlock(contents, name, body) {
  const start = `// Hermes Mobile: ${name}`;
  const end = `// End of Hermes Mobile: ${name}`;
  const from = contents.indexOf(`\n${start}\n`);
  const to = contents.indexOf(`${end}\n`, from);
  if (from >= 0) {
    if (to < 0)
      throw new Error(
        `The Gradle block "${name}" has no end. Run \`npm run prebuild\` in app/, which starts from a new project.`,
      );
    contents = contents.slice(0, from) + contents.slice(to + end.length + 1);
  }
  return `${contents}\n${start}\n${body.trim()}\n${end}\n`;
};
