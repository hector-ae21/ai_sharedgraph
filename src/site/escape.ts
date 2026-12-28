const UNSAFE = /[<>&\u2028\u2029]/g;

/**
 * JSON that stays inside a script whatever its texts hold: the characters that
 * could end it or break a line are written as escapes.
 *
 * @param value - Data.
 * @returns The JSON.
 */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(
    UNSAFE,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/**
 * A data file of a site: a script that registers its content.
 *
 * @param id - Number of the file.
 * @param payload - What it holds.
 * @returns The script.
 */
export function dataScript(id: number, payload: unknown): string {
  return `sharedgraphData(${id},${scriptJson(payload)});\n`;
}
