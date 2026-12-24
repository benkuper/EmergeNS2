use model::RunSpec;
use serde_json::{Value, json};
fn members(mask: u32, n: usize) -> Vec<usize> {
    (0..n).filter(|i| mask & (1 << i) != 0).collect()
}
type Samples<'a> = (&'a [f64], &'a [Vec<f64>]);
pub fn search(s: &RunSpec, recorded: Option<Samples<'_>>) -> Result<Value, String> {
    let m = &s.model;
    let n = m.species.len();
    let r = m.reactions.len();
    if n > 8 || r > 8 {
        return Err("Bounded core search supports up to 8 species and 8 reactions".into());
    }
    let idx = |id: &String| m.species.iter().position(|a| a.id == *id).unwrap();
    let sides: Vec<_> = m
        .reactions
        .iter()
        .map(|ch| {
            (
                ch.left.iter().map(idx).collect::<Vec<_>>(),
                ch.right.iter().map(idx).collect::<Vec<_>>(),
            )
        })
        .collect();
    let coeff = |i: usize, j: usize| {
        sides[j].1.iter().filter(|&&a| a == i).count() as f64
            - sides[j].0.iter().filter(|&&a| a == i).count() as f64
    };
    let mut supports: Vec<(u32, u32)> = vec![];
    let mut found = vec![];
    let mut tested = 0;
    let run = if recorded.is_none() && s.duration / s.step <= 500000. {
        engine::simulate(s.clone(), "analysis").ok()
    } else {
        None
    };
    let samples = recorded.or_else(|| {
        run.as_ref()
            .map(|out| (out.t.as_slice(), out.values.as_slice()))
    });
    'budget: for size in 2..=8 {
        for em in 1u32..1 << n {
            let e = members(em, n);
            if e.len() > 4 || e.iter().any(|&i| m.species[i].fixed) {
                continue;
            }
            for rm in 1u32..1 << r {
                if rm.count_ones() as usize + e.len() != size
                    || rm.count_ones() > 4
                    || supports.iter().any(|&(a, b)| a & em == a && b & rm == b)
                {
                    continue;
                }
                let js = members(rm, r);
                if js.iter().any(|&j| {
                    !sides[j].0.iter().any(|i| e.contains(i))
                        || !sides[j].1.iter().any(|i| e.contains(i))
                }) {
                    continue;
                }
                let score = |flow: &[f64]| {
                    e.iter()
                        .map(|&i| {
                            js.iter()
                                .zip(flow)
                                .map(|(&j, v)| coeff(i, j) * v)
                                .sum::<f64>()
                        })
                        .fold(f64::INFINITY, f64::min)
                };
                for mut code in 0..8u32.pow(js.len() as u32) {
                    if tested >= 200000 {
                        break 'budget;
                    }
                    tested += 1;
                    let flow: Vec<f64> = js
                        .iter()
                        .map(|_| {
                            let x = code % 8;
                            code /= 8;
                            if x < 4 { (x + 1) as f64 } else { 3. - x as f64 }
                        })
                        .collect();
                    if js.iter().zip(&flow).any(|(&j, &v)| {
                        if v > 0. {
                            m.reactions[j].rate == 0.
                        } else {
                            m.reactions[j].reverse == 0.
                        }
                    }) || score(&flow) <= 0.
                    {
                        continue;
                    }
                    let kinetic = |x: &[f64]| {
                        js.iter()
                            .map(|&j| {
                                let rate =
                                    |ids: &[usize], k: f64| ids.iter().fold(k, |v, &i| v * x[i]);
                                rate(&sides[j].0, m.reactions[j].rate)
                                    - rate(&sides[j].1, m.reactions[j].reverse)
                            })
                            .collect::<Vec<_>>()
                    };
                    let mut witness = Value::Null;
                    for trial in 0..128 {
                        let x: Vec<_> = m
                            .species
                            .iter()
                            .enumerate()
                            .map(|(i, a)| {
                                if trial == 0 || a.fixed {
                                    a.initial
                                } else {
                                    2f64.powi(
                                        ((trial * (i + 3) + i * i + trial * trial) % 17) as i32 - 8,
                                    )
                                }
                            })
                            .collect();
                        let v = kinetic(&x);
                        if x.iter().all(|&a| a > 0.)
                            && v.iter().all(|a| a.is_finite())
                            && score(&v) > 1e-9
                        {
                            witness = json!({"point":x,"flows":v,"margin":score(&v)});
                            break;
                        }
                    }
                    let activity = samples.map(|(times, values)| {
                        let stride = if recorded.is_some() {
                            1
                        } else {
                            times.len().div_ceil(256)
                        };
                        times
                            .iter()
                            .enumerate()
                            .step_by(stride)
                            .map(|(k, &t)| {
                                let x: Vec<_> = values.iter().map(|col| col[k]).collect();
                                [t, score(&kinetic(&x))]
                            })
                            .collect::<Vec<_>>()
                    });
                    supports.push((em, rm));
                    found.push(json!({"species":e.iter().map(|&i|&m.species[i].id).collect::<Vec<_>>(),"reactions":js.iter().map(|&j|&m.reactions[j].id).collect::<Vec<_>>(),"flows":flow,"margin":score(&flow),"cacStatus":if witness.is_null(){"noWitnessWithinBudget"}else{"witnessFound"},"kinetic":witness,"activity":activity}));
                    if found.len() >= 32 {
                        break 'budget;
                    }
                    break;
                }
            }
        }
    }
    Ok(
        json!({"status":if found.is_empty(){"noWitnessWithinBudget"}else{"witnessFound"},"complete":false,"supportLimit":4,"integerFlowBound":4,"budget":200000,"tested":tested,"cores":found}),
    )
}
