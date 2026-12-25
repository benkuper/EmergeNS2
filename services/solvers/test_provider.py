from unittest import TestCase,main
from unittest.mock import patch
from pathlib import Path
import json
import provider

class SolverTest(TestCase):
    def setUp(self):
        self.spec=json.loads(Path("fixtures/decay.json").read_text(),parse_float=str)
        self.model=self.spec["model"]
        self.r=self.model["reactions"][0]
        self.core={"species":["A"],"reactions":["r1"]}

    def test_exact(self):
        self.model["species"][0]["source"]="1.50"
        result=provider.polynomial(self.spec)
        self.assertEqual(result["roots"][0]["point"],1.5)
        self.assertEqual(result["roots"][0]["residual"],0)
        self.model["species"][0]["source"]="2"
        self.r["left"]=["A","A"]
        self.r["rate"]="0.5"
        result=provider.polynomial(self.spec)
        self.assertAlmostEqual(result["roots"][0]["point"],2**0.5)
        self.assertFalse(result["complete"])

    def add_species(self, name, **options):
        extra = dict(self.model["species"][0], id=name, initial=0)
        extra.update(options)
        self.model["species"].append(extra)
        return extra

    def test_conserved_system(self):
        self.add_species("B")
        self.add_species("C", initial=7)
        self.add_species("F", fixed=True, initial="0.5")
        self.r.update(left=["F", "A"], rate=2, right=["B"], reverse=3)
        out = provider.polynomial(self.spec)
        self.assertEqual(out["variables"], ["A", "B", "C"])
        self.assertEqual(out["conservationLaws"], 2)
        self.assertEqual(out["roots"][0]["point"], [1.5, 0.5, 7])
        self.assertEqual(out["roots"][0]["conservationError"], 0)

    def test_coupled_quadratic(self):
        self.add_species("B", sink=1)
        self.model["species"][0]["source"] = 2
        self.r.update(left=["A", "A"], rate="0.5", right=["B"])
        out = provider.polynomial(self.spec)
        self.assertEqual(out["conservationLaws"], 0)
        self.assertEqual(len(out["roots"]), 1)
        a, b = out["roots"][0]["point"]
        self.assertAlmostEqual(a, 2**0.5)
        self.assertAlmostEqual(b, 1)
        self.assertLess(out["roots"][0]["residual"], 1e-9)
        self.assertEqual(out["rejected"], 1)

    def test_invalid_solver_outputs(self):
        self.add_species("B")
        self.r.update(right=["B"], reverse=3)
        def run(raw):
            def solver(program, args, folder):
                Path(folder, "output").write_text(raw)
                return ""
            with patch("provider.solve", side_effect=solver):
                return provider.polynomial(self.spec)
        for raw in ("[0,[1,[[[1,1]]]]]:", "[1,2,-1,[]]:", "[0,[1,[[[1,0],[1,1]]]]]:"):
            self.assertEqual(run(raw)["status"], "unknown")
        # First vector is stationary with the wrong total. Second conserves
        # the total but is not stationary. No recombination of coordinates.
        out = run("[0,[1,[[[3,3],[1,1]],[[1,1],[1,1]]]]]:")
        self.assertEqual(out["roots"], [])
        self.assertEqual(out["rejected"], 2)
        with patch("provider.solve", return_value=None):
            self.assertEqual(provider.polynomial(self.spec)["status"], "unknown")

    def test_many_dynamic_species(self):
        variables = ["A"]
        for i in range(1, 16):
            name = f"X{i}"
            self.add_species(name, initial=i)
            variables.append(name)
        out = provider.polynomial(self.spec)
        self.assertEqual(out["status"], "witnessFound")
        self.assertEqual(out["variables"], variables)
        self.assertEqual(out["conservationLaws"], 15)
        self.assertEqual(out["roots"][0]["point"], list(range(16)))

    def test_discovery(self):
        self.r.update(right=["A", "A"])
        self.add_species("B")
        self.model["reactions"].append(dict(self.r, id="r2", left=["B","B"],
                                            right=["B"], rate=0, reverse=1))
        out = provider.main(json.dumps({"spec": self.spec, "kind": "discover"}))
        self.assertTrue(out["completeUnderBounds"])
        self.assertEqual(len(out["cores"]), 2)
        for c in out["cores"]:
            self.assertEqual(len(c["species"]), 1)
            key = "r1" if c["species"] == ["A"] else "r2"
            self.assertEqual(c["reactions"], [key])
            self.assertGreater(c["witness"][key] * (1 if key == "r1" else -1), 0)
        limited = provider.discover(self.spec, 4, 8, 1)
        self.assertFalse(limited["completeUnderBounds"])
        self.assertEqual(limited["stop"], "resultLimit")

    def test_two_step_cycle(self):
        self.r.update(right=["B"])
        self.add_species("B")
        self.model["reactions"].append(dict(self.r, id="r2", left=["B"], right=["A","A"]))
        for bound, size in [(2, 4), (3, 3)]:
            out = provider.discover(self.spec, bound, size, 4)
            self.assertEqual(out["status"], "provenUnsatUnderBounds")
        out = provider.discover(self.spec, 3, 4, 4)
        self.assertEqual(out["cores"][0]["witness"], {"r1": 3, "r2": 2})
        self.assertTrue(out["completeUnderBounds"])

        self.model["reactions"][1].update(left=["B"] * 13, right=["A"] * 14)
        out = provider.main(json.dumps({"spec": self.spec, "kind": "discover"}))
        self.assertTrue(out["completeUnderBounds"])
        self.assertGreaterEqual(out["cores"][0]["witness"]["r1"], 27)
        support = {"species": ["A", "B"], "reactions": ["r1", "r2"]}
        bounded = provider.z3(self.spec, "pac", [support], 12)
        self.assertEqual(bounded["status"], "provenUnsatUnderBounds")
        unbounded = provider.z3(self.spec, "pac", [support])
        self.assertGreaterEqual(unbounded["witness"]["r1"], 27)

    def test_bad_evidence(self):
        for value in (None, "unknown", "sat\\n((v0 1))", "sat\\n((v0 1)(v1 1)) extra"):
            with patch("provider.solve", return_value=value):
                out = provider.discover(self.spec, 1, 2, 5)
                self.assertEqual(out["status"], "unknown")
                self.assertFalse(out["completeUnderBounds"])
        with patch("provider.query", return_value=("sat", {"v0": 1, "v1": 1})):
            out = provider.discover(self.spec, 1, 2, 5)
            self.assertEqual(out["stop"], "invalidWitness")
        self.assertEqual(provider.discover(self.spec, 1, 2, 5)["status"], "provenUnsatUnderBounds")

    def test_fractional_kinetic_grid(self):
        self.r.update(right=["A", "A"], rate="0.6", reverse="1")
        integer = provider.z3(self.spec, "cac", [self.core], 1)
        self.assertEqual(integer["status"], "provenUnsatUnderBounds")
        self.assertEqual(integer["gridDenominator"], 1)
        rational = provider.z3(self.spec, "cac", [self.core], 1, 2)
        self.assertEqual(rational["witness"], {"A": 0.5})
        self.assertEqual(rational["exactWitness"], {"A": "1/2"})
        self.assertEqual(rational["netFluxes"], {"r1": "1/20"})
        self.assertEqual(rational["minimumProduction"], "1/20")
        with patch("provider.solve", return_value=None):
            self.assertEqual(provider.z3(self.spec, "cac", [self.core], 1, 2)["status"], "unknown")
        with self.assertRaises(ValueError):
            provider.z3(self.spec, "pac", [self.core], 1, 2)

    def test_supports(self):
        self.r["right"]=["A","A"]
        for kind in ("pac","cac"):
            out=provider.z3(self.spec,kind,[self.core],4)
            self.assertEqual(out["status"],"witnessFound")
        self.model["reactions"].append(dict(self.r,id="r2"))
        other=dict(self.core,reactions=["r2"])
        out=provider.z3(self.spec,"multi-pac",[self.core,other],4)
        self.assertEqual(out["status"],"witnessFound")
        self.r["right"]=["A"]
        out=provider.z3(self.spec,"pac",[self.core],4)
        self.assertEqual(out["status"],"provenUnsatUnderBounds")
        with patch("provider.solve",return_value=None):
            self.assertEqual(provider.z3(self.spec,"pac",[self.core],4)["status"],"unknown")

if __name__=="__main__":
    main()
