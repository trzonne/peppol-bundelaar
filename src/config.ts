/**
 * Interne freemium-configuratie.
 * FREEMIUM_ENABLED = false  -> MVP volledig vrij bruikbaar.
 * FREEMIUM_ENABLED = true   -> maximaal FREE_FILE_LIMIT bestanden per bundel.
 * Testen zonder rebuild: open de app met ?demoLimit=1 (forceert de limiet aan).
 */
export const FREEMIUM_ENABLED = false;
export const FREE_FILE_LIMIT = 3;

export interface FreemiumState {
  enabled: boolean;
  limit: number;
}

/** Bepaalt of de limiet actief is op basis van config en de query-string. */
export function resolveFreemium(search: string = ""): FreemiumState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const demo = params.get("demoLimit");
  const forced = demo === "1" || demo === "true";
  return { enabled: FREEMIUM_ENABLED || forced, limit: FREE_FILE_LIMIT };
}

/** Past de limiet toe op een lijst invoerbestanden (in volgorde van toevoegen). */
export function applyFileLimit<T>(files: T[], state: FreemiumState): { accepted: T[]; skipped: T[] } {
  if (!state.enabled || files.length <= state.limit) return { accepted: files.slice(), skipped: [] };
  return { accepted: files.slice(0, state.limit), skipped: files.slice(state.limit) };
}
