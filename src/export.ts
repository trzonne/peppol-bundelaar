import * as XLSX from "xlsx";
import { berekenTotalen, btwSamenvatting, type Factuur, type ParseFout } from "./parser";

export const OVERZICHT_KOLOMMEN = [
  "Datum",
  "Type",
  "Factuurnummer",
  "Leverancier",
  "Btw-nummer",
  "Netto",
  "Btw",
  "Totaal",
  "Valuta",
  "PDF-bron",
  "Bestandsnaam",
] as const;

export type Cel = string | number;

export function overzichtRijen(facturen: Factuur[]): Cel[][] {
  const rows: Cel[][] = [[...OVERZICHT_KOLOMMEN]];
  for (const f of facturen) {
    rows.push([f.datum, f.type, f.factuurnummer, f.leverancier, f.btwNummer, f.netto, f.btw, f.totaal, f.valuta, f.pdfBron, f.bestandsnaam]);
  }
  for (const t of berekenTotalen(facturen)) {
    rows.push(["", "", "", `TOTAAL (${t.aantal} documenten)`, "", t.netto, t.btw, t.totaal, t.valuta, "", ""]);
  }
  return rows;
}

export function btwRijen(facturen: Factuur[]): Cel[][] {
  const rows: Cel[][] = [["Valuta", "Btw-tarief (%)", "Netto", "Btw", "Totaal incl. btw"]];
  const sam = btwSamenvatting(facturen);
  for (const r of sam) rows.push([r.valuta, r.tarief, r.netto, r.btw, Math.round((r.netto + r.btw) * 100) / 100]);
  for (const t of berekenTotalen(facturen)) rows.push([t.valuta, "TOTAAL", t.netto, t.btw, t.totaal]);
  return rows;
}

export function foutRijen(fouten: ParseFout[]): Cel[][] {
  return [["Bestandsnaam", "Reden"], ...fouten.map((f) => [f.bestandsnaam, f.reden])];
}

/** Bouwt het Excel-bestand en geeft de bytes terug. */
export function maakXlsx(facturen: Factuur[], fouten: ParseFout[]): Uint8Array {
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(overzichtRijen(facturen));
  ws1["!cols"] = [{ wch: 11 }, { wch: 10 }, { wch: 18 }, { wch: 30 }, { wch: 16 }, { wch: 11 }, { wch: 10 }, { wch: 11 }, { wch: 7 }, { wch: 12 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, ws1, "Overzicht");
  const ws2 = XLSX.utils.aoa_to_sheet(btwRijen(facturen));
  ws2["!cols"] = [{ wch: 8 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws2, "BTW-samenvatting");
  if (fouten.length) {
    const ws3 = XLSX.utils.aoa_to_sheet(foutRijen(fouten));
    ws3["!cols"] = [{ wch: 36 }, { wch: 80 }];
    XLSX.utils.book_append_sheet(wb, ws3, "Fouten");
  }
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  return new Uint8Array(out);
}

function csvVeld(v: Cel): string {
  let s = typeof v === "number" ? v.toFixed(2).replace(".", ",") : String(v);
  if (/[;"\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** CSV: UTF-8 met BOM, puntkomma als scheidingsteken, komma als decimaalteken (NL/BE Excel). */
export function maakCsv(facturen: Factuur[], fouten: ParseFout[] = []): string {
  const lines = overzichtRijen(facturen).map((r) => r.map(csvVeld).join(";"));
  lines.push("");
  lines.push("BTW-samenvatting");
  for (const r of btwRijen(facturen)) lines.push(r.map(csvVeld).join(";"));
  if (fouten.length) {
    lines.push("");
    lines.push("Fouten");
    for (const r of foutRijen(fouten)) lines.push(r.map(csvVeld).join(";"));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export function csvBytes(facturen: Factuur[], fouten: ParseFout[] = []): Uint8Array {
  return new TextEncoder().encode(maakCsv(facturen, fouten));
}
