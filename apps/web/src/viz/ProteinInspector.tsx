import { useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { useStore } from "../store";
import { resolveGene } from "./cell/selection";
import { AFError, PLDDT_LEGEND, fetchAFInfo, fetchStructure, plddtColor, type AFInfo, type Structure } from "./protein/alphafold";

type Load =
  | { s: "idle" }
  | { s: "loading"; step: string }
  | { s: "error"; kind: string; message: string }
  | { s: "ready"; info: AFInfo; st: Structure };

const mono = "var(--font-mono, ui-monospace, Menlo, monospace)";

type ColorMode = "plddt" | "chain";

function Ribbon({ st, mode, autoRotate }: { st: Structure; mode: ColorMode; autoRotate: boolean }) {
  const geo = useMemo(() => {
    const n = st.n;
    const c = new THREE.Vector3();
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) pts.push(new THREE.Vector3(st.ca[i * 3], st.ca[i * 3 + 1], st.ca[i * 3 + 2]));
    for (const p of pts) c.add(p);
    c.multiplyScalar(1 / n);
    let rmax = 1e-6;
    for (const p of pts) { p.sub(c); rmax = Math.max(rmax, p.length()); }
    for (const p of pts) p.multiplyScalar(1 / rmax);
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5);
    const segs = Math.min(4000, n * 4);
    const radius = THREE.MathUtils.clamp(0.9 / Math.sqrt(n), 0.028, 0.06);
    const g = new THREE.TubeGeometry(curve, segs, radius, 10, false);
    const radial = 11;
    const col = new Float32Array(g.attributes.position.count * 3);
    const tmp = new THREE.Color();
    for (let i = 0; i <= segs; i++) {
      const res = Math.min(n - 1, Math.max(0, Math.round((i / segs) * (n - 1))));
      let rgb: [number, number, number];
      if (mode === "plddt") rgb = plddtColor(st.plddt[res]);
      else { tmp.setHSL(0.72 * (1 - res / (n - 1)), 0.65, 0.55); rgb = [tmp.r, tmp.g, tmp.b]; }
      for (let k = 0; k < radial; k++) {
        const o = (i * radial + k) * 3;
        col[o] = rgb[0]; col[o + 1] = rgb[1]; col[o + 2] = rgb[2];
      }
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    (g as unknown as { termini: THREE.Vector3[] }).termini = [pts[0], pts[n - 1]];
    return g;
  }, [st, mode]);
  const termini = (geo as unknown as { termini: THREE.Vector3[] }).termini;
  return (
    <>
      <mesh geometry={geo}>
        <meshStandardMaterial vertexColors roughness={0.42} metalness={0.05} />
      </mesh>
      <mesh position={termini[0]}><sphereGeometry args={[0.055, 16, 12]} /><meshStandardMaterial color="#ffffff" emissive="#7fd3ff" emissiveIntensity={0.6} /></mesh>
      <mesh position={termini[1]}><sphereGeometry args={[0.055, 16, 12]} /><meshStandardMaterial color="#ffffff" emissive="#ff9fd0" emissiveIntensity={0.6} /></mesh>
      <OrbitControls enablePan={false} autoRotate={autoRotate} autoRotateSpeed={1.4} enableDamping dampingFactor={0.1} minDistance={1.2} maxDistance={6} />
    </>
  );
}

export default function ProteinInspector({ geneId }: { geneId: string }) {
  const data = useStore((s) => s.data);
  const theme = useStore((s) => s.theme);
  const gene = useMemo(() => (data ? resolveGene(data, geneId) : undefined), [data, geneId]);
  const [load, setLoad] = useState<Load>({ s: "idle" });
  const [mode, setMode] = useState<ColorMode>("plddt");
  const [spin, setSpin] = useState(true);
  const [retry, setRetry] = useState(0);
  const af = gene?.alphafold ?? null;
  const isCds = gene?.type === "CDS";

  useEffect(() => {
    if (!af || !isCds) { setLoad({ s: "idle" }); return; }
    const ac = new AbortController();
    setLoad({ s: "loading", step: "Querying AlphaFold DB" });
    (async () => {
      try {
        const info = await fetchAFInfo(af.uniprot, ac.signal);
        setLoad({ s: "loading", step: "Downloading structure" });
        const st = await fetchStructure(info, ac.signal);
        if (!ac.signal.aborted) setLoad({ s: "ready", info, st });
      } catch (e) {
        if ((e as Error).name === "AbortError" || ac.signal.aborted) return;
        const kind = e instanceof AFError ? e.kind : "offline";
        setLoad({ s: "error", kind, message: (e as Error).message || "Unknown error" });
      }
    })();
    return () => ac.abort();
  }, [af?.uniprot, isCds, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  const box: React.CSSProperties = {
    border: "1px solid var(--border, rgba(120,220,255,.28))", background: "var(--glass, rgba(10,18,24,.55))", padding: "8px 10px", fontFamily: mono, fontSize: 11,
    color: "var(--text, #d8f3ff)", lineHeight: 1.45,
  };
  const dim: React.CSSProperties = { color: "var(--text-dim, #7fa6b8)" };
  const link: React.CSSProperties = { color: "var(--cyan, #38e1ff)", textDecoration: "underline" };

  if (!data) return <div style={{ ...box, ...dim }}>Loading annotation data…</div>;
  if (!gene) return <div style={{ ...box, ...dim }}>No gene matches “{geneId}”.</div>;

  const length = isCds ? `${gene.aa_length} aa` : `${gene.end - gene.start + 1} nt`;
  const header = (
    <div style={{ ...box }}>
      <div style={{ color: "var(--text, #d8f3ff)", fontWeight: 600, fontSize: 12 }}>
        {gene.symbol || gene.locus} <span style={{ ...dim, fontWeight: 400 }}>{gene.mm}</span>
      </div>
      <div>{gene.product}</div>
      <div style={dim}>{isCds ? "protein" : `${gene.type} gene`} · {length} · {gene.category}</div>
    </div>
  );

  // ---- no structure cases
  if (!isCds) {
    return (
      <div style={{ display: "grid", gap: 8 }}>
        {header}
        <div style={{ ...box, ...dim }}>This feature is an RNA gene ({gene.type}); it has no protein product, so there is no protein structure to show.</div>
      </div>
    );
  }
  if (!af) {
    return (
      <div style={{ display: "grid", gap: 8 }}>
        {header}
        <div style={{ ...box }}>
          <div style={{ color: "var(--amber, #ffb547)", fontWeight: 600 }}>NO STRUCTURE AVAILABLE</div>
          <div style={dim}>
            AlphaFold DB has no entry for JCVI-syn3A proteins, and no <em>M. mycoides</em> protein shares ≥ 50% 6-mer similarity with this one. The
            sequence ({gene.aa_length} aa) is annotated, but no fold is shown rather than inventing one.
          </div>
        </div>
      </div>
    );
  }

  const simPct = Math.round(af.similarity * 1000) / 10;
  const honesty = (
    <div style={{ ...box, border: "1px solid var(--amber, #ffb547)" }}>
      <div style={{ color: "var(--amber, #ffb547)", letterSpacing: "0.08em", fontWeight: 600 }}>HOMOLOG MODEL, NOT THE SYN3A PROTEIN</div>
      <div>
        AlphaFold model of the nearest <em>M. mycoides</em> homolog{" "}
        <a style={link} href={`https://alphafold.ebi.ac.uk/entry/${af.uniprot}`} target="_blank" rel="noreferrer">{af.uniprot}</a>, 6-mer similarity {simPct}%.
      </div>
      <div style={dim}>There is no exact Syn3A entry in AlphaFold DB. {af.organism}.</div>
    </div>
  );

  const lightDir: [number, number, number] = [3, 4, 5];
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {header}
      {honesty}
      <div style={{ position: "relative", height: 280, border: "1px solid var(--border, rgba(120,220,255,.28))", background: theme === "clinical" ? "rgba(255,255,255,0.55)" : "rgba(2,6,10,0.55)" }}>
        {load.s === "ready" && (
          <Canvas camera={{ position: [0, 0, 2.7], fov: 40 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }} style={{ position: "absolute", inset: 0 }}>
            <ambientLight intensity={theme === "clinical" ? 1.3 : 0.8} />
            <directionalLight position={lightDir} intensity={2.2} />
            <directionalLight position={[-4, -2, -3]} intensity={0.7} color={theme === "clinical" ? "#aac" : "#4af"} />
            <Ribbon st={load.st} mode={mode} autoRotate={spin} />
          </Canvas>
        )}
        {load.s === "loading" && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", ...dim, fontFamily: mono, fontSize: 11, letterSpacing: "0.14em" }}>
            {load.step.toUpperCase()} …
          </div>
        )}
        {load.s === "error" && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 14, textAlign: "center", fontFamily: mono, fontSize: 11 }}>
            <div>
              <div style={{ color: "var(--danger, #ff5d73)", fontWeight: 600 }}>
                {load.kind === "offline" ? "STRUCTURE UNAVAILABLE (NETWORK)" : "STRUCTURE UNAVAILABLE"}
              </div>
              <div style={{ ...dim, margin: "4px 0 8px" }}>{load.message}</div>
              <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
                <button onClick={() => setRetry((x) => x + 1)} style={{ ...link, background: "none", border: "none", cursor: "pointer", font: "inherit" }}>retry</button>
                <a style={link} href={`https://alphafold.ebi.ac.uk/entry/${af.uniprot}`} target="_blank" rel="noreferrer">open in AlphaFold DB</a>
              </div>
            </div>
          </div>
        )}
        {load.s === "ready" && (
          <div style={{ position: "absolute", top: 6, right: 6, display: "flex", gap: 4 }}>
            {(["plddt", "chain"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)} style={{ ...box, padding: "2px 6px", fontSize: 9.5, cursor: "pointer", border: `1px solid ${mode === m ? "var(--cyan, #38e1ff)" : "var(--border, rgba(120,220,255,.28))"}`, color: mode === m ? "var(--cyan, #38e1ff)" : undefined, background: "var(--glass, rgba(10,18,24,.55))" }}>
                {m === "plddt" ? "pLDDT" : "N→C"}
              </button>
            ))}
            <button onClick={() => setSpin((s) => !s)} style={{ ...box, padding: "2px 6px", fontSize: 9.5, cursor: "pointer" }}>{spin ? "pause" : "spin"}</button>
          </div>
        )}
      </div>
      {load.s === "ready" && (
        <div style={{ ...box }}>
          {mode === "plddt" ? (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              {PLDDT_LEGEND.map((l) => (
                <span key={l.label} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <i style={{ width: 10, height: 10, background: l.hex, display: "inline-block" }} />
                  <span>{l.label}</span>
                  <span style={dim}>{l.range}</span>
                </span>
              ))}
            </div>
          ) : (
            <div style={dim}>N-terminus (white/blue marker) to C-terminus (white/pink marker), hue gradient.</div>
          )}
          <div style={dim}>
            pLDDT per residue · mean {load.st.meanPlddt.toFixed(1)} · {load.st.n} residues in homolog
            {load.info.sequenceLength && load.info.sequenceLength !== gene.aa_length ? ` (Syn3A protein: ${gene.aa_length} aa)` : ""}
          </div>
          <div style={dim}>
            {load.info.description || "—"}{load.info.gene ? ` · gene ${load.info.gene}` : ""} · {load.info.organism}
          </div>
        </div>
      )}
    </div>
  );
}
