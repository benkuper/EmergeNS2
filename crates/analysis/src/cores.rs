use crate::core_flows::{feasible, species_sets};
use model::RunSpec;
use num_rational::BigRational;
use num_traits::{Signed, ToPrimitive, Zero};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

type Samples<'a> = (&'a [f64], &'a [Vec<f64>]);

pub enum Search<'a> {
    Pac,
    Study,
    Recorded(Samples<'a>),
}

struct Reaction {
    left: Vec<usize>,
    right: Vec<usize>,
    net: BTreeMap<usize, i32>,
    rate: f64,
    reverse: f64,
}

impl Reaction {
    fn eligible(&self, species: &[usize]) -> bool {
        (self.rate > 0. || self.reverse > 0.)
            && [&self.left, &self.right]
                .iter()
                .all(|side| side.iter().any(|i| species.binary_search(i).is_ok()))
            && species.iter().any(|i| match self.net.get(i) {
                Some(&n) if n > 0 => self.rate > 0.,
                Some(&n) if n < 0 => self.reverse > 0.,
                _ => false,
            })
    }
}

struct Support {
    species: Vec<usize>,
    reactions: Vec<usize>,
    evidence: Value,
}

fn subset(small: &[usize], large: &[usize]) -> bool {
    small.iter().all(|i| large.binary_search(i).is_ok())
}

// Every minimal PAC is contained in a strongly connected component of this
// graph. In a source component of a witness, the reactions that produce its
// species consume an internal species from the same component. Keeping only
// those reactions can only increase production there.
fn components(reactions: &[Reaction], dynamic: &[bool]) -> (Vec<Vec<usize>>, Vec<Vec<usize>>) {
    let mut edges = vec![vec![]; dynamic.len()];
    let mut incoming = edges.clone();
    for r in reactions {
        for (&to, &net) in &r.net {
            if !dynamic[to] {
                continue;
            }
            let from = match net {
                n if n > 0 && r.rate > 0. => &r.left,
                n if n < 0 && r.reverse > 0. => &r.right,
                _ => continue,
            };
            for &i in from.iter().filter(|&&i| dynamic[i]) {
                edges[i].push(to);
                incoming[to].push(i);
            }
        }
    }
    for inputs in &mut incoming {
        inputs.sort_unstable();
        inputs.dedup();
    }

    let mut visited = vec![false; dynamic.len()];
    let mut order = vec![];
    for start in 0..dynamic.len() {
        if !dynamic[start] || visited[start] {
            continue;
        }
        let mut stack = vec![(start, false)];
        while let Some((i, done)) = stack.pop() {
            if done {
                order.push(i);
            } else if !std::mem::replace(&mut visited[i], true) {
                stack.push((i, true));
                stack.extend(edges[i].iter().map(|&j| (j, false)));
            }
        }
    }

    visited.fill(false);
    let mut groups = vec![];
    for start in order.into_iter().rev() {
        if visited[start] {
            continue;
        }
        let mut group = vec![];
        let mut stack = vec![start];
        while let Some(i) = stack.pop() {
            if !std::mem::replace(&mut visited[i], true) {
                group.push(i);
                stack.extend(incoming[i].iter().copied());
            }
        }
        group.sort_unstable();
        groups.push(group);
    }
    groups.sort_unstable();
    (groups, incoming)
}

fn solve(
    reactions: &[Reaction],
    species: &[usize],
    selected: &[usize],
) -> Option<Vec<(usize, BigRational)>> {
    let mut columns = vec![];
    let mut directions = vec![];
    for &j in selected {
        let r = &reactions[j];
        for (rate, sign) in [(r.rate, 1), (r.reverse, -1)] {
            if rate > 0. {
                columns.push(
                    species
                        .iter()
                        .map(|i| sign * r.net.get(i).unwrap_or(&0))
                        .collect(),
                );
                directions.push((j, sign));
            }
        }
    }
    let magnitudes = feasible(&columns, species.len())?;
    let mut flow: BTreeMap<usize, BigRational> = BTreeMap::new();
    for ((j, sign), v) in directions.into_iter().zip(magnitudes) {
        if sign == 1 {
            *flow.entry(j).or_insert_with(BigRational::zero) += v;
        } else {
            *flow.entry(j).or_insert_with(BigRational::zero) -= v;
        }
    }
    Some(flow.into_iter().filter(|(_, v)| !v.is_zero()).collect())
}

fn approximate(value: &BigRational) -> f64 {
    let magnitude = value
        .abs()
        .to_f64()
        .unwrap_or(f64::MAX)
        .clamp(f64::from_bits(1), f64::MAX);
    if value.is_negative() {
        -magnitude
    } else {
        magnitude
    }
}

fn core_evidence(
    s: &RunSpec,
    reactions: &[Reaction],
    species: &[usize],
    channels: &[usize],
    flow: &[(usize, BigRational)],
    mode: &Search<'_>,
    samples: Option<Samples<'_>>,
) -> Result<Value, String> {
    let m = &s.model;
    let exact_margin = species
        .iter()
        .map(|i| {
            flow.iter()
                .map(|(j, v)| {
                    v * BigRational::from_integer((*reactions[*j].net.get(i).unwrap_or(&0)).into())
                })
                .sum::<BigRational>()
        })
        .min()
        .filter(|margin| margin.is_positive())
        .ok_or("PAC flux verification failed")?;
    let kinetic_at = |x: &[f64]| {
        channels
            .iter()
            .map(|&j| {
                let r = &reactions[j];
                let rate = |side: &[usize], k| side.iter().fold(k, |v, &i| v * x[i]);
                rate(&r.left, r.rate) - rate(&r.right, r.reverse)
            })
            .collect::<Vec<_>>()
    };
    let score = |flux: &[f64]| {
        species
            .iter()
            .map(|i| {
                channels
                    .iter()
                    .zip(flux)
                    .map(|(&j, v)| f64::from(*reactions[j].net.get(i).unwrap_or(&0)) * v)
                    .sum::<f64>()
            })
            .fold(f64::INFINITY, f64::min)
    };
    let mut witness = Value::Null;
    if matches!(mode, Search::Study) {
        for trial in 0..128 {
            let x: Vec<_> = m
                .species
                .iter()
                .enumerate()
                .map(|(i, a)| {
                    if trial == 0 || a.fixed {
                        a.initial
                    } else {
                        2f64.powi(((trial * (i + 3) + i * i + trial * trial) % 17) as i32 - 8)
                    }
                })
                .collect();
            let v = kinetic_at(&x);
            if x.iter().all(|&a| a > 0.) && v.iter().all(|a| a.is_finite()) && score(&v) > 1e-9 {
                witness = json!({"point": x, "flows": v, "margin": score(&v)});
                break;
            }
        }
    }
    let activity = samples.map(|(times, values)| {
        let stride = if matches!(mode, Search::Recorded(_)) {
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
                let production = score(&kinetic_at(&x));
                let activity = if matches!(mode, Search::Recorded(_)) && production.is_finite() {
                    production.max(0.)
                } else {
                    production
                };
                [t, activity]
            })
            .collect::<Vec<_>>()
    });
    Ok(json!({
        "species": species.iter().map(|&i| &m.species[i].id).collect::<Vec<_>>(),
        "reactions": channels.iter().map(|&j| &m.reactions[j].id).collect::<Vec<_>>(),
        "flows": flow.iter().map(|(_, v)| approximate(v)).collect::<Vec<_>>(),
        "exactFlows": flow.iter().map(|(_, v)| v.to_string()).collect::<Vec<_>>(),
        "margin": approximate(&exact_margin), "exactMargin": exact_margin.to_string(),
        "cacStatus": if witness.is_null() { "noWitnessWithinBudget" } else { "witnessFound" },
        "kinetic": witness, "activity": activity,
    }))
}

pub fn search(
    s: &RunSpec,
    mode: Search<'_>,
    mut on_core: impl FnMut(&Value) -> Result<(), String>,
) -> Result<Value, String> {
    let m = &s.model;
    let ids: BTreeMap<_, _> = m
        .species
        .iter()
        .enumerate()
        .map(|(i, a)| (&a.id, i))
        .collect();
    let reactions: Vec<_> = m
        .reactions
        .iter()
        .map(|r| {
            let left: Vec<_> = r.left.iter().map(|id| ids[id]).collect();
            let right: Vec<_> = r.right.iter().map(|id| ids[id]).collect();
            let mut net = BTreeMap::new();
            for &i in &left {
                *net.entry(i).or_default() -= 1;
            }
            for &i in &right {
                *net.entry(i).or_default() += 1;
            }
            Reaction {
                left,
                right,
                net,
                rate: r.rate,
                reverse: r.reverse,
            }
        })
        .collect();
    let dynamic: Vec<_> = m.species.iter().map(|a| !a.fixed).collect();
    let mut found: Vec<Support> = vec![];
    let run = if matches!(mode, Search::Study) && s.duration / s.step <= 500000. {
        engine::simulate(s.clone(), "analysis").ok()
    } else {
        None
    };
    let samples = match mode {
        Search::Recorded(samples) => Some(samples),
        _ => run
            .as_ref()
            .map(|out| (out.t.as_slice(), out.values.as_slice())),
    };

    let (groups, predecessors) = components(&reactions, &dynamic);
    for group in groups {
        let group_reactions: Vec<_> = reactions
            .iter()
            .enumerate()
            .filter_map(|(j, r)| r.eligible(&group).then_some(j))
            .collect();
        if group_reactions.is_empty() {
            continue;
        }
        for n in 1..=group.len() {
            for species in species_sets(&group, &predecessors, n) {
                let eligible: Vec<_> = group_reactions
                    .iter()
                    .copied()
                    .filter(|&j| reactions[j].eligible(&species))
                    .collect();
                let mut pending = vec![eligible];
                let mut visited = HashSet::new();
                while let Some(selected) = pending.pop() {
                    if selected.is_empty() || !visited.insert(selected.clone()) {
                        continue;
                    }
                    let known = found.iter().find(|core| {
                        subset(&core.species, &species) && subset(&core.reactions, &selected)
                    });
                    let exclusion = if let Some(core) = known {
                        core.reactions.clone()
                    } else {
                        let Some(mut flow) = solve(&reactions, &species, &selected) else {
                            continue;
                        };
                        let initial: Vec<_> = flow.iter().map(|(j, _)| *j).collect();
                        for removed in initial {
                            if flow.binary_search_by_key(&removed, |&(j, _)| j).is_err() {
                                continue;
                            }
                            let reduced: Vec<_> = flow
                                .iter()
                                .filter_map(|&(j, _)| (j != removed).then_some(j))
                                .collect();
                            if let Some(smaller) = solve(&reactions, &species, &reduced) {
                                flow = smaller;
                            }
                        }
                        let channels: Vec<_> = flow.iter().map(|(j, _)| *j).collect();
                        let evidence = core_evidence(
                            s, &reactions, &species, &channels, &flow, &mode, samples,
                        )?;
                        on_core(&evidence)?;
                        found.push(Support {
                            species: species.clone(),
                            reactions: channels.clone(),
                            evidence,
                        });
                        channels
                    };
                    // Any other minimal support omits at least one reaction in this support.
                    for removed in exclusion.into_iter().rev() {
                        pending.push(selected.iter().copied().filter(|&j| j != removed).collect());
                    }
                }
            }
        }
    }
    found.sort_by(|a, b| {
        (
            a.species.len() + a.reactions.len(),
            &a.species,
            &a.reactions,
        )
            .cmp(&(
                b.species.len() + b.reactions.len(),
                &b.species,
                &b.reactions,
            ))
    });
    Ok(
        json!({"status": if found.is_empty() { "noPac" } else { "witnessFound" },
        "complete": true, "truncated": false,
        "cores": found.into_iter().map(|core| core.evidence).collect::<Vec<_>>() }),
    )
}
