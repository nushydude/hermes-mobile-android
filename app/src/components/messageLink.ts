export type LinkTarget = {
  kind: "web" | "mail" | "other";
  /** The address to open or copy. */
  url: string;
  /** The host or the mail address that it leads to. */
  to: string;
  /** The text of the link already says where it leads. */
  shown: boolean;
};

const CONTROL = /[\u0000-\u001f\u007f]/;
/** Letters of other alphabets can look like Latin ones, so only plain text can name an address. */
const PLAIN = /^[\x21-\x7e]+…?$/;
const parse = (text: string) => {
  try {
    return new URL(text);
  } catch {
    return null;
  }
};
const withoutWww = (host: string) => host.replace(/^www\./, "");

function namesHost(label: string, url: URL) {
  if (!PLAIN.test(label)) return false;
  const scheme = /^https?:\/\//i.test(label);
  const named = parse(scheme ? label : `https://${label}`);
  return (
    !!named &&
    !named.username &&
    withoutWww(named.host) === withoutWww(url.host) &&
    (!scheme || named.protocol === url.protocol)
  );
}

/**
 * Reads the address of a link in a message. An agent writes both the address and the text, and may
 * repeat what it found on a web page, so the text can claim something else.
 */
export function readLink(href: string, text: string): LinkTarget {
  // Markdown also encodes the brackets around an IPv6 address.
  const address = href.trim().replace(/^(https?:\/\/)%5B([\da-f:.]+)%5D/i, "$1[$2]");
  const label = text.trim();
  const other = { kind: "other" as const, url: readable(address), to: "", shown: false };
  if (CONTROL.test(address)) return other;
  if (/^https?:/i.test(address)) {
    const url = parse(address);
    if (!url?.hostname) return other;
    return {
      kind: "web",
      url: url.toString(), // what was checked, not what another parser may make of the original
      to: url.host,
      shown: !url.username && !url.password && namesHost(label, url),
    };
  }
  if (/^mailto:/i.test(address)) {
    const [path, ...rest] = address.slice("mailto:".length).split("?");
    const to = readable(path);
    // An encoded line break could add mail headers.
    if (!to || /%(?:[01][0-9a-f]|7f)/i.test(path)) return other;
    return {
      kind: "mail",
      url: address,
      to,
      shown:
        !rest.length &&
        PLAIN.test(label) &&
        label.replace(/^mailto:/i, "").toLowerCase() === to.toLowerCase(),
    };
  }
  return other;
}

/** Markdown percent-encodes addresses, also a file path with a space. */
function readable(address: string) {
  try {
    const text = decodeURI(address);
    return CONTROL.test(text) ? address : text;
  } catch {
    return address;
  }
}
