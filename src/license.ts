/**
 * Licentiesleutel-controle via de publieke Polar.sh customer-portal validatie.
 * 100% client-side: alleen de ingevoerde sleutel en het publieke organisatie-id gaan naar Polar.
 * Facturen worden nooit verzonden.
 */
import { POLAR_ORG_ID, POLAR_VALIDATE_URL } from "./config";

export const LICENSE_STORAGE_KEY = "peppol-bundelaar-pas";
/** Hervalideer bij reload als de vervaldatum binnen deze termijn valt (of al verstreken is). */
export const REVALIDATE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface OpgeslagenPas {
  key: string;
  /** ISO-datum of null (geen einddatum). */
  expires_at: string | null;
  /** Tijdstip van laatste geslaagde validatie (ms). */
  checked_at: number;
}

export type ValidatieResultaat =
  | { ok: true; pas: OpgeslagenPas }
  | { ok: false; reden: "ongeldig" | "verlopen" | "netwerk" | "leeg"; melding: string };

export const MELDINGEN = {
  leeg: "Vul eerst je licentiesleutel in.",
  ongeldig: "Deze licentiesleutel is niet geldig. Controleer of je de sleutel volledig hebt overgenomen (bijv. PEPPOL-7D-... of PEPPOL-1Y-...).",
  verlopen: "Deze pas is verlopen. Koop een nieuwe bundel of jaartoegang om verder te gaan.",
  netwerk: "De licentiesleutel kon niet worden gecontroleerd. Controleer je internetverbinding en probeer het opnieuw.",
  ok: "Sleutel geactiveerd. Je kunt nu een heel kwartaal in één keer bundelen.",
} as const;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Is de vervaldatum verstreken? Geen einddatum (null/undefined) = niet verlopen. */
export function isVerlopen(expires_at: string | null | undefined, now: number = Date.now()): boolean {
  if (!expires_at) return false;
  const t = new Date(expires_at).getTime();
  if (Number.isNaN(t)) return false;
  return t <= now;
}

/** Geldig als status "granted" is en de pas niet verlopen is. */
export function isGeldigeRespons(data: unknown, now: number = Date.now()): boolean {
  if (!data || typeof data !== "object") return false;
  const d = data as { status?: unknown; expires_at?: unknown };
  if (d.status !== "granted") return false;
  const exp = typeof d.expires_at === "string" ? d.expires_at : null;
  return !isVerlopen(exp, now);
}

/** Moet een opgeslagen pas bij reload stil hervalideerd worden? */
export function moetHervalideren(pas: OpgeslagenPas | null, now: number = Date.now()): boolean {
  if (!pas) return false;
  if (!pas.expires_at) return false;
  const t = new Date(pas.expires_at).getTime();
  if (Number.isNaN(t)) return false;
  return t - now <= REVALIDATE_WINDOW_MS;
}

/** Controleert een sleutel bij Polar. */
export async function valideerSleutel(key: string, fetchFn: FetchLike = fetch, now: number = Date.now()): Promise<ValidatieResultaat> {
  const sleutel = (key ?? "").trim();
  if (!sleutel) return { ok: false, reden: "leeg", melding: MELDINGEN.leeg };
  let res: Response;
  try {
    res = await fetchFn(POLAR_VALIDATE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ key: sleutel, organization_id: POLAR_ORG_ID }),
    });
  } catch {
    return { ok: false, reden: "netwerk", melding: MELDINGEN.netwerk };
  }
  if (res.status === 404 || res.status === 403 || res.status === 422 || res.status === 400) {
    return { ok: false, reden: "ongeldig", melding: MELDINGEN.ongeldig };
  }
  if (!res.ok) return { ok: false, reden: "netwerk", melding: MELDINGEN.netwerk };
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, reden: "netwerk", melding: MELDINGEN.netwerk };
  }
  const d = (data ?? {}) as { status?: unknown; expires_at?: unknown };
  const exp = typeof d.expires_at === "string" ? d.expires_at : null;
  if (d.status === "granted" && isVerlopen(exp, now)) {
    return { ok: false, reden: "verlopen", melding: MELDINGEN.verlopen };
  }
  if (!isGeldigeRespons(data, now)) {
    return { ok: false, reden: "ongeldig", melding: MELDINGEN.ongeldig };
  }
  return { ok: true, pas: { key: sleutel, expires_at: exp, checked_at: now } };
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function veiligeStorage(s?: StorageLike): StorageLike | null {
  if (s) return s;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function leesPas(storage?: StorageLike): OpgeslagenPas | null {
  const s = veiligeStorage(storage);
  if (!s) return null;
  try {
    const raw = s.getItem(LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<OpgeslagenPas>;
    if (!p || typeof p.key !== "string" || !p.key) return null;
    return { key: p.key, expires_at: typeof p.expires_at === "string" ? p.expires_at : null, checked_at: typeof p.checked_at === "number" ? p.checked_at : 0 };
  } catch {
    return null;
  }
}

export function bewaarPas(pas: OpgeslagenPas, storage?: StorageLike): void {
  const s = veiligeStorage(storage);
  try {
    s?.setItem(LICENSE_STORAGE_KEY, JSON.stringify(pas));
  } catch {
    /* opslag niet beschikbaar: pas geldt dan alleen voor deze sessie */
  }
}

export function wisPas(storage?: StorageLike): void {
  const s = veiligeStorage(storage);
  try {
    s?.removeItem(LICENSE_STORAGE_KEY);
  } catch {
    /* negeren */
  }
}

/**
 * Bij reload: bepaal of de opgeslagen pas nog geldt.
 * - lokaal verlopen of binnen 24 uur van verlopen: stil hervalideren bij Polar.
 *   - ongeldig/verlopen volgens Polar -> pas wissen.
 *   - netwerkfout -> lokaal verlopen pas telt niet meer; nog niet verlopen pas blijft geldig.
 * - anders: lokaal geldig zonder netwerkverkeer.
 */
export async function controleerOpgeslagenPas(
  storage?: StorageLike,
  fetchFn: FetchLike = fetch,
  now: number = Date.now(),
): Promise<OpgeslagenPas | null> {
  const pas = leesPas(storage);
  if (!pas) return null;
  if (!moetHervalideren(pas, now)) {
    if (isVerlopen(pas.expires_at, now)) {
      wisPas(storage);
      return null;
    }
    return pas;
  }
  const r = await valideerSleutel(pas.key, fetchFn, now);
  if (r.ok) {
    bewaarPas(r.pas, storage);
    return r.pas;
  }
  if (r.reden === "netwerk" && !isVerlopen(pas.expires_at, now)) return pas;
  wisPas(storage);
  return null;
}

/** "Pas actief t/m DD-MM-YYYY" of "Pas actief" zonder einddatum. */
export function pasLabel(pas: OpgeslagenPas): string {
  if (!pas.expires_at) return "Pas actief";
  const d = new Date(pas.expires_at);
  if (Number.isNaN(d.getTime())) return "Pas actief";
  const p = (n: number) => String(n).padStart(2, "0");
  return `Pas actief t/m ${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
}
