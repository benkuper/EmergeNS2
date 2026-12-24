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
