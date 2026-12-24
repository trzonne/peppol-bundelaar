/**
 * Freemium-configuratie en publieke Polar.sh-instellingen.
 * FREEMIUM_ENABLED = true -> t/m FREE_FILE_LIMIT facturen per bundel gratis;
 * meer facturen vereist een geldige licentiesleutel (pas).
 * Alle waarden hieronder zijn publiek (checkout-links en organisatie-id); er is geen token of secret.
 */
export const FREEMIUM_ENABLED = true;
export const FREE_FILE_LIMIT = 3;

export const POLAR_ORG_ID = "1f64caf9-801d-48aa-8a4c-fc579801d8b1";
export const POLAR_VALIDATE_URL = "https://api.polar.sh/v1/customer-portal/license-keys/validate";
export const POLAR_CHECKOUT_QUARTER_URL = "https://buy.polar.sh/polar_cl_GxDJG6nLDmd8uLwW5xMnDr0DpItIPlNx5qPVD2Vk4mw";
export const POLAR_CHECKOUT_YEAR_URL = "https://buy.polar.sh/polar_cl_8AJujZgqm43CYJbbfEG2mdJyMovbQZTdl0C614I3Hp3";

export interface FreemiumState {
  enabled: boolean;
  limit: number;
}

/** Bepaalt of het freemium-hek actief is op basis van config en de query-string. */
export function resolveFreemium(search: string = ""): FreemiumState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const demo = params.get("demoLimit");
  const forced = demo === "1" || demo === "true";
  return { enabled: FREEMIUM_ENABLED || forced, limit: FREE_FILE_LIMIT };
}

/** Oude bestandslimiet (MVP). Niet meer gebruikt in de UI: alle facturen worden verwerkt, de export wordt geblokkeerd. */
export function applyFileLimit<T>(files: T[], state: FreemiumState): { accepted: T[]; skipped: T[] } {
  if (!state.enabled || files.length <= state.limit) return { accepted: files.slice(), skipped: [] };
  return { accepted: files.slice(0, state.limit), skipped: files.slice(state.limit) };
}

/**
 * Mag de volledige export (Excel/CSV/PDF-ZIP) gedownload worden?
 * T/m `limit` facturen altijd vrij; meer dan `limit` alleen met geldige pas.
 */
export function exportToegestaan(aantalFacturen: number, heeftGeldigePas: boolean, state: FreemiumState): boolean {
  if (!state.enabled) return true;
  if (aantalFacturen <= state.limit) return true;
  return heeftGeldigePas;
}
