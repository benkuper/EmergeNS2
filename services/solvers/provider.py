"""Offline operator providers. All solver source is constructed from checked data."""
from decimal import Decimal
from fractions import Fraction
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time


def require(ok, message="Unsupported input"):
    if not ok:
        raise ValueError(message)


def exact(value):
    require(type(value) in (int, Decimal, str) and len(str(value)) <= 64)
    d = Decimal(value)
    require(d.is_finite() and d >= 0 and abs(d.as_tuple().exponent) <= 64)
    return Fraction(d)


def check(s, *, structural_pac=False):
    m = s["model"]
    require(s["version"] == 1 and m["unit"] == "µM")
    require(structural_pac or not (m.get("pulses") or m.get("exchanges")),
            "Only autonomous single-patch mass action")
    species_max, reactions_max = (1000, 10000) if structural_pac else (64, 128)
    require(0 < len(m["species"]) <= species_max and len(m["reactions"]) <= reactions_max)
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


def solver_program(name):
    folder = os.environ.get("LAB_SOLVER_BIN")
    if folder:
        return str(Path(folder, name + (".exe" if os.name == "nt" else "")))
    return name


def solve(program, args, folder, data=None, timeout=10):
    try:
        process = subprocess.run([solver_program(program), *args], input=data, text=True, cwd=folder,
                                 capture_output=True, timeout=timeout)
        return process.stdout if process.returncode == 0 else None
    except (subprocess.TimeoutExpired, OSError):
        return None


def compatibility(rows):
    """Select independent production rows and a basis for conserved amounts."""
    # The same operations on the identity give each dependent row's relation
    # to the pivots, including rows for species without active channels.
    pivots, independent, laws = {}, [], []
    for i, original in enumerate(rows):
        v = list(map(Fraction, original))
        weights = [Fraction(int(i == j)) for j in range(len(rows))]
        for column, (row, combination) in pivots.items():
            factor = v[column]
            v = [a - factor*b for a, b in zip(v, row)]
            weights = [a - factor*b for a, b in zip(weights, combination)]
        index = next((j for j, a in enumerate(v) if a), None)
        if index is None:
            laws.append(weights)
        else:
            independent.append(i)
            scale = v[index]
            pivots[index] = ([a/scale for a in v], [a/scale for a in weights])
    return independent, laws


def equation(poly):
    import math
    denom = math.lcm(*(c.denominator for c in poly.values()))
    terms = []
    for powers, c in sorted(poly.items()):
        if c:
            factors = [str(int(c * denom))]
            factors.extend(f"x{i}^{n}" for i, n in enumerate(powers) if n)
            terms.append("*".join(factors))
    require(terms, "Identically zero production row after reduction")
    return "+".join(terms).replace("+-", "-")


def intervals(data, dimension):
    """Parse only msolve's complete real interval vectors. Never mix roots."""
    number = r"-?\d+(?:\s*/\s*\d+(?:\^\d+)?)?"
    def ratio(text):
        p, _, q = text.partition("/")
        den, _, power = q.partition("^")
        require(not power or (den.strip() == "2" and int(power) <= 8192))
        return Fraction(int(p), int(den or 1) ** int(power or 1))

    # Substitute a JSON index for each rational, preserving the nested shape.
    tokens = []
    def substitute(match):
        tokens.append(match[0])
        return str(len(tokens) - 1)
    raw = re.fullmatch(r"\s*\[0,\s*\[1,\s*(\[.*\])\s*\]\s*\]\s*:\s*", data, re.S)
    if not raw:
        return None
    vectors = json.loads(re.sub(number, substitute, raw[1]))
    require(isinstance(vectors, list) and len(vectors) <= 10000)
    parsed = []
    for vector in vectors:
        require(isinstance(vector, list) and len(vector) == dimension)
        bounds, point = [], []
        for pair in vector:
            require(isinstance(pair, list) and len(pair) == 2 and
                    all(type(i) is int and 0 <= i < len(tokens) for i in pair))
            left, right = (tokens[i] for i in pair)
            lo, hi = ratio(left), ratio(right)
            require(lo <= hi)
            bounds.append([left, right])
            point.append((lo + hi) / 2)
        parsed.append((bounds, point))
    return parsed


def polynomial(spec):
    import math
    from collections import defaultdict
    species, reactions = check(spec)
    keys = [k for k, s in species.items() if not s["fixed"]]
    n = len(keys)
    require(n, "msolve requires at least one dynamic species")
    initial = [exact(species[k]["initial"]) for k in keys]
    zero = (0,) * n
    unit = [tuple(int(i == j) for j in range(n)) for i in range(n)]
    polynomials = [defaultdict(Fraction) for _ in keys]
    rows = [[] for _ in keys]

    for i, k in enumerate(keys):
        source, sink = exact(species[k]["source"]), exact(species[k]["sink"])
        polynomials[i][zero] += source
        polynomials[i][unit[i]] -= sink
        if source or sink:
            for j in range(n):
                rows[j].append(int(i == j))
    for r in reactions:
        net = [r["right"].count(k) - r["left"].count(k) for k in keys]
        for side, rate, sign in (("left", "rate", 1), ("right", "reverse", -1)):
            k = exact(r[rate]) * math.prod(
                exact(species[i]["initial"]) for i in r[side] if species[i]["fixed"])
            if not k:
                continue
            powers = tuple(r[side].count(i) for i in keys)
            for i, change in enumerate(net):
                polynomials[i][powers] += sign * change * k
                rows[i].append(sign * change)

    independent, laws = compatibility(rows)
    require(independent, "No active dynamics")
    equations = [equation(polynomials[i]) for i in independent]
    for law in laws:
        constant = -sum(w*a for w, a in zip(law, initial))
        equations.append(equation({zero: constant, **dict(zip(unit, law))}))

    result = {"provider": "msolve", "variables": keys, "equations": equations,
              "conservationLaws": len(laws), "status": "unknown",
              "complete": False, "roots": [], "rejected": 0}
    if n == 1:
        result.update(variable=keys[0], polynomial=equations[0])
    names = ",".join("x" + str(i) for i in range(n))
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "input").write_text(names + "\n0\n" + ",\n".join(equations) + "\n")
        if solve("msolve", ["-f", "input", "-o", "output"], folder) is None:
            result["reason"] = "Timeout or solver failure"
            return result
        output = Path(folder, "output")
        if not output.is_file() or output.stat().st_size > 8388608:
            return result
        try:
            vectors = intervals(output.read_text(), n)
        except (ValueError, ArithmeticError, RecursionError):
            vectors = None
    if vectors is None:
        result["reason"] = "No supported finite interval representation"
        return result

    # Check every original differential equation, including discarded rows,
    # and every conservation constraint at the actual returned f64 point.
    for bounds, point in vectors:
        try:
            reported = list(map(float, point))
            require(all(x >= 0 for x in point) and all(map(math.isfinite, reported)))
            values = {k: exact(a["initial"]) for k, a in species.items()}
            values.update(zip(keys, map(Fraction.from_float, reported)))
            def flux(r, side, rate):
                return exact(r[rate]) * math.prod(values[i] for i in r[side])
            rates = [flux(r, "left", "rate") - flux(r, "right", "reverse") for r in reactions]
            errors = []
            for k in keys:
                drift = exact(species[k]["source"]) - exact(species[k]["sink"]) * values[k]
                drift += sum((r["right"].count(k)-r["left"].count(k))*rate
                             for r, rate in zip(reactions, rates))
                errors.append(abs(drift))
            conservation = max((abs(sum(w*(values[k]-x) for w,k,x in zip(law,keys,initial)))
                                for law in laws), default=Fraction(0))
            require(max(max(errors),conservation) <= Fraction(1,10**9))
        except (ValueError, ArithmeticError):
            result["rejected"] += 1
            continue
        result["roots"].append({"interval": bounds[0] if n == 1 else bounds,
                                "point": reported[0] if n == 1 else reported,
                                "residual": float(max(errors)),
                                "conservationError": float(conservation)})
    if result["roots"]:
        result["status"] = "witnessFound"
    else:
        result["status"] = "noWitnessWithinBudget"
    return result


def query(code, names, deadline):
    """Treat solver errors, malformed models and timeouts as unknown."""
    with tempfile.TemporaryDirectory() as folder:
        def run(extra=""):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            return solve("z3", ["-in"], folder,
                         "\n".join(code) + "\n(check-sat)\n" + extra,
                         timeout=remaining)
        first = run()
        if first and first.strip() == "unsat":
            return "unsat", {}
        if not first or first.strip() != "sat":
            return "unknown", {}
        answer = run("(get-value (" + " ".join(names) + "))\n")
    item = r"\((v\d+)\s+(\(-\s+\d+\)|\d+)\)"
    if not answer or not re.fullmatch(r"sat\s+\(\s*(?:" + item + r"\s*)+\)\s*", answer):
        return "unknown", {}
    pairs = re.findall(item, answer)
    raw = {name: int(re.sub(r"[()\s]", "", value)) for name, value in pairs}
    if raw.keys() != set(names) or len(pairs) != len(raw):
        return "unknown", {}
    return "sat", raw


def discover(spec, bound=None, size=None, limit=None):
    """Enumerate minimal PACs with optional bounds on flux, support and results."""
    species, reactions = check(spec, structural_pac=True)
    require(bound is None or type(bound) is int and bound >= 1)
    require(size is None or type(size) is int and size >= 2)
    require(limit is None or type(limit) is int and limit >= 1)
    deadline = time.monotonic() + 10
    keys = [k for k in species if not species[k]["fixed"]]
    flags = {k: f"v{i}" for i, k in enumerate(keys)}
    flows = {r["id"]: f"v{i+len(keys)}" for i, r in enumerate(reactions)}
    names = [*flags.values(), *flows.values()]
    code = ["(set-option :timeout 8000)"]
    for v in names:
        code.append(f"(declare-const {v} Int)")
    for v in flags.values():
        code.append(f"(assert (and (>= {v} 0) (<= {v} 1)))")
    for r in reactions:
        v = flows[r["id"]]
        if not exact(r["reverse"]):
            code.append(f"(assert (>= {v} 0))")
        elif bound is not None:
            code.append(f"(assert (>= {v} {neg(bound)}))")
        if not exact(r["rate"]):
            code.append(f"(assert (<= {v} 0))")
        elif bound is not None:
            code.append(f"(assert (<= {v} {bound}))")
        for side in ("left", "right"):
            members = " ".join(flags[k] for k in r[side] if k in flags)
            code.append(f"(assert (=> (distinct {v} 0) (> (+ 0 {members}) 0)))")
    for k, v in flags.items():
        terms = []
        for r in reactions:
            c = r["right"].count(k) - r["left"].count(k)
            if c:
                terms.append(f"(* {neg(-c) if c < 0 else c} {flows[r['id']]})")
        code.append(f"(assert (=> (= {v} 1) (> (+ 0 {' '.join(terms)}) 0)))")
    count = " ".join([*flags.values(), *(f"(ite (= {v} 0) 0 1)" for v in flows.values())])
    code.append(f"(assert (> (+ 0 {' '.join(flags.values())}) 0))")
    out = {"provider": "z3", "task": "discover", "bound": bound, "maxSize": size,
           "limit": limit, "status": "unknown", "completeUnderBounds": False, "cores": []}
    # With all smaller cardinalities exhausted, each new unblocked witness
    # is minimal by inclusion in the selected integer domain.
    upper_size = len(names) if size is None else min(size, len(names))
    for total in range(2, upper_size + 1) if keys and reactions else ():
        while True:
            status, values = query(code + [f"(assert (= (+ {count}) {total}))"], names, deadline)
            if status == "unsat":
                break
            if status != "sat":
                out["stop"] = "inconclusive"
                return out
            internal = [k for k, v in flags.items() if values[v]]
            active = [r for r in reactions if values[flows[r["id"]]]]
            witness = {r["id"]: values[flows[r["id"]]] for r in active}
            # Recheck the original model and the blocking clauses independently.
            valid = (internal and active and len(internal) + len(active) == total
                     and all(values[v] in (0, 1) for v in flags.values())
                     and (bound is None or all(abs(f) <= bound for f in witness.values())))
            for r in active:
                f = witness[r["id"]]
                valid = (valid and exact(r["rate" if f > 0 else "reverse"])
                         and all(set(internal).intersection(r[side]) for side in ("left", "right")))
            margins = [sum(witness[r["id"]] * (r["right"].count(k) - r["left"].count(k))
                           for r in active) for k in internal]
            if not valid or min(margins) <= 0 or any(
                    set(c["species"]) <= set(internal) and set(c["reactions"]) <= witness.keys()
                    for c in out["cores"]):
                out["stop"] = "invalidWitness"
                return out
            out["cores"].append({"species": internal, "reactions": list(witness),
                                 "witness": witness, "minimumProduction": min(margins)})
            out["status"] = "witnessFound"
            if limit is not None and len(out["cores"]) >= limit:
                out["stop"] = "resultLimit"
                return out
            blocked = [flags[k] for k in internal] + [flows[k] for k in witness]
            code.append("(assert (or " + " ".join(f"(= {v} 0)" for v in blocked) + "))")
    out["completeUnderBounds"] = True
    if not out["cores"]:
        out["status"] = "provenUnsatUnderBounds"
    return out


def z3(spec, task, supports, bound=None, grid_denominator=1):
    require(task in ("pac", "multi-pac", "cac") and supports)
    kinetic = task == "cac"
    species, reactions = check(spec, structural_pac=not kinetic)
    require(type(grid_denominator) is int and 1 <= grid_denominator <= 100)
    require(kinetic or grid_denominator == 1, "Concentration grid is only supported for CAC")
    if kinetic:
        require(type(bound) is int and 1 <= bound <= 100 and len(supports) <= 16)
    else:
        require(bound is None or type(bound) is int and bound >= 1)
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
    upper = bound * grid_denominator if kinetic else bound
    variables = [i for i in species if not species[i]["fixed"]] if kinetic else list(used)
    names = {key: f"v{i}" for i,key in enumerate(variables)}
    code = ["(set-option :timeout 8000)"]
    for v in names.values():
        code += [f"(declare-const {v} Int)", f"(assert (distinct {v} 0))"]
        if upper is not None:
            lower = 1 if kinetic else neg(bound)
            code.append(f"(assert (and (>= {v} {lower}) (<= {v} {upper})))")
    def rate(value):
        q = exact(value)
        return f"(/ {q.numerator}.0 {q.denominator}.0)"
    def term(r, side, k):
        factors = [rate(r[k])]
        for species_id in r[side]:
            if species_id not in names:
                factors.append(rate(species[species_id]["initial"]))
            elif grid_denominator == 1:
                factors.append(names[species_id])
            else:
                factors.append(f"(/ (to_real {names[species_id]}) {grid_denominator}.0)")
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
    result = {"provider":"z3","task":task,"bound":bound,"status":"unknown","supports":supports,
              "domain":"positive concentration grid in µM" if kinetic else "signed integer flows"}
    if kinetic:
        result["gridDenominator"] = grid_denominator
    status, raw = query(code, list(names.values()), time.monotonic() + 10)
    if status == "unsat":
        result["status"] = "provenUnsatUnderBounds"
    if status != "sat":
        return result

    values = {k:raw[v] for k,v in names.items()}
    require(all(v != 0 and (upper is None or abs(v) <= upper) and (not kinetic or v > 0)
                for v in values.values()))
    if kinetic:
        values = {key: Fraction(v, grid_denominator) for key, v in values.items()}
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
    if kinetic:
        result["exactWitness"] = {key: str(v) for key, v in values.items()}
        result["netFluxes"] = {key: str(v) for key, v in checked.items()}
        values = {key: int(v) if v.denominator == 1 else float(v) for key, v in values.items()}
    else:
        values = {key: v if abs(v) <= (2**53 - 1) else str(v) for key, v in values.items()}
    result.update(status="witnessFound",witness=values,minimumProduction=str(min(margins)))
    return result


def neg(n):
    return f"(- {n})"


def main(data):
    require(len(data)<=1048576)
    p=json.loads(data,parse_float=Decimal)
    if p["kind"] == "discover":
        return discover(p["spec"], p.get("bound"), p.get("maxSize"), p.get("limit"))
    if p["kind"]=="polynomial":
        return polynomial(p["spec"])
    default_bound = 10 if p["kind"] == "cac" else None
    return z3(p["spec"],p["kind"],p["supports"],p.get("bound",default_bound),p.get("gridDenominator",1))


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.stdin.buffer.read(1048577)),allow_nan=False))
    except (ArithmeticError, KeyError, TypeError, ValueError, RecursionError, OSError):
        print(json.dumps({"status":"unsupported","reason":"Check solver scope and input format"}))
