# Dynamics · preview methods

The optional equilibrium test stops before a step if the absolute value of every dynamic derivative is at most the specified tolerance in µM/s. It only applies to autonomous Euler runs. The input digest covers the normalized Rust RunSpec in serialized field order, excluding label text and revision counters. Species and reaction array order is significant for numerical accumulation.

The deterministic step computes the derivative from a single snapshot. Feeds occur after the specified step and before observation. The direct SSA variant uses the step only as the base observation clock. Event times and channel indices are stored separately. Jumps exactly on a sample precede that sample. Concentration times 6.02214076e17 times volume in litres gives the rounded starting count. Propensity is k times that scale times a product of remaining counts divided by scale, subtracting earlier occurrences of each reactant. Scheduled feeds and spatial SSA are unsupported. The limit is 100,000 events. A checkpoint keeps the pending jump and SplitMix64 state. Pause a single local run to save it to IndexedDB. On restore the engine checks the checkpoint clock, event indices, sample shape and the recipe digest. It rebuilds compiled channels, propensity buffers and pending feeds from the recipe. A pending stochastic jump and the RNG state survive the restore. Use Restore last pause on the same engine build.

Noise applies an independent mean-one lognormal multiplier exp(0.1 √dt Z − 0.005 dt) after each Euler update of a dynamic species. Z is a standard normal from Box–Muller. Zero remains zero without input. Negative drift steps fail. This describes environmental noise and allows mass fluctuation.

For decay from 2 µM over one second with 20 initial molecules the exact survival probability is exp(−1). The mean is twice that and variance is 0.2 p(1−p). For step 0.01 the noise mean is m=2×0.99^100 and variance m²(exp(0.01)−1). The fixture uses 2048 seeds, four standard errors for the mean and absolute variance bands 0.006 and 0.001 respectively.

The grid expands each patch into a distinct set of species. Undirected nearest-neighbor flow k(Cb−Ca) is divided by each receiving volume with opposing signs. Closed boundaries have no outside neighbors. Each endpoint must be dynamic and have the same finite positive volume across its incident edges. Self-edges are invalid. The explicit stability condition is dt Σk/V ≤ 1 at each patch. Rates inside a patch remain local. The UI offers a two-by-two grid and playback of its first species.

The block ABI passes at most 10,000 f64 values to an isolated worker with no imports, a declared memory maximum of 64 pages and a one-second timeout. The module exports memory, buffer() returning a byte offset, and analyze(count) returning one finite f64. See extensions/mean/lib.rs. Limit use to trusted modules until review.

## Euler sweeps

Open **Studies → Initial conditions → Euler sweep** in the standalone app or browser. Choose a starting species and run up to 1,024 evenly spaced initial concentrations. The plot displays the final concentration of the selected output species. Export the JSON to save the run recipe, all endpoints, and the compute backend and precision.

Sweeps use Euler without feeds, diffusion or equilibrium stopping. The default CPU provider uses up to four Wasm workers and f64 arithmetic. **WebGPU · f32 preview** runs the trajectories in parallel on a compatible GPU for models with up to 64 species. If WebGPU is unavailable or rejects the run, the workbench retries on the CPU and reports the reason with the results. Use the CPU setting for f64 reference results.
