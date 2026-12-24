import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import JSZip from "jszip";
import { isPdf, type Factuur } from "./parser";

const eur = (n: number, valuta: string) =>
  `${n.toLocaleString("nl-BE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${valuta}`;

/** Vervangt tekens die de standaard PDF-fonts (WinAnsi) niet kunnen tonen. */
function winAnsi(s: string): string {
  return s
    .replace(/[\u00A0\u202F]/g, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF\u20AC]/g, "?");
}

/** Genereert een leesbare A4-samenvattings-PDF voor een factuur zonder ingesloten PDF. */
export async function genereerSamenvattingPdf(f: Factuur): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${f.type} ${f.factuurnummer}`);
  doc.setProducer("UBL/Peppol Kwartaalbundelaar");
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const left = 56;
  let y = 780;
  const accent = f.type === "Creditnota" ? rgb(0.65, 0.2, 0.1) : rgb(0.1, 0.25, 0.45);

  const draw = (s: string, x: number, yy: number, size: number, fnt: PDFFont = font, color = rgb(0.1, 0.1, 0.1)) =>
    page.drawText(winAnsi(s), { x, y: yy, size, font: fnt, color });
  const right = (s: string, xr: number, yy: number, size: number, fnt: PDFFont = font) => {
    const t = winAnsi(s);
    page.drawText(t, { x: xr - fnt.widthOfTextAtSize(t, size), y: yy, size, font: fnt });
  };

  draw(f.type.toUpperCase(), left, y, 22, bold, accent);
  y -= 18;
  draw("Samenvatting gegenereerd uit UBL/Peppol-XML (geen ingesloten PDF aanwezig)", left, y, 9, font, rgb(0.4, 0.4, 0.4));
  y -= 14;
  page.drawLine({ start: { x: left, y }, end: { x: 539, y }, thickness: 1, color: accent });
  y -= 30;

  const kv: [string, string][] = [
    ["Leverancier", f.leverancier],
    ["Btw-nummer leverancier", f.btwNummer || "-"],
    ...(f.klant ? ([["Klant", f.klant]] as [string, string][]) : []),
    [f.type === "Creditnota" ? "Creditnotanummer" : "Factuurnummer", f.factuurnummer],
    ["Datum", f.datum],
    ["Valuta", f.valuta],
  ];
  for (const [k, v] of kv) {
    draw(k, left, y, 11, bold);
    draw(v, left + 170, y, 11);
    y -= 20;
  }

  y -= 16;
  draw("Btw-uitsplitsing", left, y, 12, bold);
  y -= 20;
  draw("Tarief", left, y, 10, bold);
  right("Netto", 330, y, 10, bold);
  right("Btw", 430, y, 10, bold);
  right("Totaal", 539, y, 10, bold);
  y -= 6;
  page.drawLine({ start: { x: left, y }, end: { x: 539, y }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
  y -= 16;
  for (const r of f.btwUitsplitsing) {
    draw(`${r.tarief}%`, left, y, 10);
    right(eur(r.netto, f.valuta), 330, y, 10);
    right(eur(r.btw, f.valuta), 430, y, 10);
    right(eur(Math.round((r.netto + r.btw) * 100) / 100, f.valuta), 539, y, 10);
    y -= 16;
  }

  y -= 14;
  page.drawLine({ start: { x: 330, y: y + 8 }, end: { x: 539, y: y + 8 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
  const tot: [string, number, boolean][] = [
    ["Totaal excl. btw", f.netto, false],
    ["Btw", f.btw, false],
    [f.type === "Creditnota" ? "Totaal creditnota" : "Totaal incl. btw", f.totaal, true],
  ];
  for (const [k, v, b] of tot) {
    draw(k, 330, y, 11, b ? bold : font);
    right(eur(v, f.valuta), 539, y, 11, b ? bold : font);
    y -= 18;
  }

  draw(`Bronbestand: ${f.bestandsnaam}`, left, 60, 8, font, rgb(0.45, 0.45, 0.45));
  draw("Deze samenvatting is gemaakt uit de XML-gegevens en vervangt niet het originele factuurdocument.", left, 48, 8, font, rgb(0.45, 0.45, 0.45));
  return doc.save();
}

export function schoonNaamdeel(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "Onbekend";
}

/** YYYY-MM-DD_Leverancier_Bedrag (zonder extensie). */
export function pdfBasisnaam(f: Factuur): string {
  const datum = /^\d{4}-\d{2}-\d{2}$/.test(f.datum) ? f.datum : "0000-00-00";
  return `${datum}_${schoonNaamdeel(f.leverancier)}_${f.totaal.toFixed(2)}`;
}

/** Geeft unieke bestandsnamen; dubbele krijgen _2, _3, ... */
export function uniekeNamen(basis: string[]): string[] {
  const gebruikt = new Set<string>();
  return basis.map((b) => {
    let naam = `${b}.pdf`;
    let i = 2;
    while (gebruikt.has(naam.toLowerCase())) naam = `${b}_${i++}.pdf`;
    gebruikt.add(naam.toLowerCase());
    return naam;
  });
}

export interface BundelItem {
  naam: string;
  bytes: Uint8Array;
  bron: "Ingesloten" | "Gegenereerd";
}

/** Maakt per factuur een PDF: ingesloten PDF uitpakken, anders samenvatting genereren. */
export async function maakPdfItems(facturen: Factuur[]): Promise<BundelItem[]> {
  const namen = uniekeNamen(facturen.map(pdfBasisnaam));
  const items: BundelItem[] = [];
  for (let i = 0; i < facturen.length; i++) {
    const f = facturen[i];
    if (f.pdf && isPdf(f.pdf)) items.push({ naam: namen[i], bytes: f.pdf, bron: "Ingesloten" });
    else items.push({ naam: namen[i], bytes: await genereerSamenvattingPdf(f), bron: "Gegenereerd" });
  }
  return items;
}

export function bundelZipNaam(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `PeppolBundel_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.zip`;
}

export async function maakPdfBundelZip(facturen: Factuur[]): Promise<{ bytes: Uint8Array; items: BundelItem[] }> {
  const items = await maakPdfItems(facturen);
  const zip = new JSZip();
  for (const it of items) zip.file(it.naam, it.bytes);
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { bytes, items };
}
