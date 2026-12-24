"""Offline operator providers. All solver source is constructed from checked data."""
from decimal import Decimal
from fractions import Fraction
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def require(ok, message="Unsupported input"):
    if not ok:
        raise ValueError(message)


def exact(value):
    require(type(value) in (int, Decimal, str) and len(str(value)) <= 64)
    d = Decimal(value)
    require(d.is_finite() and d >= 0 and abs(d.as_tuple().exponent) <= 64)
    return Fraction(d)


def check(s):
    m = s["model"]
    require(s["version"] == 1 and m["unit"] == "µM" and not m.get("pulses")
            and not m.get("exchanges"), "Only autonomous single-patch mass action")
    require(0 < len(m["species"]) <= 64 and len(m["reactions"]) <= 128)
    ids = set()
    for item in m["species"] + m["reactions"]:
        key = item["id"]
        require(re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{0,63}", key) and key not in ids)
        ids.add(key)
    species = {a["id"]: a for a in m["species"]}
    for a in species.values():
        require(type(a["fixed"]) is bool)
        for key in ("initial", "source", "sink"):
            exact(a[key])
    for r in m["reactions"]:
        require(not (set(r) - {"id","left","right","rate","reverse"}))
        for side in ("left", "right"):
            require(isinstance(r[side],list) and len(r[side]) <= 16 and set(r[side]) <= species.keys())
        exact(r["rate"])
        exact(r["reverse"])
    return species, m["reactions"]


def solve(program, args, folder, data=None):
    try:
        process = subprocess.run([program, *args], input=data, text=True, cwd=folder,
                                 capture_output=True, timeout=10)
        return process.stdout if process.returncode == 0 else None
    except (subprocess.TimeoutExpired, OSError):
        return None


def polynomial(spec):
    species, reactions = check(spec)
    dynamic = [a for a in species.values() if not a["fixed"]]
    require(len(dynamic) == 1, "msolve preview supports one dynamic variable")
    a = dynamic[0]
    key = a["id"]
    coefficients = [Fraction(0)] * 17
    coefficients[0] = exact(a["source"])
    coefficients[1] = -exact(a["sink"])
    for r in reactions:
        net = r["right"].count(key) - r["left"].count(key)
        for side, rate, sign in (("left", "rate", 1), ("right", "reverse", -1)):
            k = sign * net * exact(r[rate])
            for i in r[side]:
                if i != key:
                    k *= exact(species[i]["initial"])
            coefficients[r[side].count(key)] += k
    require(any(coefficients[1:]), "Constant polynomial")
    import math
    denom = math.lcm(*(c.denominator for c in coefficients))
    terms = [str(int(c * denom)) + (f"*x^{i}" if i else "")
             for i, c in enumerate(coefficients) if c]
    poly = "+".join(terms).replace("+-", "-")
    result = {"provider": "msolve", "polynomial": poly, "variable": key,
              "status": "unknown", "complete": False, "roots": []}
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "input").write_text("x\n0\n" + poly + "\n")
        if solve("msolve", ["-f", "input", "-o", "output"], folder) is None:
            return result
        data = Path(folder, "output").read_text()
    number = r"(-?\d+(?:\s*/\s*\d+(?:\^\d+)?)?)"
    def ratio(text):
        p, _, q = text.partition("/")
        den, _, power = q.partition("^")
        return Fraction(int(p), int(den or 1) ** int(power or 1))
    for lo, hi in re.findall(r"\[" + number + r",\s*" + number + r"\]", data):
        x = (ratio(lo) + ratio(hi)) / 2
        if x < 0:
            continue
        def flux(r, side, rate):
            return exact(r[rate]) * math.prod(
                x if i == key else exact(species[i]["initial"]) for i in r[side])
        residual = exact(a["source"]) - exact(a["sink"])*x
        for r in reactions:
            residual += (r["right"].count(key)-r["left"].count(key))*(
                flux(r, "left", "rate")-flux(r, "right", "reverse"))
        if abs(residual) <= Fraction(1,10**9):
            result["roots"].append({"interval": [lo, hi], "point": float(x),
                                    "residual": float(abs(residual))})
    if result["roots"]:
        result["status"] = "witnessFound"
    return result


def z3(spec, task, supports, bound):
    species, reactions = check(spec)
    require(task in ("pac","multi-pac","cac") and 0 < len(supports) <= 16)
    require(type(bound) is int and 1 <= bound <= 100)
    by_id = {r["id"]: r for r in reactions}
    used = {}
    constraints = []
    for core in supports:
        keys, rx = core["species"], core["reactions"]
        require(0 < len(keys) == len(set(keys)) and 0 < len(rx) == len(set(rx)))
        require(all(not species[i]["fixed"] for i in keys))
        for j in rx:
            r = by_id[j]
            require(set(r["left"]) & set(keys) and set(r["right"]) & set(keys))
            used[j] = r
        for i in keys:
            constraints.append({j: by_id[j]["right"].count(i)-by_id[j]["left"].count(i) for j in rx})
    kinetic = task == "cac"
    variables = [i for i in species if not species[i]["fixed"]] if kinetic else list(used)
    names = {key: f"v{i}" for i,key in enumerate(variables)}
    code = ["(set-option :timeout 8000)"]
    for key,v in names.items():
        code += [f"(declare-const {v} Int)",
                 f"(assert (and (>= {v} {1 if kinetic else neg(bound)}) (<= {v} {bound}) (distinct {v} 0)))"]
    def rate(value):
        q = exact(value)
        return f"(/ {q.numerator}.0 {q.denominator}.0)"
    def term(r, side, k):
        factors = [rate(r[k])] + [names[i] if i in names else rate(species[i]["initial"]) for i in r[side]]
        return "(* 1 " + " ".join(factors) + ")"
    flows = {}
    for key,r in used.items():
        if kinetic:
            flows[key] = f"(- {term(r,'left','rate')} {term(r,'right','reverse')})"
            code.append(f"(assert (distinct {flows[key]} 0))")
        else:
            flows[key] = names[key]
            if not exact(r["reverse"]):
                code.append(f"(assert (> {names[key]} 0))")
            if not exact(r["rate"]):
                code.append(f"(assert (< {names[key]} 0))")
    for row in constraints:
        terms = " ".join(f"(* {neg(-v) if v<0 else v} {flows[j]})" for j,v in row.items())
        code.append(f"(assert (> (+ 0 {terms}) 0))")
    code.append("(check-sat)")
    result = {"provider":"z3","task":task,"bound":bound,"status":"unknown","supports":supports,
              "domain":"integer concentrations in µM" if kinetic else "signed integer flows"}
    with tempfile.TemporaryDirectory() as folder:
        first = solve("z3",["-in"],folder,"\n".join(code)+"\n")
        if first and first.strip() == "unsat":
            result["status"]="provenUnsatUnderBounds"
            return result
        if not first or first.strip() != "sat":
            return result
        code.append("(get-value ("+" ".join(names.values())+"))")
        answer = solve("z3",["-in"],folder,"\n".join(code)+"\n")
    if not answer or not answer.startswith("sat"):
        return result
    raw = {name:int(value.replace("(","").replace(")","").replace(" ",""))
           for name,value in re.findall(r"\((v\d+) (\(- \d+\)|\d+)\)",answer)}
    if raw.keys()!=set(names.values()):
        return result
    values = {k:raw[v] for k,v in names.items()}
    require(all(v!=0 and abs(v)<=bound and (not kinetic or v>0) for v in values.values()))
    def evaluate(r,side,k):
        value=exact(r[k])
        for i in r[side]:
            value*=values[i] if i in values else exact(species[i]["initial"])
        return value
    checked = {}
    for j,r in used.items():
        f = evaluate(r,"left","rate")-evaluate(r,"right","reverse") if kinetic else values[j]
        require(f and exact(r["rate" if f>0 else "reverse"]))
        checked[j]=f
    margins=[sum(checked[j]*v for j,v in row.items()) for row in constraints]
    require(min(margins)>0)
    result.update(status="witnessFound",witness=values,minimumProduction=str(min(margins)))
    return result


def neg(n):
    return f"(- {n})"


def main(data):
    require(len(data)<=1048576)
    p=json.loads(data,parse_float=Decimal)
    if p["kind"]=="polynomial":
        return polynomial(p["spec"])
    return z3(p["spec"],p["kind"],p["supports"],p.get("bound",10))


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.stdin.buffer.read(1048577)),allow_nan=False))
    except (ArithmeticError, KeyError, TypeError, ValueError, RecursionError, OSError):
        print(json.dumps({"status":"unsupported","reason":"Check solver scope and input format"}))
