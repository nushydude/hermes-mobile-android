/** The gateway and token in the setup QR code that `npm run setup:qr` shows, or null. */
export function readSetupCode(data: string): { baseUrl: string; token: string } | null {
  try {
    const { version, baseUrl, token } = JSON.parse(data);
    if (version !== 1 || typeof baseUrl !== "string" || typeof token !== "string" || !token)
      return null;
    return new URL(baseUrl).protocol === "https:" ? { baseUrl, token } : null;
  } catch {
    return null;
  }
}
