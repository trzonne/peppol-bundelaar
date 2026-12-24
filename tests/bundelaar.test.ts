import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { PDFDocument } from "pdf-lib";
import { parseUbl, berekenTotalen, btwSamenvatting, isPdf } from "../src/parser";
import { verwerkBestanden, type InvoerBestand } from "../src/batch";
import { maakXlsx, maakCsv } from "../src/export";
import { maakPdfItems, maakPdfBundelZip, uniekeNamen, pdfBasisnaam, bundelZipNaam, genereerSamenvattingPdf } from "../src/pdfbundle";
import { applyFileLimit, resolveFreemium, FREE_FILE_LIMIT, FREEMIUM_ENABLED } from "../src/config";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sampleDir = join(root, "samples");
const namen = readdirSync(sampleDir).filter((n) => n.endsWith(".xml")).sort();
const laad = (n: string): InvoerBestand => ({ naam: n, data: new Uint8Array(readFileSync(join(sampleDir, n))) });

let zipBytes: Uint8Array;

beforeAll(async () => {
  const zip = new JSZip();
  for (const n of namen) zip.file("kwartaal/" + n, readFileSync(join(sampleDir, n)));
  zip.file("__MACOSX/kwartaal/._01_BE_Proximus_met_pdf.xml", "mac metadata");
  zip.file("kwartaal/.verborgen.xml", "<Invoice/>");
  zip.file("kwartaal/leesmij.txt", "geen xml");
  zipBytes = await zip.generateAsync({ type: "uint8array" });
});

describe("voorbeeldbestanden", () => {
  it("er zijn 5 voorbeelden in samples/ en public/samples/", () => {
    expect(namen).toHaveLength(5);
    expect(readdirSync(join(root, "public", "samples")).filter((n) => n.endsWith(".xml")).sort()).toEqual(namen);
  });
});

describe("parser", () => {
  it("01 BE Proximus: factuur 21% met ingesloten PDF", () => {
    const r = parseUbl(readFileSync(join(sampleDir, namen[0]), "utf8"), namen[0]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const f = r.factuur;
    expect(f.type).toBe("Factuur");
    expect(f.datum).toBe("2026-10-05");
    expect(f.factuurnummer).toBe("2026-BE-100234");
    expect(f.leverancier).toBe("Proximus NV");
    expect(f.btwNummer).toBe("BE0202239951");
    expect(f.netto).toBe(100);
    expect(f.btw).toBe(21);
    expect(f.totaal).toBe(121);
    expect(f.valuta).toBe("EUR");
    expect(f.btwUitsplitsing).toEqual([{ tarief: 21, netto: 100, btw: 21 }]);
    expect(f.pdfBron).toBe("Ingesloten");
    expect(isPdf(f.pdf)).toBe(true);
  });

  it("02 NL KPN: factuur 21% zonder PDF", () => {
    const r = parseUbl(readFileSync(join(sampleDir, namen[1]), "utf8"), namen[1]);
    if (!r.ok) throw new Error(r.fout.reden);
    expect(r.factuur.leverancier).toBe("KPN B.V.");
    expect(r.factuur.btwNummer).toBe("NL009292056B01");
    expect(r.factuur.netto).toBe(49.95);
    expect(r.factuur.btw).toBe(10.49);
    expect(r.factuur.totaal).toBe(60.44);
    expect(r.factuur.pdfBron).toBe("Gegenereerd");
    expect(r.factuur.pdf).toBeUndefined();
  });

  it("03 BE Bakkerij: 6% btw", () => {
    const r = parseUbl(readFileSync(join(sampleDir, namen[2]), "utf8"), namen[2]);
    if (!r.ok) throw new Error(r.fout.reden);
    expect(r.factuur.btwUitsplitsing).toEqual([{ tarief: 6, netto: 80, btw: 4.8 }]);
    expect(r.factuur.totaal).toBe(84.8);
  });

  it("04 NL Coolblue: creditnota met negatieve bedragen", () => {
    const r = parseUbl(readFileSync(join(sampleDir, namen[3]), "utf8"), namen[3]);
    if (!r.ok) throw new Error(r.fout.reden);
    expect(r.factuur.type).toBe("Creditnota");
    expect(r.factuur.netto).toBe(-30);
    expect(r.factuur.btw).toBe(-6.3);
    expect(r.factuur.totaal).toBe(-36.3);
    expect(r.factuur.btwUitsplitsing).toEqual([{ tarief: 21, netto: -30, btw: -6.3 }]);
  });

  it("05 corrupte XML geeft een duidelijke fout en gooit niet", () => {
    const r = parseUbl(readFileSync(join(sampleDir, namen[4]), "utf8"), namen[4]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.fout.bestandsnaam).toBe(namen[4]);
    expect(r.fout.reden).toMatch(/niet geldig/i);
  });

  it("niet-UBL XML (bv. <Order>) wordt als fout gemeld", () => {
    const r = parseUbl('<?xml version="1.0"?><Order><ID>1</ID></Order>', "order.xml");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fout.reden).toMatch(/Geen UBL-factuur/);
  });
});

describe("batch", () => {
  it("losse XML's: 4 geldig + 1 fout apart, rest van batch blijft werken", async () => {
    const r = await verwerkBestanden(namen.map(laad));
    expect(r.facturen).toHaveLength(4);
    expect(r.fouten).toHaveLength(1);
    expect(r.fouten[0].bestandsnaam).toBe("05_ongeldig_corrupt.xml");
    expect(r.facturen.filter((f) => f.type === "Creditnota")).toHaveLength(1);
  });

  it("totalen en BTW-samenvatting nemen creditnota negatief mee", async () => {
    const { facturen } = await verwerkBestanden(namen.map(laad));
    const t = berekenTotalen(facturen);
    expect(t).toHaveLength(1);
    // 100+49.95+80-30 = 199.95 ; btw 21+10.49+4.80-6.30 = 29.99 ; totaal 121+60.44+84.80-36.30 = 229.94
    expect(t[0]).toEqual({ valuta: "EUR", aantal: 4, netto: 199.95, btw: 29.99, totaal: 229.94 });
    const s = btwSamenvatting(facturen);
    expect(s).toEqual([
      { valuta: "EUR", tarief: 6, netto: 80, btw: 4.8 },
      { valuta: "EUR", tarief: 21, netto: 119.95, btw: 25.19 },
    ]);
  });

  it("ZIP-batch: XML's uit ZIP, __MACOSX/verborgen genegeerd", async () => {
    const r = await verwerkBestanden([{ naam: "kwartaal.zip", data: zipBytes }]);
    expect(r.facturen).toHaveLength(4);
    expect(r.fouten).toHaveLength(1);
    expect(r.fouten[0].bestandsnaam).toBe("kwartaal.zip/kwartaal/05_ongeldig_corrupt.xml");
    expect(r.facturen[0].pdfBron).toBe("Ingesloten");
  });

  it("beschadigde ZIP breekt de batch niet", async () => {
    const kapot = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    const r = await verwerkBestanden([{ naam: "kapot.zip", data: kapot }, laad(namen[1])]);
    expect(r.facturen).toHaveLength(1);
    expect(r.fouten[0].bestandsnaam).toBe("kapot.zip");
  });
});

describe("Excel en CSV", () => {
  it("xlsx: tabbladen Overzicht, BTW-samenvatting, Fouten met juiste rijen en totalen", async () => {
    const { facturen, fouten } = await verwerkBestanden(namen.map(laad));
    const bytes = maakXlsx(facturen, fouten);
    expect(bytes[0]).toBe(0x50); // PK zip
    const wb = XLSX.read(bytes, { type: "array" });
    expect(wb.SheetNames).toEqual(["Overzicht", "BTW-samenvatting", "Fouten"]);
    const ov = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["Overzicht"], { header: 1 });
    expect(ov[0]).toEqual(["Datum", "Type", "Factuurnummer", "Leverancier", "Btw-nummer", "Netto", "Btw", "Totaal", "Valuta", "PDF-bron", "Bestandsnaam"]);
    expect(ov).toHaveLength(1 + 4 + 1);
    expect(ov[4][1]).toBe("Creditnota");
    expect(ov[4][7]).toBe(-36.3);
    expect(ov[1][9]).toBe("Ingesloten");
    const tot = ov[5];
    expect(String(tot[3])).toMatch(/^TOTAAL/);
    expect(tot[5]).toBe(199.95);
    expect(tot[6]).toBe(29.99);
    expect(tot[7]).toBe(229.94);
    const btw = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["BTW-samenvatting"], { header: 1 });
    expect(btw[0]).toEqual(["Valuta", "Btw-tarief (%)", "Netto", "Btw", "Totaal incl. btw"]);
    expect(btw).toContainEqual(["EUR", 6, 80, 4.8, 84.8]);
    expect(btw).toContainEqual(["EUR", 21, 119.95, 25.19, 145.14]);
    expect(btw).toContainEqual(["EUR", "TOTAAL", 199.95, 29.99, 229.94]);
    const fo = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["Fouten"], { header: 1 });
    expect(fo).toHaveLength(2);
    expect(fo[1][0]).toBe("05_ongeldig_corrupt.xml");
  });

  it("xlsx zonder fouten heeft geen tabblad Fouten", async () => {
    const { facturen } = await verwerkBestanden([laad(namen[1])]);
    const wb = XLSX.read(maakXlsx(facturen, []), { type: "array" });
    expect(wb.SheetNames).toEqual(["Overzicht", "BTW-samenvatting"]);
  });

  it("csv: UTF-8 BOM, puntkomma, decimale komma, totalen", async () => {
    const { facturen, fouten } = await verwerkBestanden(namen.map(laad));
    const csv = maakCsv(facturen, fouten);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe("Datum;Type;Factuurnummer;Leverancier;Btw-nummer;Netto;Btw;Totaal;Valuta;PDF-bron;Bestandsnaam");
    expect(lines[1].split(";")[5]).toBe("100,00");
    const tot = lines.find((l) => l.includes("TOTAAL (4"));
    expect(tot).toBeDefined();
    expect(tot!.split(";")[7]).toBe("229,94");
    expect(csv).toContain("BTW-samenvatting");
    expect(csv).toContain("05_ongeldig_corrupt.xml");
  });
});

describe("PDF-bundel", () => {
  it("ingesloten PDF uitgepakt, anders gegenereerd; uniforme namen", async () => {
    const { facturen } = await verwerkBestanden(namen.map(laad));
    const items = await maakPdfItems(facturen);
    expect(items.map((i) => i.naam)).toEqual([
      "2026-10-05_Proximus-NV_121.00.pdf",
      "2026-10-18_KPN-B-V_60.44.pdf",
      "2026-11-02_Bakkerij-Peeters-BV_84.80.pdf",
      "2026-11-20_Coolblue-B-V_-36.30.pdf",
    ]);
    expect(items.map((i) => i.bron)).toEqual(["Ingesloten", "Gegenereerd", "Gegenereerd", "Gegenereerd"]);
    for (const it of items) {
      expect(isPdf(it.bytes)).toBe(true);
      const doc = await PDFDocument.load(it.bytes);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    }
  });

  it("fallback-PDF is een geldige A4-PDF", async () => {
    const r = parseUbl(readFileSync(join(sampleDir, namen[3]), "utf8"), namen[3]);
    if (!r.ok) throw new Error("parse");
    const bytes = await genereerSamenvattingPdf(r.factuur);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    const { width, height } = doc.getPage(0).getSize();
    expect(Math.round(width)).toBe(595);
    expect(Math.round(height)).toBe(842);
  });

  it("deduplicatie van dubbele namen met _2, _3", () => {
    expect(uniekeNamen(["a", "a", "b", "a"])).toEqual(["a.pdf", "a_2.pdf", "b.pdf", "a_3.pdf"]);
  });

  it("dubbele facturen krijgen _2 in de bundel", async () => {
    const { facturen } = await verwerkBestanden([laad(namen[1]), laad(namen[1])]);
    const items = await maakPdfItems(facturen);
    expect(items.map((i) => i.naam)).toEqual(["2026-10-18_KPN-B-V_60.44.pdf", "2026-10-18_KPN-B-V_60.44_2.pdf"]);
    expect(pdfBasisnaam(facturen[0])).toBe("2026-10-18_KPN-B-V_60.44");
  });

  it("ZIP-bundel bevat alle PDF's en heeft de juiste naam", async () => {
    const { facturen } = await verwerkBestanden([{ naam: "kwartaal.zip", data: zipBytes }]);
    const { bytes } = await maakPdfBundelZip(facturen);
    const zip = await JSZip.loadAsync(bytes);
    const inhoud = Object.keys(zip.files).sort();
    expect(inhoud).toHaveLength(4);
    for (const n of inhoud) {
      expect(n).toMatch(/^\d{4}-\d{2}-\d{2}_.+_-?\d+\.\d{2}\.pdf$/);
      expect(isPdf(await zip.files[n].async("uint8array"))).toBe(true);
    }
    expect(bundelZipNaam(new Date(2026, 11, 24))).toBe("PeppolBundel_2026-12-24.zip");
  });
});

describe("freemium", () => {
  it("MVP: FREEMIUM_ENABLED=false, FREE_FILE_LIMIT=3", () => {
    expect(FREEMIUM_ENABLED).toBe(false);
    expect(FREE_FILE_LIMIT).toBe(3);
    const s = resolveFreemium("");
    expect(s.enabled).toBe(false);
    expect(applyFileLimit([1, 2, 3, 4, 5], s).accepted).toHaveLength(5);
  });

  it("?demoLimit=1 activeert limiet van 3", () => {
    const s = resolveFreemium("?demoLimit=1");
    expect(s).toEqual({ enabled: true, limit: 3 });
    const r = applyFileLimit(["a", "b", "c", "d", "e"], s);
    expect(r.accepted).toEqual(["a", "b", "c"]);
    expect(r.skipped).toEqual(["d", "e"]);
    expect(resolveFreemium("?demoLimit=0").enabled).toBe(false);
  });
});
