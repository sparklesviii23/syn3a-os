/** AlphaFold DB client: prediction metadata + PDB parsing (CA trace + pLDDT). Results are cached per UniProt id. */

export interface AFInfo {
  uniprot: string;
  pdbUrl: string;
  entryUrl: string;
  description: string;
  gene: string;
  organism: string;
  sequenceLength: number | null;
  modelVersion: number | null;
}

export interface Structure {
  /** C-alpha coordinates in angstrom, length 3n */
  ca: Float32Array;
  plddt: Float32Array;
  resSeq: Int32Array;
  chain: string;
  n: number;
  meanPlddt: number;
}

const infoCache = new Map<string, Promise<AFInfo>>();
const structCache = new Map<string, Promise<Structure>>();

export class AFError extends Error {
  constructor(public kind: "offline" | "http" | "parse" | "empty", message: string) {
    super(message);
  }
}

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  let r: Response;
  try {
    r = await fetch(url, { signal, headers: { accept: "application/json" } });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new AFError("offline", `Could not reach alphafold.ebi.ac.uk (${(e as Error).message || "network error"})`);
  }
  if (!r.ok) throw new AFError("http", `AlphaFold DB answered HTTP ${r.status}`);
  try {
    return await r.json();
  } catch {
    throw new AFError("parse", "AlphaFold DB returned an unreadable response");
  }
}

export function fetchAFInfo(uniprot: string, signal?: AbortSignal): Promise<AFInfo> {
  let p = infoCache.get(uniprot);
  if (!p) {
    p = (async () => {
      const j = (await getJson(`https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(uniprot)}`, signal)) as Record<string, unknown>[];
      const e = Array.isArray(j) ? j[0] : null;
      if (!e || typeof e.pdbUrl !== "string") throw new AFError("empty", `No AlphaFold prediction is available for ${uniprot}`);
      return {
        uniprot,
        pdbUrl: e.pdbUrl as string,
        entryUrl: `https://alphafold.ebi.ac.uk/entry/${uniprot}`,
        description: String(e.uniprotDescription ?? ""),
        gene: String(e.gene ?? ""),
        organism: String(e.organismScientificName ?? ""),
        sequenceLength: typeof e.uniprotSequence === "string" ? (e.uniprotSequence as string).length : typeof e.uniprotEnd === "number" ? (e.uniprotEnd as number) : null,
        modelVersion: typeof e.latestVersion === "number" ? (e.latestVersion as number) : null,
      } satisfies AFInfo;
    })();
    infoCache.set(uniprot, p);
    p.catch(() => infoCache.delete(uniprot));
  }
  return p;
}

export function parsePdbCA(text: string): Structure {
  const xs: number[] = [], bs: number[] = [], rs: number[] = [];
  let chain = "A";
  for (const line of text.split("\n")) {
    if (!line.startsWith("ATOM")) continue;
    if (line.substring(12, 16).trim() !== "CA") continue;
    chain = line.charAt(21) || chain;
    rs.push(parseInt(line.substring(22, 26), 10));
    xs.push(parseFloat(line.substring(30, 38)), parseFloat(line.substring(38, 46)), parseFloat(line.substring(46, 54)));
    bs.push(parseFloat(line.substring(60, 66)));
  }
  const n = rs.length;
  if (n < 2) throw new AFError("parse", "The PDB file contains no C-alpha trace");
  const plddt = Float32Array.from(bs);
  let sum = 0;
  for (const b of bs) sum += b;
  return { ca: Float32Array.from(xs), plddt, resSeq: Int32Array.from(rs), chain, n, meanPlddt: sum / n };
}

export function fetchStructure(info: AFInfo, signal?: AbortSignal): Promise<Structure> {
  let p = structCache.get(info.uniprot);
  if (!p) {
    p = (async () => {
      let r: Response;
      try {
        r = await fetch(info.pdbUrl, { signal });
      } catch (e) {
        if ((e as Error).name === "AbortError") throw e;
        throw new AFError("offline", `Could not download the structure file (${(e as Error).message || "network error"})`);
      }
      if (!r.ok) throw new AFError("http", `Structure download failed: HTTP ${r.status}`);
      return parsePdbCA(await r.text());
    })();
    structCache.set(info.uniprot, p);
    p.catch(() => structCache.delete(info.uniprot));
  }
  return p;
}

/** standard AlphaFold per-residue confidence palette */
export function plddtColor(v: number): [number, number, number] {
  const hex = v > 90 ? 0x0053d6 : v > 70 ? 0x65cbf3 : v > 50 ? 0xffdb13 : 0xff7d45;
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}
export const PLDDT_LEGEND: { label: string; range: string; hex: string }[] = [
  { label: "Very high", range: "> 90", hex: "#0053D6" },
  { label: "Confident", range: "70 – 90", hex: "#65CBF3" },
  { label: "Low", range: "50 – 70", hex: "#FFDB13" },
  { label: "Very low", range: "< 50", hex: "#FF7D45" },
];
