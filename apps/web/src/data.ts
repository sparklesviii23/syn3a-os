import type { GeneRecord, MediaRecord, ModelData, PathwayRecord } from "@syn3a/engine";

export interface Data {
  model: ModelData;
  genes: GeneRecord[];
  pathways: PathwayRecord[];
  media: MediaRecord[];
  meta: any;
  geneByMM: Map<string, GeneRecord>;
  geneByLocus: Map<string, GeneRecord>;
}

export async function loadData(): Promise<Data> {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const get = async (f: string) => (await fetch(`${base}/data/${f}`)).json();
  const [model, genes, pathways, media, meta] = await Promise.all(
    ["model.json", "genes.json", "pathways.json", "media.json", "meta.json"].map(get),
  );
  return {
    model, genes, pathways, media, meta,
    geneByMM: new Map(genes.map((g: GeneRecord) => [g.mm, g])),
    geneByLocus: new Map(genes.map((g: GeneRecord) => [g.locus, g])),
  };
}
