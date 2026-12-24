import { describe, it, expect, beforeEach } from "vitest";
import { exportToegestaan, resolveFreemium, FREE_FILE_LIMIT, FREEMIUM_ENABLED, POLAR_ORG_ID, POLAR_VALIDATE_URL } from "../src/config";
import {
  LICENSE_STORAGE_KEY,
  bewaarPas,
  controleerOpgeslagenPas,
  isGeldigeRespons,
  isVerlopen,
  leesPas,
  moetHervalideren,
  pasLabel,
  valideerSleutel,
  wisPas,
  type OpgeslagenPas,
} from "../src/license";

const NU = Date.parse("2026-12-24T08:00:00Z");
const DAG = 24 * 60 * 60 * 1000;

function geheugenOpslag() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    _map: m,
  };
}

function mockFetch(status: number, body: unknown, spy?: { calls: { url: string; init?: RequestInit }[] }) {
  return async (url: string, init?: RequestInit) => {
    spy?.calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
}

const netwerkFout = async () => {
  throw new TypeError("Failed to fetch");
};

describe("3-facturenlimiet", () => {
  const s = resolveFreemium("");
  it("freemium-hek staat aan met limiet 3", () => {
    expect(FREEMIUM_ENABLED).toBe(true);
    expect(FREE_FILE_LIMIT).toBe(3);
    expect(s).toEqual({ enabled: true, limit: 3 });
  });
  it("t/m 3 facturen is export altijd toegestaan zonder pas", () => {
    for (const n of [0, 1, 2, 3]) expect(exportToegestaan(n, false, s)).toBe(true);
  });
  it("meer dan 3 facturen is geblokkeerd zonder geldige pas", () => {
    expect(exportToegestaan(4, false, s)).toBe(false);
    expect(exportToegestaan(25, false, s)).toBe(false);
  });
  it("meer dan 3 facturen is toegestaan met geldige pas", () => {
    expect(exportToegestaan(4, true, s)).toBe(true);
    expect(exportToegestaan(25, true, s)).toBe(true);
  });
});

describe("Polar-validatie (mock)", () => {
  it("stuurt POST met JSON-body key + organization_id naar het publieke endpoint", async () => {
    const spy = { calls: [] as { url: string; init?: RequestInit }[] };
    await valideerSleutel("  PEPPOL-7D-TEST  ", mockFetch(200, { status: "granted", expires_at: null }, spy), NU);
    expect(spy.calls).toHaveLength(1);
    expect(spy.calls[0].url).toBe(POLAR_VALIDATE_URL);
    expect(spy.calls[0].init?.method).toBe("POST");
    expect((spy.calls[0].init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(spy.calls[0].init?.body))).toEqual({ key: "PEPPOL-7D-TEST", organization_id: POLAR_ORG_ID });
  });

  it("status granted zonder einddatum is geldig", async () => {
    const r = await valideerSleutel("PEPPOL-1Y-A", mockFetch(200, { status: "granted", expires_at: null }), NU);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.pas.expires_at).toBeNull();
  });

  it("status granted met toekomstige einddatum is geldig", async () => {
    const exp = new Date(NU + 7 * DAG).toISOString();
    const r = await valideerSleutel("PEPPOL-7D-B", mockFetch(200, { status: "granted", expires_at: exp }), NU);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.pas.expires_at).toBe(exp);
  });

  it("verlopen expires_at is ongeldig", async () => {
    const exp = new Date(NU - DAG).toISOString();
    const r = await valideerSleutel("PEPPOL-7D-C", mockFetch(200, { status: "granted", expires_at: exp }), NU);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reden).toBe("verlopen");
    expect(isGeldigeRespons({ status: "granted", expires_at: exp }, NU)).toBe(false);
  });

  it("status revoked is ongeldig", async () => {
    const r = await valideerSleutel("PEPPOL-7D-D", mockFetch(200, { status: "revoked", expires_at: null }), NU);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reden).toBe("ongeldig");
  });

  it("HTTP 404 is ongeldig", async () => {
    const r = await valideerSleutel("BESTAAT-NIET", mockFetch(404, { detail: "Not found" }), NU);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reden).toBe("ongeldig");
  });

  it("netwerkfout geeft nette Nederlandse melding", async () => {
    const r = await valideerSleutel("PEPPOL-7D-E", netwerkFout, NU);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reden).toBe("netwerk");
      expect(r.melding).toMatch(/internetverbinding/);
    }
  });

  it("lege sleutel wordt niet naar Polar gestuurd", async () => {
    const spy = { calls: [] as { url: string; init?: RequestInit }[] };
    const r = await valideerSleutel("   ", mockFetch(200, { status: "granted" }, spy), NU);
    expect(r.ok).toBe(false);
    expect(spy.calls).toHaveLength(0);
  });
});

describe("localStorage en hervalidatie", () => {
  let opslag: ReturnType<typeof geheugenOpslag>;
  beforeEach(() => {
    opslag = geheugenOpslag();
  });

  it("opslaan, lezen en wissen van de pas", () => {
    const p: OpgeslagenPas = { key: "PEPPOL-1Y-X", expires_at: null, checked_at: NU };
    bewaarPas(p, opslag);
    expect(opslag.getItem(LICENSE_STORAGE_KEY)).toBeTruthy();
    expect(leesPas(opslag)).toEqual(p);
    wisPas(opslag);
    expect(leesPas(opslag)).toBeNull();
  });

  it("beschadigde opslag geeft null", () => {
    opslag.setItem(LICENSE_STORAGE_KEY, "{niet json");
    expect(leesPas(opslag)).toBeNull();
  });

  it("pas zonder einddatum of met einddatum > 24 uur: geen hervalidatie, geen netwerk", async () => {
    expect(moetHervalideren({ key: "a", expires_at: null, checked_at: NU }, NU)).toBe(false);
    expect(moetHervalideren({ key: "a", expires_at: new Date(NU + 3 * DAG).toISOString(), checked_at: NU }, NU)).toBe(false);
    bewaarPas({ key: "PEPPOL-1Y-X", expires_at: new Date(NU + 3 * DAG).toISOString(), checked_at: NU }, opslag);
    const spy = { calls: [] as { url: string; init?: RequestInit }[] };
    const p = await controleerOpgeslagenPas(opslag, mockFetch(200, {}, spy), NU);
    expect(p?.key).toBe("PEPPOL-1Y-X");
    expect(spy.calls).toHaveLength(0);
  });

  it("einddatum binnen 24 uur: stil hervalideren; verlengd door Polar -> bijgewerkt", async () => {
    const bijna = new Date(NU + 2 * 60 * 60 * 1000).toISOString();
    const nieuw = new Date(NU + 365 * DAG).toISOString();
    expect(moetHervalideren({ key: "a", expires_at: bijna, checked_at: NU }, NU)).toBe(true);
    bewaarPas({ key: "PEPPOL-1Y-X", expires_at: bijna, checked_at: 0 }, opslag);
    const p = await controleerOpgeslagenPas(opslag, mockFetch(200, { status: "granted", expires_at: nieuw }), NU);
    expect(p?.expires_at).toBe(nieuw);
    expect(leesPas(opslag)?.expires_at).toBe(nieuw);
  });

  it("verlopen pas die Polar als revoked meldt wordt gewist", async () => {
    bewaarPas({ key: "PEPPOL-7D-X", expires_at: new Date(NU - DAG).toISOString(), checked_at: 0 }, opslag);
    const p = await controleerOpgeslagenPas(opslag, mockFetch(200, { status: "revoked" }), NU);
    expect(p).toBeNull();
    expect(leesPas(opslag)).toBeNull();
  });

  it("bijna verlopen pas, netwerkfout: blijft geldig tot de einddatum", async () => {
    const bijna = new Date(NU + 60 * 60 * 1000).toISOString();
    bewaarPas({ key: "PEPPOL-7D-X", expires_at: bijna, checked_at: 0 }, opslag);
    const p = await controleerOpgeslagenPas(opslag, netwerkFout, NU);
    expect(p?.expires_at).toBe(bijna);
  });

  it("verlopen pas, netwerkfout: niet meer geldig en gewist", async () => {
    bewaarPas({ key: "PEPPOL-7D-X", expires_at: new Date(NU - 1000).toISOString(), checked_at: 0 }, opslag);
    const p = await controleerOpgeslagenPas(opslag, netwerkFout, NU);
    expect(p).toBeNull();
    expect(leesPas(opslag)).toBeNull();
  });

  it("isVerlopen: null is nooit verlopen", () => {
    expect(isVerlopen(null, NU)).toBe(false);
    expect(isVerlopen(new Date(NU - 1).toISOString(), NU)).toBe(true);
  });

  it("pasLabel toont DD-MM-YYYY of alleen 'Pas actief'", () => {
    expect(pasLabel({ key: "a", expires_at: null, checked_at: NU })).toBe("Pas actief");
    const lokaal = new Date(2027, 0, 5, 12, 0, 0).toISOString();
    expect(pasLabel({ key: "a", expires_at: lokaal, checked_at: NU })).toBe("Pas actief t/m 05-01-2027");
  });
});
