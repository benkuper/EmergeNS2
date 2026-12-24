"""Second implementation of the reference functional for reviewer use."""
import argparse
import hashlib
import json
import platform
import subprocess
from math import isfinite, sqrt, sin, pi
from pathlib import Path


def landscape(conserved):
    if conserved:
        k = 16/3
        return (0.25, 2, lambda a: k*a*a*(1-a)-a,
                lambda a: k*(2*a-3*a*a)-1, lambda a: k*(2-6*a))
    return (1.0, 1, lambda a: a*a-a, lambda a: 2*a-1, lambda a: 2)


def optimize(n, bend, conserved=False):
    end, metric, drift, slope, curvature = landscape(conserved)
    h = 2 / n
    x = [end*(i/n + bend*sin(pi*i/n)) for i in range(n+1)]
    x[-1] = end

    def defects(path):
        return [(b-a)/h - drift(a) for a,b in zip(path,path[1:])]

    def action(path):
        return metric*0.5*h*sum(v*v for v in defects(path))

    for step in range(60):
        d = defects(x)
        l = [-slope(v)-1/h for v in x]
        grad = [d[i-1]+h*l[i]*d[i] for i in range(1,n)]
        norm = sqrt(sum(v*v for v in grad))
        if norm < 1e-8:
            return x, dict(intervals=n, bend=bend, action=action(x), gradient=sqrt(metric)*norm, iterations=step)
        # Tridiagonal Hessian for the interior points with both endpoints fixed.
        diag = [1/h+h*(l[i]**2-curvature(x[i])*d[i]) for i in range(1,n)]
        off = l[1:n-1]
        rhs = [-v for v in grad]
        for j in range(1,n-1):
            factor = off[j-1]/diag[j-1]
            diag[j] -= factor*off[j-1]
            rhs[j] -= factor*rhs[j-1]
        delta = [0.0]*(n+1)
        for j in range(n-2,-1,-1):
            delta[j+1] = (rhs[j]-l[j+1]*delta[j+2])/diag[j]
        for k in range(32):
            trial = [a + b*2**(-k) for a,b in zip(x,delta)]
            if min(trial)>=0 and (not conserved or max(trial)<=1) and action(trial)<=action(x)+1e-15:
                x = trial
                break
        else:
            raise RuntimeError("Line search failed")
    raise RuntimeError("No convergence")



def compare_cli(executable, spec, intervals, bend, path, reference, conserved):
    end, metric, drift, slope, _ = landscape(conserved)
    # Evaluate the returned Rust coordinates with the stated functional.
    command = {"kind": "path", "endpoint": [end,1-end] if conserved else end, "intervals": intervals, "bend": bend}
    process = subprocess.run([executable, json.dumps(command)], input=spec,
                             capture_output=True, check=True, timeout=30)
    native = json.loads(process.stdout)["evidence"]
    native_path = native["path"]
    if conserved:
        assert all(len(point) == 2 and point[1] >= 0 and abs(sum(point)-1) < 1e-10
                   for point in native_path)
        points = [point[0] for point in native_path]
    else:
        points = native_path
    assert native["intervals"] == intervals and native["bend"] == bend
    assert native["converged"] and len(points) == len(path)
    assert points[0] == 0 and points[-1] == end
    assert all(isfinite(x) and x >= 0 for x in points)
    h = 2 / intervals
    defects = [(b-a)/h - drift(a) for a, b in zip(points, points[1:])]
    action = metric*0.5*h*sum(v*v for v in defects)
    grad = sqrt(metric*sum((defects[i-1] - (1+h*slope(points[i]))*defects[i])**2
                             for i in range(1, intervals)))
    error = max(abs(a-b) for a,b in zip(path,points))
    assert abs(action - native["history"][-1]) < 1e-10
    assert abs(action - reference["action"]) < 1e-6
    assert abs(grad - native["residual"]) < 1e-8 and grad < 1e-6
    assert error < 1e-4
    return dict(action=action, gradient=grad, maxPointDifference=error, points=native_path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--native-cli", help="Path to a built EmergeNS CLI executable")
    parser.add_argument("--conserved", action="store_true", help="Use the closed two-species fixture")
    args = parser.parse_args()
    fixture = "fixtures/conserved-path.json" if args.conserved else "fixtures/path.json"
    spec = Path(fixture).read_bytes()
    ref = json.loads(Path("docs/review/reference.json").read_text())["evidence"]
    rows = []
    for n in (32,64,128):
        for bend in (0,-0.2,0.2):
            x,row = optimize(n,bend,args.conserved)
            if n==32 and not args.conserved:
                row["maxDifference"] = max(abs(a-b) for a,b in zip(x,ref["path"]))
                assert row["maxDifference"] < 1e-4
                assert abs(row["action"]-ref["history"][-1]) < 1e-6
            if args.native_cli:
                row["points"] = x
                row["native"] = compare_cli(args.native_cli, spec, n, bend, x, row, args.conserved)
            rows.append(row)
    report = dict(python=platform.python_version(), platform=platform.platform(),
                  fixture=fixture, fixtureSha256=hashlib.sha256(spec).hexdigest(),
                  cliSha256=hashlib.sha256(Path(args.native_cli).read_bytes()).hexdigest(),
                  cases=rows) if args.native_cli else rows
    print(json.dumps(report,indent=2))
