import JSZip from "jszip";
import { parseUbl, type Factuur, type ParseFout } from "./parser";

export interface InvoerBestand {
  naam: string;
  data: Uint8Array;
}

export interface BatchResultaat {
  facturen: Factuur[];
  fouten: ParseFout[];
  /** Aantal verwerkte XML-documenten (geldig + fout). */
  aantalXml: number;
}

const decoder = new TextDecoder("utf-8");

export function decodeXml(data: Uint8Array): string {
  // UTF-16 BOM?
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
  return decoder.decode(data);
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Verborgen bestanden, __MACOSX-mappen en metadata overslaan. */
export function isGenegeerd(path: string): boolean {
  const parts = path.split(/[\\/]/);
  if (parts.some((p) => p === "__MACOSX")) return true;
  const b = parts[parts.length - 1];
  return b.startsWith(".") || b.startsWith("._");
}

export function isZip(naam: string, data: Uint8Array): boolean {
  if (/\.zip$/i.test(naam)) return true;
  return data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && (data[2] === 0x03 || data[2] === 0x05);
}

function sortFacturen(f: Factuur[]): Factuur[] {
  return f.sort((a, b) => a.datum.localeCompare(b.datum) || a.factuurnummer.localeCompare(b.factuurnummer));
}

/** Verwerkt XML- en ZIP-bestanden volledig lokaal. Eén fout bestand breekt de batch nooit. */
export async function verwerkBestanden(bestanden: InvoerBestand[]): Promise<BatchResultaat> {
  const facturen: Factuur[] = [];
  const fouten: ParseFout[] = [];

  const verwerkXml = (naam: string, data: Uint8Array) => {
    const r = parseUbl(decodeXml(data), naam);
    if (r.ok) facturen.push(r.factuur);
    else fouten.push(r.fout);
  };

  for (const b of bestanden) {
    if (isZip(b.naam, b.data)) {
      let zip: JSZip;
      try {
        zip = await JSZip.loadAsync(b.data);
      } catch {
        fouten.push({ bestandsnaam: b.naam, reden: "ZIP-bestand kon niet worden geopend (beschadigd of geen ZIP)." });
        continue;
      }
      const entries = Object.values(zip.files)
        .filter((e) => !e.dir && /\.xml$/i.test(e.name) && !isGenegeerd(e.name))
        .sort((a, b2) => a.name.localeCompare(b2.name));
      if (!entries.length) {
        fouten.push({ bestandsnaam: b.naam, reden: "ZIP-bestand bevat geen XML-bestanden." });
        continue;
      }
      for (const e of entries) {
        const naam = `${b.naam}/${e.name}`;
        try {
          verwerkXml(naam, await e.async("uint8array"));
        } catch {
          fouten.push({ bestandsnaam: naam, reden: "Bestand in ZIP kon niet worden uitgepakt." });
        }
      }
    } else if (/\.xml$/i.test(b.naam) || /^\s*(<|\uFEFF)/.test(decodeXml(b.data.slice(0, 64)))) {
      if (isGenegeerd(b.naam)) continue;
      verwerkXml(b.naam, b.data);
    } else {
      fouten.push({ bestandsnaam: b.naam, reden: "Bestandstype wordt niet ondersteund (alleen .xml en .zip)." });
    }
  }

  return { facturen: sortFacturen(facturen), fouten, aantalXml: facturen.length + fouten.length };
}
