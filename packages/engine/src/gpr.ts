import type { GprNode } from "./types";

/** Boolean GPR evaluation: a reaction is active unless its rule evaluates to false. */
export function gprActive(node: GprNode | null, ko: ReadonlySet<string>): boolean {
  if (node === null) return true;
  if (typeof node === "string") return !ko.has(node);
  const [op, ...kids] = node as [string, ...GprNode[]];
  return op === "and" ? kids.every((k) => gprActive(k, ko)) : kids.some((k) => gprActive(k, ko));
}

/**
 * Relative enzyme capacity of a GPR in [0, inf): AND = min over subunits (limiting complex member),
 * OR = sum over isozymes (each contributes its share, normalised by the WT sum).
 * `rel(g)` is the gene product level relative to wild type.
 */
export function gprCapacity(node: GprNode | null, rel: (g: string) => number): number {
  if (node === null) return 1;
  if (typeof node === "string") return Math.max(0, rel(node));
  const [op, ...kids] = node as [string, ...GprNode[]];
  const vals = kids.map((k) => gprCapacity(k, rel));
  if (op === "and") return Math.min(...vals);
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export function gprGenes(node: GprNode | null, out: Set<string> = new Set()): Set<string> {
  if (node === null) return out;
  if (typeof node === "string") out.add(node);
  else for (const k of node.slice(1)) gprGenes(k, out);
  return out;
}
