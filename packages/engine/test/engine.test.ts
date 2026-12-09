import { describe, expect, it, beforeAll } from "vitest";
import { makeEngine, reference } from "./helpers";
import type { Engine } from "../src";

let e: Engine;
beforeAll(async () => {
  e = await makeEngine();
}, 60000);

const close = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe("FBA parity with COBRApy", () => {
  it("wild type growth", () => close(e.steady().growth, reference.wt.growth));
  it("glucose 3.7", () => close(e.steady({ knockouts: [], media: { glc__D: 3.7 }, stimulate: {} }).growth, reference["glc3.7"].growth));
  it("no oxygen", () => close(e.steady({ knockouts: [], media: { o2: 0 }, stimulate: {} }).growth, reference.no_o2.growth));
  it("glucose depleted is infeasible/lethal", () => {
    const s = e.steady({ knockouts: [], media: { glc__D: 0 }, stimulate: {} });
    expect(s.viable).toBe(false);
  });
  it("non-essential KO and pair", () => {
    close(e.steady({ knockouts: ["MMSYN1_0133"], media: {}, stimulate: {} }).growth, reference.ko_ne0.growth);
    close(e.steady({ knockouts: ["MMSYN1_0133", "MMSYN1_0165"], media: {}, stimulate: {} }).growth, reference.ko_pair.growth);
  });
  it("partial KO", () => close(e.steady({ knockouts: ["MMSYN1_0227"], media: {}, stimulate: {} }).growth, reference.ko_MMSYN1_0227.growth));
  it("all single-gene KOs match COBRApy", () => {
    const sk = e.singleKnockouts();
    for (const g of e.genes.filter((g) => g.fba_growth_ratio !== null)) close(sk[g.mm], g.fba_growth_ratio!, 2e-3);
  }, 120000);
  it("pFBA total flux matches COBRApy", () => {
    const p = e.pfba();
    close(p.growth, reference.wt.growth, 1e-5);
    close(p.totalFlux, reference.wt.pfba_total, 1e-2);
  });
  it("gene id spellings resolve", () => {
    expect(e.resolveGene("JCVISYN3A_0451")?.mm).toBe("MMSYN1_0451");
    expect(e.resolveGene("dnaA")?.mm).toBe("MMSYN1_0001");
  });
  it("machinery KO blocks growth", () => {
    const s = e.steady({ knockouts: ["dnaA"], media: {}, stimulate: {} });
    // dnaA is replication -> not growth-critical module
    expect(s.blockedModules).toEqual([]);
    const ribo = e.genes.find((g) => g.category === "Translation" && g.type === "CDS")!;
    const t = e.steady({ knockouts: [ribo.locus], media: {}, stimulate: {} });
    expect(t.viable).toBe(false);
  });
});

describe("stimulation semantics", () => {
  it("throttle that starves the cell is reported as lethal, in steady state and dynamics alike", async () => {
    const { WholeCellSim } = await import("../src");
    const pw = e.pathways.find((p) => /glucose/i.test(p.name))!;
    const p = { knockouts: [], media: {}, stimulate: { [pw.id]: 0.5 } };
    const st = e.steady(p);
    expect(st.viable).toBe(false);
    expect(st.stimulationScale).toBe(1); // throttles are never silently weakened
    const sim = new WholeCellSim(e);
    sim.setPerturbation(p);
    expect(sim.run(3, 1).at(-1)!.mu).toBeLessThan(1e-6);
  });
  it("forced up-regulation the nutrients cannot support is backed off, not infeasible", () => {
    const pw = e.pathways.find((p) => /glucose/i.test(p.name))!;
    const st = e.steady({ knockouts: [], media: {}, stimulate: { [pw.id]: 2 } });
    expect(st.status).toBe("optimal");
    expect(st.stimulationScale).toBeLessThan(0.1);
    const more = e.steady({ knockouts: [], media: { glc__D: 20 }, stimulate: { [pw.id]: 1.5 } });
    expect(more.status).toBe("optimal");
    expect(more.stimulationScale).toBeGreaterThan(0.5);
  });
  it("rejects unknown genes before storing a perturbation", async () => {
    const { WholeCellSim } = await import("../src");
    const sim = new WholeCellSim(e);
    expect(() => sim.setPerturbation({ knockouts: ["nope"], media: {}, stimulate: {} })).toThrow(/unknown gene/);
    expect(sim.perturbation.knockouts).toEqual([]);
  });
  it("baseline dynamic fluxes equal the canonical reference fluxes", async () => {
    const { WholeCellSim } = await import("../src");
    const sim = new WholeCellSim(e);
    sim.step(1);
    const fl = sim.fluxes();
    let maxd = 0;
    e.model.reactions.forEach((r, j) => (maxd = Math.max(maxd, Math.abs((fl[r.id] ?? 0) - e.ref.v[j]))));
    expect(maxd).toBeLessThan(1e-6);
  });
});
