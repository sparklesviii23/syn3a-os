/-!
# Syn3a.Farkas — weak-duality / Farkas-type certificates for flux-balance LPs

Core Lean 4 only (no Mathlib, no axioms beyond what the kernel itself uses).

A flux-balance model is  `S v = 0`,  `lo ≤ v ≤ hi`.  Every rational flux vector `v` can be written
`v = w / (L·N)` with integers `w`, `N > 0` where `L` is the (fixed) scale baked into the integer data
`lo`, `hi`; then the model becomes the *homogeneous integer* system
`rows · w = 0`,  `lo_j·N ≤ w_j ≤ hi_j·N`  (see `Feasible`).

A certificate is `(t, y)` with `t ≥ 0`. With the reduced cost `d = t·e_obj − Σ_i y_i·row_i`
the weak-duality bound is `Σ_j max(d_j·hi_j, d_j·lo_j)`.  `check` verifies that this bound is `≤ 0`
(if `t > 0`) or `< 0` (if `t = 0`, a Farkas infeasibility witness).  `sound` proves that an accepted
certificate really implies `w_obj ≤ 0` for every feasible flux — i.e. the objective (biomass) flux is
forced to be ≤ 0, hence 0 once irreversibility `lo_obj = 0` is imposed.
-/

namespace Syn3a

/-- truncating dot product -/
def dot : List Int → List Int → Int
  | a :: as, b :: bs => a * b + dot as bs
  | _, _ => 0

def vadd : List Int → List Int → List Int
  | a :: as, b :: bs => (a + b) :: vadd as bs
  | [], bs => bs
  | as, [] => as

def vsmul (k : Int) : List Int → List Int
  | [] => []
  | a :: as => (k * a) :: vsmul k as

/-- `Σ_i y_i · rows_i` -/
def comb : List Int → List (List Int) → List Int
  | y :: ys, r :: rs => vadd (vsmul y r) (comb ys rs)
  | _, _ => []

/-- unit vector `e_k` of length `n` -/
def unit : Nat → Nat → List Int
  | 0, _ => []
  | n + 1, 0 => 1 :: List.replicate n 0
  | n + 1, k + 1 => 0 :: unit n k

/-- `Σ_j max (d_j * hi_j) (d_j * lo_j)`-style bound (picks `hi` for `d ≥ 0`, `lo` otherwise) -/
def bsum : List Int → List Int → List Int → Int
  | d :: ds, l :: ls, h :: hs => (if 0 ≤ d then d * h else d * l) + bsum ds ls hs
  | _, _, _ => 0

/-- `lo_j * N ≤ x_j ≤ hi_j * N` for all `j` (lists must have equal length) -/
def InBounds : List Int → List Int → List Int → Int → Prop
  | l :: ls, h :: hs, x :: xs, N => l * N ≤ x ∧ x ≤ h * N ∧ InBounds ls hs xs N
  | [], [], [], _ => True
  | _, _, _, _ => False

/-- sparse row entry lookup (columns not listed are 0) -/
def lookupI (j : Nat) : List (Nat × Int) → Int
  | [] => 0
  | (k, c) :: rest => if k = j then c + lookupI j rest else lookupI j rest

/-- expand a sparse row `[(col, coef), ...]` to a dense row of length `n` -/
def densify (n : Nat) (row : List (Nat × Int)) : List Int :=
  (List.range n).map fun j => lookupI j row

structure Net where
  n : Nat
  rows : List (List Int)
  lo : List Int
  hi : List Int
  obj : Nat

structure Cert where
  t : Int
  y : List Int

/-- integer-scaled feasible flux: `w = (L N) v`, mass balance and bounds -/
def Feasible (net : Net) (w : List Int) (N : Int) : Prop :=
  0 < N ∧ (∀ r ∈ net.rows, dot r w = 0) ∧ InBounds net.lo net.hi w N

def reducedCost (net : Net) (c : Cert) : List Int :=
  vadd (vsmul c.t (unit net.n net.obj)) (vsmul (-1) (comb c.y net.rows))

def check (net : Net) (c : Cert) : Bool :=
  decide (0 ≤ c.t) && decide (bsum (reducedCost net c) net.lo net.hi ≤ (if 0 < c.t then 0 else -1))

/-! ### proofs -/

theorem dot_vadd : ∀ (a b w : List Int), dot (vadd a b) w = dot a w + dot b w
  | [], bs, w => by cases w <;> simp [vadd, dot]
  | a :: as, [], w => by cases w <;> simp [vadd, dot]
  | a :: as, b :: bs, [] => by simp [vadd, dot]
  | a :: as, b :: bs, x :: xs => by
      simp only [vadd, dot, dot_vadd as bs xs]
      rw [Int.add_mul]
      omega

theorem dot_vsmul (k : Int) : ∀ (a w : List Int), dot (vsmul k a) w = k * dot a w
  | [], w => by cases w <;> simp [vsmul, dot]
  | a :: as, [] => by simp [vsmul, dot]
  | a :: as, x :: xs => by
      simp only [vsmul, dot, dot_vsmul k as xs]
      rw [Int.mul_add, Int.mul_assoc]

theorem dot_comb_zero (w : List Int) :
    ∀ (y : List Int) (rows : List (List Int)), (∀ r ∈ rows, dot r w = 0) → dot (comb y rows) w = 0
  | [], rows, _ => by cases w <;> simp [comb, dot]
  | y :: ys, [], _ => by cases w <;> simp [comb, dot]
  | y :: ys, r :: rs, h => by
      simp only [comb]
      rw [dot_vadd, dot_vsmul, h r (List.mem_cons_self ..),
        dot_comb_zero w ys rs (fun r' hr' => h r' (List.mem_cons_of_mem _ hr'))]
      simp

theorem dot_unit : ∀ (n k : Nat) (w : List Int), k < n → w.length = n → dot (unit n k) w = w.getD k 0
  | 0, k, w, hk, _ => absurd hk (Nat.not_lt_zero _)
  | n + 1, 0, [], _, hl => by simp at hl
  | n + 1, 0, x :: xs, _, hl => by
      have : ∀ (m : Nat) (v : List Int), dot (List.replicate m 0) v = 0 := by
        intro m; induction m with
        | zero => intro v; cases v <;> simp [dot]
        | succ m ih => intro v; cases v <;> simp [List.replicate, dot, ih]
      simp [unit, dot, this]
  | n + 1, k + 1, [], _, hl => by simp at hl
  | n + 1, k + 1, x :: xs, hk, hl => by
      have hk' : k < n := by omega
      have hl' : xs.length = n := by simpa using hl
      simp [unit, dot, dot_unit n k xs hk' hl']

theorem dot_le_bsum (N : Int) :
    ∀ (lo hi w d : List Int), InBounds lo hi w N → dot d w ≤ N * bsum d lo hi := by
  intro lo
  induction lo with
  | nil =>
    intro hi w d hb
    cases hi <;> cases w <;> simp [InBounds] at hb
    cases d <;> simp [dot, bsum]
  | cons l ls ih =>
    intro hi w d hb
    cases hi with
    | nil => simp [InBounds] at hb
    | cons h hs =>
      cases w with
      | nil => simp [InBounds] at hb
      | cons x xs =>
        obtain ⟨h1, h2, h3⟩ := hb
        cases d with
        | nil => simp [dot, bsum]
        | cons e es =>
          have ih' := ih hs xs es h3
          simp only [dot, bsum]
          by_cases he : 0 ≤ e
          · have h4 : e * x ≤ e * (h * N) := Int.mul_le_mul_of_nonneg_left h2 he
            have key : N * (e * h) = e * (h * N) := by rw [Int.mul_left_comm, Int.mul_comm N h]
            simp only [he, ite_true]
            rw [Int.mul_add, key]
            omega
          · have he' : 0 ≤ -e := by omega
            have h4 : (-e) * (l * N) ≤ (-e) * x := Int.mul_le_mul_of_nonneg_left h1 he'
            rw [Int.neg_mul, Int.neg_mul] at h4
            have key : N * (e * l) = e * (l * N) := by rw [Int.mul_left_comm, Int.mul_comm N l]
            simp only [he, ite_false]
            rw [Int.mul_add, key]
            omega

/-- **Soundness.** An accepted certificate bounds the objective flux: every feasible flux has
`w_obj ≤ 0` (here `w_obj = dot (unit n obj) w`, the `obj`-th coordinate of `w`). -/
theorem sound (net : Net) (c : Cert) (hc : check net c = true) (w : List Int) (N : Int)
    (hf : Feasible net w N) : dot (unit net.n net.obj) w ≤ 0 := by
  obtain ⟨hN, hrows, hb⟩ := hf
  simp only [check, Bool.and_eq_true, decide_eq_true_eq] at hc
  obtain ⟨ht, hbs⟩ := hc
  have hd : dot (reducedCost net c) w = c.t * dot (unit net.n net.obj) w := by
    simp only [reducedCost]
    rw [dot_vadd, dot_vsmul, dot_vsmul, dot_comb_zero w c.y net.rows hrows]
    simp
  have hle := dot_le_bsum N net.lo net.hi w (reducedCost net c) hb
  rw [hd] at hle
  by_cases hpos : 0 < c.t
  · simp only [hpos, ite_true] at hbs
    have h1 : c.t * dot (unit net.n net.obj) w ≤ 0 := by
      have : N * bsum (reducedCost net c) net.lo net.hi ≤ N * 0 :=
        Int.mul_le_mul_of_nonneg_left hbs (by omega)
      omega
    by_cases hlt : 0 < dot (unit net.n net.obj) w
    · have : 0 < c.t * dot (unit net.n net.obj) w := Int.mul_pos hpos hlt
      omega
    · omega
  · simp only [hpos, ite_false] at hbs
    have : N * bsum (reducedCost net c) net.lo net.hi ≤ N * (-1) :=
      Int.mul_le_mul_of_nonneg_left hbs (by omega)
    have ht0 : c.t = 0 := by omega
    rw [ht0] at hle
    simp at hle
    omega

end Syn3a
