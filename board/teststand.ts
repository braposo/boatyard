// The panel tests' stand-in for Orca. Orca takes a panel request only as strict JSON, so this refuses an
// undefined field (or NaN) at any depth, as Orca does. A request with no input at all is fine.

/** The paths of the values Orca refuses. */
export function refused(v: unknown, path: string): string[] {
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)) return []
  if (Array.isArray(v)) return v.flatMap((x, i) => refused(x, `${path}.${i}`))
  if (typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v))) return Object.entries(v as object).flatMap(([k, x]) => refused(x, `${path}.${k}`))
  return [`${path}: ${String(v)}`]
}

export const strict =
  (request: (name: any, input?: any) => any) =>
  (name: string, input?: unknown): any => {
    const bad = input === undefined ? [] : refused(input, 'input')
    return bad.length ? Promise.reject(new Error(`input: Invalid input (${name}: ${bad.join(', ')})`)) : request(name, input)
  }
