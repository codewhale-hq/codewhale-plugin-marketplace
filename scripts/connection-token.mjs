// How a service that takes a key wants it sent. The Platform and the App read
// the same description, so what they refuse is refused here first.
const NAME = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9._-]{0,31}$/;
const LABEL = /^[^\u0000-\u001f\u007f]{1,40}$/;
// These carry the request itself, or belong to a proxy or the MCP transport.
const REFUSED = new Set(['host', 'cookie', 'set-cookie', 'content-type', 'content-length', 'content-encoding', 'accept', 'accept-encoding', 'user-agent',
  'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'expect', 'origin', 'referer', 'forwarded', 'via']);
const REFUSED_PREFIXES = ['mcp-', 'proxy-', 'sec-', 'x-forwarded-', 'cf-'];

// What is wrong with an entry's `token`, or null. `url` is where a person makes
// the key. `headers` is left out for the usual `Authorization: Bearer <key>`.
export function tokenProblem(token) {
  if (!token || typeof token !== 'object' || Array.isArray(token)) return 'token is not an object';
  if (Object.keys(token).some(key => !['url', 'headers'].includes(key))) return 'token has a field nobody reads';
  try {
    const url = new URL(token.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return 'token.url is not a plain https address';
  } catch { return 'token.url is not an address'; }
  const { headers } = token;
  if (headers === undefined) return null;
  if (!Array.isArray(headers) || headers.length < 1 || headers.length > 4) return 'token.headers takes one to four headers';
  const seen = new Set();
  for (const header of headers) {
    if (!header || typeof header !== 'object' || Object.keys(header).some(key => !['name', 'scheme', 'label'].includes(key))) return 'a header has a field nobody reads';
    const name = String(header.name).toLowerCase();
    if (!NAME.test(header.name) || REFUSED.has(name) || REFUSED_PREFIXES.some(prefix => name.startsWith(prefix))) return `a key cannot be sent in ${header.name}`;
    if (seen.has(name)) return `${header.name} is named twice`;
    if (header.scheme !== undefined && !SCHEME.test(header.scheme)) return `${header.name}: not a scheme`;
    if (header.label !== undefined && (!LABEL.test(header.label) || header.label !== header.label.trim())) return `${header.name}: not a label`;
    if (headers.length > 1 && !header.label) return `${header.name} needs a label to tell the keys apart`;
    seen.add(name);
  }
  if (headers.length === 1 && headers[0].name.toLowerCase() === 'authorization' && headers[0].scheme?.toLowerCase() === 'bearer') return 'leave headers out for the usual Authorization: Bearer';
  return null;
}

// The environment variable the terminal client reads the key from.
export const tokenEnv = entry => entry.env ?? `${entry.id.toUpperCase().replace(/-/g, '_')}_API_KEY`;
