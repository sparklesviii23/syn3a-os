import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import loadHighs from "highs";
import { Engine, type DataBundle } from "../src";

const dir = resolve(__dirname, "../../../data/processed");
const read = (f: string) => JSON.parse(readFileSync(resolve(dir, f), "utf8"));

export async function makeEngine() {
  const highs = await loadHighs();
  const bundle: DataBundle = {
    model: read("model.json"),
    genes: read("genes.json"),
    pathways: read("pathways.json"),
    media: read("media.json"),
  };
  return new Engine(highs, bundle);
}
export const reference = JSON.parse(readFileSync(resolve(__dirname, "reference.json"), "utf8"));
