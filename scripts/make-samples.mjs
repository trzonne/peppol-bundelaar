// Genereert de 5 synthetische BE/NL UBL 2.1 voorbeeldfacturen in samples/ en public/samples/.
import { PDFDocument, StandardFonts } from "pdf-lib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function voorbeeldPdf(titel, regels) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(titel, { x: 56, y: 770, size: 20, font: bold });
  regels.forEach((r, i) => page.drawText(r, { x: 56, y: 730 - i * 20, size: 12, font }));
  page.drawText("SYNTHETISCH VOORBEELD - geen echte factuur", { x: 56, y: 60, size: 9, font });
  return Buffer.from(await doc.save()).toString("base64");
}

const NS_INV = 'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"';
const NS_CN = 'xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"';
const BIS = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";

function partij(tag, naam, vat, land, scheme) {
  return `  <cac:${tag}>
    <cac:Party>
      <cbc:EndpointID schemeID="${scheme}">${vat.replace(/^BE/, "")}</cbc:EndpointID>
      <cac:PartyName><cbc:Name>${naam}</cbc:Name></cac:PartyName>
      <cac:PostalAddress><cac:Country><cbc:IdentificationCode>${land}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${vat}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${naam}</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:${tag}>
`;
}

function factuur(o) {
  const btw = (o.netto * o.tarief) / 100;
  const totaal = o.netto + btw;
  const f = (n) => n.toFixed(2);
  const pdf = o.pdf
    ? `  <cac:AdditionalDocumentReference>
    <cbc:ID>factuur.pdf</cbc:ID>
    <cbc:DocumentDescription>Factuur PDF</cbc:DocumentDescription>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="factuur.pdf">${o.pdf}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice ${NS_INV}>
  <cbc:CustomizationID>${BIS}</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>${o.nummer}</cbc:ID>
  <cbc:IssueDate>${o.datum}</cbc:IssueDate>
  <cbc:DueDate>${o.datum}</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
${pdf}${partij("AccountingSupplierParty", o.leverancier, o.btw, o.land, o.scheme)}${partij("AccountingCustomerParty", o.klant, o.klantBtw, o.land, o.scheme)}  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">${f(btw)}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">${f(o.netto)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">${f(btw)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${o.tarief}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">${f(o.netto)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">${f(o.netto)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">${f(totaal)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">${f(totaal)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">${f(o.netto)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${o.omschrijving}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${o.tarief}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">${f(o.netto)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>
`;
}

function creditnota(o) {
  const btw = (o.netto * o.tarief) / 100;
  const totaal = o.netto + btw;
  const f = (n) => n.toFixed(2);
  return `<?xml version="1.0" encoding="UTF-8"?>
<CreditNote ${NS_CN}>
  <cbc:CustomizationID>${BIS}</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>${o.nummer}</cbc:ID>
  <cbc:IssueDate>${o.datum}</cbc:IssueDate>
  <cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
${partij("AccountingSupplierParty", o.leverancier, o.btw, o.land, o.scheme)}${partij("AccountingCustomerParty", o.klant, o.klantBtw, o.land, o.scheme)}  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">${f(btw)}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">${f(o.netto)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">${f(btw)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${o.tarief}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">${f(o.netto)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">${f(o.netto)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">${f(totaal)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">${f(totaal)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:CreditNoteLine>
    <cbc:ID>1</cbc:ID>
    <cbc:CreditedQuantity unitCode="C62">1</cbc:CreditedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">${f(o.netto)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${o.omschrijving}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${o.tarief}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">${f(o.netto)}</cbc:PriceAmount></cac:Price>
  </cac:CreditNoteLine>
</CreditNote>
`;
}

const proximusPdf = await voorbeeldPdf("Proximus NV - Factuur 2026-BE-100234", [
  "Factuurdatum: 2026-10-05",
  "Klant: Voorbeeld BV (BE0123456749)",
  "Telecom abonnement oktober 2026",
  "Netto: 100,00 EUR   Btw 21%: 21,00 EUR   Totaal: 121,00 EUR",
]);

const bestanden = {
  "01_BE_Proximus_met_pdf.xml": factuur({
    nummer: "2026-BE-100234", datum: "2026-10-05", leverancier: "Proximus NV", btw: "BE0202239951", land: "BE", scheme: "0208",
    klant: "Voorbeeld BV", klantBtw: "BE0123456749", netto: 100, tarief: 21, omschrijving: "Telecom abonnement oktober 2026", pdf: proximusPdf,
  }),
  "02_NL_KPN_zonder_pdf.xml": factuur({
    nummer: "NL-KPN-778812", datum: "2026-10-18", leverancier: "KPN B.V.", btw: "NL009292056B01", land: "NL", scheme: "0106",
    klant: "Voorbeeld Handelsonderneming", klantBtw: "NL123456789B01", netto: 49.95, tarief: 21, omschrijving: "Zakelijk internet oktober 2026",
  }),
  "03_BE_Bakkerij_6pct_zonder_pdf.xml": factuur({
    nummer: "BK-2026-0412", datum: "2026-11-02", leverancier: "Bakkerij Peeters BV", btw: "BE0456789123", land: "BE", scheme: "0208",
    klant: "Voorbeeld BV", klantBtw: "BE0123456749", netto: 80, tarief: 6, omschrijving: "Brood en gebak voor bedrijfsreceptie",
  }),
  "04_NL_Creditnota_Coolblue.xml": creditnota({
    nummer: "CN-2026-5521", datum: "2026-11-20", leverancier: "Coolblue B.V.", btw: "NL820471616B01", land: "NL", scheme: "0106",
    klant: "Voorbeeld Handelsonderneming", klantBtw: "NL123456789B01", netto: 30, tarief: 21, omschrijving: "Retour artikel (creditnota)",
  }),
  "05_ongeldig_corrupt.xml": `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>KAPOT-001</cbc:ID>
  <cbc:IssueDate>2026-12-01</cbc:IssueDate>
  <cac:AccountingSupplierParty>
    <cac:Party><cac:PartyName><cbc:Name>Onbekend</cbc:Name>
</Invoice
`,
};

for (const dir of ["samples", join("public", "samples")]) {
  mkdirSync(join(root, dir), { recursive: true });
  for (const [naam, inhoud] of Object.entries(bestanden)) writeFileSync(join(root, dir, naam), inhoud, "utf8");
}
console.log("Voorbeelden geschreven:", Object.keys(bestanden).join(", "));
