import { describe, expect, it, beforeAll } from "vitest";
import { makeEngine } from "./helpers";
import { WholeCellSim, type Engine } from "../src";

let e: Engine;
beforeAll(async () => {
  e = await makeEngine();
}, 60000);

describe("whole-cell dynamics", () => {
  it("WT is at steady state and divides on schedule", () => {
    const sim = new WholeCellSim(e);
    const s = sim.run(130, 1);
    const last = s[s.length - 1];
    expect(Math.abs(last.muRatio - 1)).toBeLessThan(0.01);
    expect(last.generation).toBe(1); // doubling ~121.5 min
    expect(last.phase === "growing" || last.phase === "dividing").toBe(true);
    for (let i = 0; i < 20; i++) expect(Math.abs(sim.rel(i) - 1)).toBeLessThan(0.02);
  });

  it("essential metabolic KO decays gradually then arrests", () => {
    const sim = new WholeCellSim(e);
    const ess = e.genes.find((g) => g.in_imb155 && (g.fba_growth_ratio ?? 1) === 0 && g.reactions.length)!;
    sim.setPerturbation({ knockouts: [ess.mm], media: {}, stimulate: {} });
    const s = sim.run(1800, 10);
    expect(s[0].muRatio).toBeGreaterThan(0.9); // enzyme pool persists right after deletion
    expect(s[59].muRatio).toBeLessThan(s[0].muRatio);
    expect(s[s.length - 1].muRatio).toBeLessThan(0.1);
  });

  it("ribosomal KO collapses translation capacity", () => {
    const sim = new WholeCellSim(e);
    const r = e.genes.find((g) => g.category === "Translation" && g.type === "CDS" && /ribosomal/i.test(g.product))!;
    sim.setPerturbation({ knockouts: [r.locus], media: {}, stimulate: {} });
    const s = sim.run(1800, 10);
    expect(s[s.length - 1].muRatio).toBeLessThan(0.1);
  });

  it("glucose depletion leads to energy collapse and lysis", () => {
    const sim = new WholeCellSim(e);
    sim.setPerturbation({ knockouts: [], media: { glc__D: 0 }, stimulate: {} });
    const s = sim.run(600, 5);
    const last = s[s.length - 1];
    expect(last.phase).toBe("lysed");
    expect(last.atpSupplyRatio).toBeLessThan(0.2);
    expect(["lysed", "starving", "arrested"]).toContain(last.phase);
  });

  it("fork keeps state independent", () => {
    const a = new WholeCellSim(e);
    a.run(30, 1);
    const b = a.fork();
    b.setPerturbation({ knockouts: [], media: { glc__D: 0 }, stimulate: {} });
    b.run(60, 1);
    expect(a.state.t).toBe(30);
    expect(b.state.t).toBe(90);
  });
});

describe("cell cycle bookkeeping", () => {
  it("volume stays bounded over many generations (no drift)", () => {
    const sim = new WholeCellSim(e);
    let vmax = 0;
    for (const s of sim.run(60 * 24 * 3, 2)) vmax = Math.max(vmax, s.volume); // ~35 generations
    expect(sim.state.generation).toBeGreaterThan(30);
    expect(vmax).toBeLessThan(2.05);
    expect(sim.state.V / sim.state.dna).toBeCloseTo(1, 6);
  });
});
