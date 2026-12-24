import { XMLParser, XMLValidator } from "fast-xml-parser";

export interface BtwRegel {
  tarief: number;
  netto: number;
  btw: number;
}

export interface Factuur {
  type: "Factuur" | "Creditnota";
  datum: string;
  factuurnummer: string;
  leverancier: string;
  btwNummer: string;
  netto: number;
  btw: number;
  totaal: number;
  valuta: string;
  btwUitsplitsing: BtwRegel[];
  bestandsnaam: string;
  /** Uitgepakte ingesloten PDF (alleen als geldig, begint met %PDF-). */
  pdf?: Uint8Array;
  pdfBron: "Ingesloten" | "Gegenereerd";
  klant?: string;
}

export interface ParseFout {
  bestandsnaam: string;
  reden: string;
}

export type ParseResultaat = { ok: true; factuur: Factuur } | { ok: false; fout: ParseFout };

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) =>
    ["TaxTotal", "TaxSubtotal", "AdditionalDocumentReference", "InvoiceLine", "CreditNoteLine", "PartyTaxScheme", "PartyIdentification"].includes(name),
});

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function arr(v: unknown): unknown[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

/** Tekstwaarde van een node (node kan string, getal of object met #text zijn). */
function text(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return text(v[0]);
  if (isObj(v)) return text(v["#text"]);
  return String(v).trim();
}

function num(v: unknown): number | undefined {
  const s = text(v).replace(/\s/g, "").replace(",", ".");
  if (s === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function get(o: unknown, ...path: string[]): unknown {
  let cur: unknown = o;
  for (const p of path) {
    if (Array.isArray(cur)) cur = cur[0];
    if (!isObj(cur)) return undefined;
    cur = cur[p];
  }
  return cur;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  if (typeof atob === "function") {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // Node zonder atob
  const B = (globalThis as unknown as { Buffer?: { from(s: string, e: string): Uint8Array } }).Buffer;
  if (B) return new Uint8Array(B.from(clean, "base64"));
  throw new Error("Geen base64-decoder beschikbaar");
}

export function isPdf(bytes: Uint8Array | undefined): boolean {
  if (!bytes || bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

function findEmbeddedPdf(root: Obj): Uint8Array | undefined {
  const refs = arr(root["AdditionalDocumentReference"]);
  let fallback: Uint8Array | undefined;
  for (const ref of refs) {
    const emb = get(ref, "Attachment", "EmbeddedDocumentBinaryObject");
    if (emb === undefined) continue;
    const mime = isObj(emb) ? String(emb["@_mimeCode"] ?? "").toLowerCase() : "";
    const b64 = text(emb);
    if (!b64) continue;
    try {
      const bytes = base64ToBytes(b64);
      if (isPdf(bytes)) {
        if (mime.includes("pdf") || mime === "") return bytes;
        fallback = fallback ?? bytes;
      }
    } catch {
      /* ongeldige base64: negeren, valt terug op gegenereerde PDF */
    }
  }
  return fallback;
}

function supplierVat(party: unknown): string {
  const schemes = arr(get(party, "PartyTaxScheme"));
  for (const s of schemes) {
    const id = text(get(s, "CompanyID"));
    if (id) return id;
  }
  const legal = text(get(party, "PartyLegalEntity", "CompanyID"));
  if (legal) return legal;
  for (const p of arr(get(party, "PartyIdentification"))) {
    const id = text(get(p, "ID"));
    if (/^(BE|NL)/i.test(id)) return id;
  }
  return "";
}

function supplierName(party: unknown): string {
  return (
    text(get(party, "PartyLegalEntity", "RegistrationName")) ||
    text(get(party, "PartyName", "Name")) ||
    ""
  );
}

/** Parseert één UBL 2.1 / Peppol BIS 3.0 XML (Invoice of CreditNote). Gooit nooit. */
export function parseUbl(xml: string, bestandsnaam: string): ParseResultaat {
  const fout = (reden: string): ParseResultaat => ({ ok: false, fout: { bestandsnaam, reden } });
  if (!xml || !xml.trim()) return fout("Bestand is leeg.");
  const content = xml.replace(/^\uFEFF/, "");
  const valid = XMLValidator.validate(content);
  if (valid !== true) {
    const msg = valid.err?.msg ?? "onbekende fout";
    const line = valid.err?.line;
    return fout(`XML is niet geldig (niet goed gevormd): ${msg}${line ? ` (regel ${line})` : ""}.`);
  }
  let doc: unknown;
  try {
    doc = xmlParser.parse(content);
  } catch (e) {
    return fout(`XML kon niet worden gelezen: ${(e as Error).message}`);
  }
  if (!isObj(doc)) return fout("XML bevat geen leesbare inhoud.");

  const rootKey = Object.keys(doc).find((k) => k === "Invoice" || k === "CreditNote");
  if (!rootKey) {
    const other = Object.keys(doc).filter((k) => !k.startsWith("?"));
    return fout(`Geen UBL-factuur of creditnota: hoofdelement is <${other[0] ?? "onbekend"}>, verwacht <Invoice> of <CreditNote>.`);
  }
  const root = doc[rootKey];
  if (!isObj(root)) return fout("Hoofdelement is leeg.");
  const isCredit = rootKey === "CreditNote";
  const sign = isCredit ? -1 : 1;

  const factuurnummer = text(root["ID"]);
  const datum = text(root["IssueDate"]);
  if (!factuurnummer) return fout("Verplicht veld ontbreekt: factuurnummer (cbc:ID).");
  if (!datum) return fout("Verplicht veld ontbreekt: factuurdatum (cbc:IssueDate).");
  if (!/^\d{4}-\d{2}-\d{2}/.test(datum)) return fout(`Factuurdatum heeft een ongeldig formaat: "${datum}" (verwacht JJJJ-MM-DD).`);

  const supplierParty = get(root, "AccountingSupplierParty", "Party");
  const leverancier = supplierName(supplierParty);
  if (!leverancier) return fout("Verplicht veld ontbreekt: naam leverancier (AccountingSupplierParty).");
  const btwNummer = supplierVat(supplierParty);
  const klant = supplierName(get(root, "AccountingCustomerParty", "Party"));

  const lmt = root["LegalMonetaryTotal"];
  let netto = num(get(lmt, "TaxExclusiveAmount"));
  if (netto === undefined) netto = num(get(lmt, "LineExtensionAmount"));
  let totaal = num(get(lmt, "TaxInclusiveAmount"));
  const payable = num(get(lmt, "PayableAmount"));
  if (totaal === undefined) totaal = payable;

  const taxTotals = arr(root["TaxTotal"]);
  // Kies de TaxTotal in documentvaluta (eerste zonder afwijkende valuta, anders eerste)
  const valuta = text(root["DocumentCurrencyCode"]) || "EUR";
  let btw: number | undefined;
  let taxTotalForSub: unknown = taxTotals[0];
  for (const tt of taxTotals) {
    const cur = isObj(get(tt, "TaxAmount")) ? String((get(tt, "TaxAmount") as Obj)["@_currencyID"] ?? "") : "";
    if (!cur || cur === valuta) {
      btw = num(get(tt, "TaxAmount"));
      taxTotalForSub = tt;
      break;
    }
  }
  if (btw === undefined && taxTotals.length) btw = num(get(taxTotals[0], "TaxAmount"));

  if (netto === undefined && totaal !== undefined && btw !== undefined) netto = totaal - btw;
  if (btw === undefined && netto !== undefined && totaal !== undefined) btw = totaal - netto;
  if (totaal === undefined && netto !== undefined && btw !== undefined) totaal = netto + btw;
  if (netto === undefined || btw === undefined || totaal === undefined) {
    return fout("Bedragen ontbreken: netto, btw of totaal kon niet worden gelezen (LegalMonetaryTotal/TaxTotal).");
  }

  const uitsplitsing: BtwRegel[] = [];
  for (const st of arr(get(taxTotalForSub, "TaxSubtotal"))) {
    const tarief = num(get(st, "TaxCategory", "Percent")) ?? num(get(st, "TaxCategory", "TaxScheme")) ?? 0;
    uitsplitsing.push({
      tarief,
      netto: round2(sign * (num(get(st, "TaxableAmount")) ?? 0)),
      btw: round2(sign * (num(get(st, "TaxAmount")) ?? 0)),
    });
  }
  if (!uitsplitsing.length) {
    const tarief = netto !== 0 ? round2((btw / netto) * 100) : 0;
    uitsplitsing.push({ tarief, netto: round2(sign * netto), btw: round2(sign * btw) });
  }

  const pdf = findEmbeddedPdf(root);

  const factuur: Factuur = {
    type: isCredit ? "Creditnota" : "Factuur",
    datum: datum.slice(0, 10),
    factuurnummer,
    leverancier,
    btwNummer,
    netto: round2(sign * netto),
    btw: round2(sign * btw),
    totaal: round2(sign * totaal),
    valuta,
    btwUitsplitsing: uitsplitsing,
    bestandsnaam,
    pdfBron: pdf ? "Ingesloten" : "Gegenereerd",
  };
  if (pdf) factuur.pdf = pdf;
  if (klant) factuur.klant = klant;
  return { ok: true, factuur };
}

export interface Totalen {
  valuta: string;
  aantal: number;
  netto: number;
  btw: number;
  totaal: number;
}

/** Totalen per valuta (creditnota's zijn al negatief). */
export function berekenTotalen(facturen: Factuur[]): Totalen[] {
  const map = new Map<string, Totalen>();
  for (const f of facturen) {
    const t = map.get(f.valuta) ?? { valuta: f.valuta, aantal: 0, netto: 0, btw: 0, totaal: 0 };
    t.aantal++;
    t.netto = round2(t.netto + f.netto);
    t.btw = round2(t.btw + f.btw);
    t.totaal = round2(t.totaal + f.totaal);
    map.set(f.valuta, t);
  }
  return [...map.values()].sort((a, b) => a.valuta.localeCompare(b.valuta));
}

export interface BtwSamenvattingRegel extends BtwRegel {
  valuta: string;
}

/** BTW-samenvatting gegroepeerd per valuta + tarief. */
export function btwSamenvatting(facturen: Factuur[]): BtwSamenvattingRegel[] {
  const map = new Map<string, BtwSamenvattingRegel>();
  for (const f of facturen) {
    for (const r of f.btwUitsplitsing) {
      const key = `${f.valuta}|${r.tarief}`;
      const e = map.get(key) ?? { valuta: f.valuta, tarief: r.tarief, netto: 0, btw: 0 };
      e.netto = round2(e.netto + r.netto);
      e.btw = round2(e.btw + r.btw);
      map.set(key, e);
    }
  }
  return [...map.values()].sort((a, b) => a.valuta.localeCompare(b.valuta) || a.tarief - b.tarief);
}
