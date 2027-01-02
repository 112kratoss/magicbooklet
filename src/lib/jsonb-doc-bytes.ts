/** The UTF-8 length of a text, counted without an encoder so it runs anywhere. */
function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      // A surrogate pair is one character of four bytes.
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * How many characters Postgres writes a number in. It stores a JSON number exactly and prints it
 * with no exponent, so a number is as long as its digits and the zeros that place them:
 * `5e-324` is six characters of JSON and 326 of jsonb.
 */
function storedNumberLength(value: number): number {
  if (!Number.isFinite(value)) return 4; // JSON has no such number: it is written `null`.
  const text = JSON.stringify(value);
  const at = text.indexOf('e');
  if (at < 0) return text.length;
  const exponent = Number(text.slice(at + 1));
  const sign = text.startsWith('-') ? 1 : 0;
  const digits = at - sign - (text.lastIndexOf('.', at) < 0 ? 0 : 1);
  // 1.5e-7 is 0.00000015: "0.", the zeros before the digits, the digits.
  if (exponent < 0) return sign + 2 + (-exponent - 1) + digits;
  // 1.5e+21 is 1500000000000000000000: the digits, then zeros up to the decimal point.
  const whole = exponent + 1;
  return sign + (digits <= whole ? whole : digits + 1);
}

/**
 * How deep a document may nest. The count below follows whatever it is given, before any
 * validator has seen it, so without a limit its depth, and the server's stack, were the
 * sender's to choose.
 */
export const JSONB_DOC_MAX_DEPTH = 32;

/** The document nests deeper than any the app stores: it is not one. */
export class JsonbDocTooDeepError extends Error {
  constructor() {
    super(`a stored document nests at most ${JSONB_DOC_MAX_DEPTH} levels deep`);
  }
}

function storedBytes(value: unknown, depth = 0): number {
  if (value === null || value === undefined) return 4;
  switch (typeof value) {
    case 'number':
      return storedNumberLength(value);
    case 'boolean':
      return value ? 4 : 5;
    case 'string':
      return utf8Bytes(JSON.stringify(value));
    case 'object':
      break;
    default:
      return 4; // What JSON cannot say (a function, a symbol) it writes `null` in a list.
  }
  if (depth >= JSONB_DOC_MAX_DEPTH) throw new JsonbDocTooDeepError();
  let bytes = 2;
  let members = 0;
  if (Array.isArray(value)) {
    for (const item of value) {
      bytes += storedBytes(item, depth + 1);
      members++;
    }
  } else {
    for (const [key, member] of Object.entries(value as Record<string, unknown>)) {
      // JSON leaves a member out when its value is one it cannot say.
      if (member === undefined || typeof member === 'function' || typeof member === 'symbol') continue;
      bytes += utf8Bytes(JSON.stringify(key)) + 2 + storedBytes(member, depth + 1);
      members++;
    }
  }
  return bytes + (members > 1 ? 2 * (members - 1) : 0);
}

/**
 * A document's size as the database holds it: the UTF-8 bytes of its `jsonb` text
 * (`octet_length(doc::text)`, which the tables record as `doc_bytes`). That text is wider than
 * compact JSON, a space after every `:` and `,`, and a number is written with no exponent, so a
 * document of very small numbers is far larger stored than sent. The server's cap and the table's
 * checks count this one measure; `video_edits.test.sql` holds this function to Postgres on a
 * document of the hard cases. Throws `JsonbDocTooDeepError` for a value nested too deep.
 */
export function jsonbDocBytes(doc: unknown): number {
  return storedBytes(doc);
}
