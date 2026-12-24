"""Second implementation of the reference functional for reviewer use."""
import json
from math import sqrt, sin, pi
from pathlib import Path


def optimize(n, bend):
    h = 2 / n
    x = [i/n + bend*sin(pi*i/n) for i in range(n+1)]
    x[-1] = 1.0

    def defects(path):
        return [(b-a)/h + a*(1-a) for a,b in zip(path,path[1:])]

    def action(path):
        return 0.5*h*sum(v*v for v in defects(path))

    for step in range(60):
        d = defects(x)
        l = [1-2*v-1/h for v in x]
        grad = [d[i-1]+h*l[i]*d[i] for i in range(1,n)]
        norm = sqrt(sum(v*v for v in grad))
        if norm < 1e-8:
            return x, dict(intervals=n, bend=bend, action=action(x), gradient=norm, iterations=step)
        # Tridiagonal Hessian for the interior points with both endpoints fixed.
        diag = [1/h+h*(l[i]**2-2*d[i]) for i in range(1,n)]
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
            if min(trial)>=0 and action(trial)<=action(x)+1e-15:
                x = trial
                break
        else:
            raise RuntimeError("Line search failed")
    raise RuntimeError("No convergence")


if __name__ == "__main__":
    ref = json.loads(Path("docs/review/reference.json").read_text())["evidence"]
    rows = []
    for n in (32,64,128):
        for bend in (0,-0.2,0.2):
            x,row = optimize(n,bend)
            if n==32:
                row["maxDifference"] = max(abs(a-b) for a,b in zip(x,ref["path"]))
                assert row["maxDifference"] < 1e-4
                assert abs(row["action"]-ref["history"][-1]) < 1e-6
            rows.append(row)
    print(json.dumps(rows,indent=2))
