/**
 * How crew names paths for lsof, the program that says which processes work in
 * a folder: moved out of register.tsx, which may not pass 1 MiB.
 */

/** lsof run so: in the C locale, whatever the person's, so it names each path one way crew knows (lsofName). */
export const LSOF_ENV = { LC_ALL: 'C' }

/**
 * A path as lsof names it in the C locale: a byte past ASCII as `\xNN`, a
 * backslash doubled, a tab, newline, return, backspace or form feed as its C
 * escape, any other control character as `^` and a letter. One path's name
 * starts with its folder's name and a `/`.
 */
export const lsofName = (path: string): string => {
  const said: Record<number, string> = { 8: '\\b', 9: '\\t', 10: '\\n', 12: '\\f', 13: '\\r', 92: '\\\\' }
  let out = ''
  for (const byte of new TextEncoder().encode(path)) {
    if (said[byte] !== undefined) out += said[byte]
    else if (byte < 0x20) out += `^${String.fromCharCode(byte + 64)}`
    else if (byte >= 0x7f) out += `\\x${byte.toString(16).padStart(2, '0')}`
    else out += String.fromCharCode(byte)
  }
  return out
}
