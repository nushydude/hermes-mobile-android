/** The shares of the browser preview have data addresses. */
export function copySharedImage(source: string, _name: string) {
  const base64 = source.slice(source.indexOf(",") + 1);
  return {
    uri: source,
    size: base64.length,
    base64: async () => base64,
    remove: () => {},
  };
}
