# Scientific conventions · draft 1

Reviewer requested for all rows — Denis Kuperberg, domain maintainer. No scientific approval is implied. Preserve this draft with fixture changes.

| Workflow | Interpretation | Exclusions and evidence required |
|---|---|---|
| Model | Concentration in µM, time in seconds, volume in litres. Rate units µM^(1−order)/s. Each repeated ID contributes one factor. Reverse flux is a separate channel. | No implicit unit conversion. Fixed species exchange with a reservoir. Source is µM/s and sink is first-order. |
| Generation | Reproduce an ordered network from generator version and decimal seed. | No assertion of uniform sampling. |
| Dynamics | Euler uses a shortened final step and records the horizon once. Retry an Euler update that would produce a negative concentration by subdividing the interval, with a fixed retry limit. Exponential decay 2 exp(−t) through 2 s at step 0.001 requires max error <0.0004 and halving error ratio <0.51. | No coupled stochastic methods. Count scale = volume × 6.02214076e17 per µM. Falling factorials for repeated substrates. |
| Comparison | Observe at every N steps including t=0. Threshold means first recorded sample ≥ level. | No interpolated crossings. Compare native and Wasm at identical inputs. |
| Space | Closed nearest-neighbor exchange proportional to concentration difference with equal opposing amounts. | Require positive volumes, explicit stability and conservation tests. No spatial SSA. |
| Autocatalysis | Candidate directions must consume and produce internal species and yield strictly positive net internal production. Test strict sub-supports. CAC additionally requires kinetic consistency. | A budget exhaustion never demonstrates infeasibility. Confirm minimality and activity with reviewer. |
| Steady states | Check residuals in original equations and classify real parts on the stoichiometric subspace. | Numerical searches cannot establish completeness. |
| Studies | First recorded exit from declared basin with right censoring at horizon. NEP requires fixed endpoints and convergence evidence. | No interpolated exits or claim of global optimum. Independent review outstanding. |
| Extensions | Observers consume samples. Changes are explicit transactions. | Unknown kinetic effects block simulation. |
| Automation | Freeze input and method with each result. | No equivalence across versions without fixture comparisons. |
