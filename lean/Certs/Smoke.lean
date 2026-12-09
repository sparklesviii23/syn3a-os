import Syn3a.Farkas
open Syn3a

def net : Net := { n := 2, rows := [[1, -1]], lo := [0, 0], hi := [5, 0], obj := 0 }
def cert : Cert := { t := 1, y := [1] }

theorem cert_ok : check net cert = true := by decide

theorem biomass_le_zero (w : List Int) (N : Int) (h : Feasible net w N) :
    dot (unit net.n net.obj) w ≤ 0 := sound net cert cert_ok w N h

#print axioms biomass_le_zero
