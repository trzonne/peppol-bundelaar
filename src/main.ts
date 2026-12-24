import "./style.css";
import { verwerkBestanden, type InvoerBestand } from "./batch";
import { berekenTotalen, btwSamenvatting, type Factuur, type ParseFout } from "./parser";
import { csvBytes, maakXlsx } from "./export";
import { bundelZipNaam, maakPdfBundelZip } from "./pdfbundle";
import { applyFileLimit, resolveFreemium } from "./config";

export const DEMO_BESTANDEN = [
  "01_BE_Proximus_met_pdf.xml",
  "02_NL_KPN_zonder_pdf.xml",
  "03_BE_Bakkerij_6pct_zonder_pdf.xml",
  "04_NL_Creditnota_Coolblue.xml",
  "05_ongeldig_corrupt.xml",
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let facturen: Factuur[] = [];
let fouten: ParseFout[] = [];
let invoer: InvoerBestand[] = [];

const freemium = resolveFreemium(window.location.search);

const fmt = (n: number) => n.toLocaleString("nl-BE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function download(bytes: Uint8Array, naam: string, mime: string) {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = naam;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function vandaag(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function setStatus(s: string) {
  $("status").textContent = s;
}

function render() {
  const sec = $("resultaat");
  if (!facturen.length && !fouten.length) {
    sec.hidden = true;
    $("resetBtn").hidden = invoer.length === 0;
    return;
  }
  sec.hidden = false;
  $("resetBtn").hidden = false;

  const totalen = berekenTotalen(facturen);
  const stats = $("samenvatting");
  stats.innerHTML = "";
  const addStat = (label: string, value: string, cls = "") => {
    const d = document.createElement("div");
    d.className = "stat " + cls;
    const l = document.createElement("span");
    l.className = "stat-label";
    l.textContent = label;
    const v = document.createElement("strong");
    v.textContent = value;
    d.append(l, v);
    stats.appendChild(d);
  };
  addStat("Geldige documenten", String(facturen.length));
  addStat("Fouten", String(fouten.length), fouten.length ? "stat-fout" : "");
  for (const t of totalen) {
    addStat(`Netto (${t.valuta})`, fmt(t.netto));
    addStat(`Btw (${t.valuta})`, fmt(t.btw));
    addStat(`Totaal (${t.valuta})`, fmt(t.totaal), "stat-totaal");
  }

  const tbody = document.querySelector<HTMLTableSectionElement>("#tabel tbody")!;
  const tfoot = document.querySelector<HTMLTableSectionElement>("#tabel tfoot")!;
  tbody.innerHTML = "";
  tfoot.innerHTML = "";
  for (const f of facturen) {
    const tr = document.createElement("tr");
    if (f.type === "Creditnota") tr.className = "credit";
    const cellen: [string, string?][] = [
      [f.datum], [f.type], [f.factuurnummer], [f.leverancier], [f.btwNummer],
      [fmt(f.netto), "num"], [fmt(f.btw), "num"], [fmt(f.totaal), "num"], [f.valuta], [f.pdfBron], [f.bestandsnaam],
    ];
    for (const [v, cls] of cellen) {
      const td = document.createElement("td");
      td.textContent = v;
      if (cls) td.className = cls;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  for (const t of totalen) {
    const tr = document.createElement("tr");
    const td0 = document.createElement("td");
    td0.colSpan = 5;
    td0.textContent = `Totaal (${t.aantal} documenten)`;
    tr.appendChild(td0);
    for (const v of [t.netto, t.btw, t.totaal]) {
      const td = document.createElement("td");
      td.className = "num";
      td.textContent = fmt(v);
      tr.appendChild(td);
    }
    const tdv = document.createElement("td");
    tdv.textContent = t.valuta;
    tdv.colSpan = 3;
    tr.appendChild(tdv);
    tfoot.appendChild(tr);
  }

  const blok = $("btwblok");
  blok.innerHTML = "";
  if (facturen.length) {
    const h = document.createElement("h3");
    h.textContent = "Btw-samenvatting";
    const wrap = document.createElement("div");
    wrap.className = "tablewrap";
    const table = document.createElement("table");
    table.id = "btwtabel";
    table.innerHTML = "<thead><tr><th>Valuta</th><th class=\"num\">Tarief</th><th class=\"num\">Netto</th><th class=\"num\">Btw</th></tr></thead>";
    const tb = document.createElement("tbody");
    for (const r of btwSamenvatting(facturen)) {
      const tr = document.createElement("tr");
      for (const [v, cls] of [[r.valuta, ""], [`${r.tarief}%`, "num"], [fmt(r.netto), "num"], [fmt(r.btw), "num"]] as [string, string][]) {
        const td = document.createElement("td");
        td.textContent = v;
        if (cls) td.className = cls;
        tr.appendChild(td);
      }
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    wrap.appendChild(table);
    blok.append(h, wrap);
  }

  const fb = $("foutblok");
  const fl = $("foutlijst");
  fl.innerHTML = "";
  fb.hidden = fouten.length === 0;
  for (const f of fouten) {
    const li = document.createElement("li");
    const b = document.createElement("strong");
    b.textContent = f.bestandsnaam;
    li.append(b, document.createTextNode(" — " + f.reden));
    fl.appendChild(li);
  }

  const geen = facturen.length === 0;
  $<HTMLButtonElement>("xlsxBtn").disabled = geen;
  $<HTMLButtonElement>("csvBtn").disabled = geen;
  $<HTMLButtonElement>("zipBtn").disabled = geen;
}

async function verwerk() {
  const { accepted, skipped } = applyFileLimit(invoer, freemium);
  const notice = $("limitNotice");
  if (skipped.length) {
    notice.hidden = false;
    notice.textContent = `Gratis versie: maximaal ${freemium.limit} bestanden per bundel. ${skipped.length} bestand(en) niet verwerkt.`;
  } else {
    notice.hidden = true;
  }
  setStatus("Bezig met verwerken…");
  const r = await verwerkBestanden(accepted);
  facturen = r.facturen;
  fouten = r.fouten;
  setStatus(`${r.aantalXml} XML-bestand(en) verwerkt: ${facturen.length} geldig, ${fouten.length} fout.`);
  render();
}

async function voegToe(files: FileList | File[]) {
  for (const f of Array.from(files)) {
    invoer.push({ naam: f.name, data: new Uint8Array(await f.arrayBuffer()) });
  }
  await verwerk();
}

async function laadDemo() {
  setStatus("Voorbeeldfacturen laden…");
  invoer = [];
  for (const naam of DEMO_BESTANDEN) {
    const res = await fetch(`${import.meta.env.BASE_URL}samples/${naam}`);
    if (!res.ok) throw new Error(`Voorbeeld ${naam} niet gevonden (${res.status})`);
    invoer.push({ naam, data: new Uint8Array(await res.arrayBuffer()) });
  }
  await verwerk();
}

function init() {
  const dz = $("dropzone");
  const input = $<HTMLInputElement>("fileInput");
  input.addEventListener("change", async () => {
    if (input.files?.length) await voegToe(input.files);
    input.value = "";
  });
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  for (const ev of ["dragenter", "dragover"]) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add("over");
    });
  }
  for (const ev of ["dragleave", "drop"]) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove("over");
    });
  }
  dz.addEventListener("drop", async (e) => {
    const dt = (e as DragEvent).dataTransfer;
    if (dt?.files?.length) await voegToe(dt.files);
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => e.preventDefault());

  $("demoBtn").addEventListener("click", () => laadDemo().catch((e) => setStatus("Fout bij laden voorbeelden: " + (e as Error).message)));
  $("resetBtn").addEventListener("click", () => {
    invoer = [];
    facturen = [];
    fouten = [];
    setStatus("");
    $("limitNotice").hidden = true;
    render();
  });

  $("xlsxBtn").addEventListener("click", () => download(maakXlsx(facturen, fouten), `PeppolOverzicht_${vandaag()}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
  $("csvBtn").addEventListener("click", () => download(csvBytes(facturen, fouten), `PeppolOverzicht_${vandaag()}.csv`, "text/csv;charset=utf-8"));
  $("zipBtn").addEventListener("click", async () => {
    setStatus("PDF-bundel maken…");
    try {
      const { bytes, items } = await maakPdfBundelZip(facturen);
      download(bytes, bundelZipNaam(), "application/zip");
      const ing = items.filter((i) => i.bron === "Ingesloten").length;
      setStatus(`PDF-bundel klaar: ${items.length} PDF's (${ing} ingesloten, ${items.length - ing} gegenereerd).`);
    } catch (e) {
      setStatus("PDF-bundel mislukt: " + (e as Error).message);
    }
  });

  if (freemium.enabled) {
    const n = $("limitNotice");
    n.hidden = false;
    n.textContent = `Gratis versie actief: maximaal ${freemium.limit} bestanden per bundel.`;
  }
}

init();
