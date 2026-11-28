export type PlaceVisitsPairing = {
  origin: string;
  code: string;
};

const hostPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/;
const codePattern = /^pvc1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export function readPlaceVisitsPairing(data: string): PlaceVisitsPairing | null {
  if (data.length > 512) return null;
  try {
    const value: unknown = JSON.parse(data);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    if (
      !("type" in value) ||
      value.type !== "home-dashboard-place-visits" ||
      !("version" in value) ||
      value.version !== 1 ||
      !("origin" in value) ||
      typeof value.origin !== "string" ||
      !("code" in value) ||
      typeof value.code !== "string" ||
      value.code.length !== 48 ||
      !codePattern.test(value.code) ||
      Object.keys(value).length !== 4
    ) {
      return null;
    }
    const address = new URL(value.origin);
    if (
      address.protocol !== "https:" ||
      address.origin !== value.origin ||
      !hostPattern.test(address.hostname)
    ) {
      return null;
    }
    return { origin: address.origin, code: value.code };
  } catch {
    return null;
  }
}
