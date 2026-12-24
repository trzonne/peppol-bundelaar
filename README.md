# UBL/Peppol Kwartaalbundelaar (MVP)

100% statische, client-side web-app (Vite + TypeScript, `base: "./"`) die een kwartaal aan UBL 2.1 / Peppol BIS 3.0-facturen lokaal in de browser bundelt.
Nul uploads, nul server, nul accounts, cookies of tracking. Geschikt voor €0 statische hosting (Cloudflare Pages / GitHub Pages): upload de inhoud van `dist/`.

## Functies
- Batch-invoer: drag-and-drop en bestandsselectie voor meerdere `.xml` en `.zip` (met XML's erin; `__MACOSX` en verborgen bestanden worden genegeerd).
- Knop **Laad 5 voorbeeldfacturen** (synthetische BE/NL-set uit `public/samples/`).
- Parser (`fast-xml-parser`, browser en Node): `<Invoice>` en `<CreditNote>`; creditnota's tellen negatief mee en krijgen het label *Creditnota*.
  Velden: datum, factuurnummer, leverancier, btw-nummer, netto, btw, totaal, valuta, btw-uitsplitsing per tarief, bestandsnaam, ingesloten PDF (base64).
  Ongeldige XML's komen in een foutenoverzicht (bestandsnaam + NL-reden); de rest van de batch gaat gewoon door.
- Export Excel (`.xlsx`, SheetJS): tabbladen `Overzicht` (+ totalenregel per valuta), `BTW-samenvatting` (per valuta + tarief + totaal), `Fouten` (alleen als er fouten zijn).
- Export CSV: UTF-8 met BOM, scheidingsteken `;`, decimale komma, inclusief totalen, btw-samenvatting en fouten.
- PDF-bundel (`.zip`): ingesloten PDF uitpakken (controle op `%PDF-`-header), anders een A4-samenvattings-PDF genereren (`pdf-lib`).
  Naamgeving `YYYY-MM-DD_Leverancier_Bedrag.pdf`, deduplicatie `_2`, `_3`; ZIP heet `PeppolBundel_YYYY-MM-DD.zip`.
- Freemium-vlag in `src/config.ts`: `FREEMIUM_ENABLED = false`, `FREE_FILE_LIMIT = 3`. Met `?demoLimit=1` in de URL is de limiet zonder rebuild te testen.

## Commando's
```
npm ci            # dependencies installeren
npm test          # Vitest
npm run build     # tsc --noEmit + vite build -> dist/
npm run samples   # voorbeeld-XML's opnieuw genereren (samples/ en public/samples/)
npm run preview   # lokale preview van dist/
```

## Structuur
- `src/parser.ts` UBL-parser, totalen, btw-samenvatting
- `src/batch.ts` XML/ZIP-invoer
- `src/export.ts` xlsx + csv
- `src/pdfbundle.ts` PDF-extractie, fallback-PDF, naamgeving, ZIP
- `src/config.ts` freemium-vlag
- `src/main.ts`, `src/style.css`, `index.html` UI
- `samples/` en `public/samples/` 5 synthetische voorbeelden
- `tests/bundelaar.test.ts` geautomatiseerde tests
- `scripts/make-samples.mjs` generator voorbeelden

## Voorbeelden
1. `01_BE_Proximus_met_pdf.xml` – BE, 21% btw, met ingesloten PDF
2. `02_NL_KPN_zonder_pdf.xml` – NL, 21% btw, zonder PDF
3. `03_BE_Bakkerij_6pct_zonder_pdf.xml` – BE, 6% btw, zonder PDF
4. `04_NL_Creditnota_Coolblue.xml` – NL creditnota, 21% btw
5. `05_ongeldig_corrupt.xml` – corrupte XML

## Disclaimer
Hulpmiddel, geen boekhoud- of fiscaal advies. Geen betaalprovider aangesloten.
