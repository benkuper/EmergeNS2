use num_rational::BigRational;
use num_traits::{One, Signed, Zero};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Member {
    Excluded,
    Optional,
    Required,
}

pub fn species_sets<'a>(
    group: &'a [usize],
    predecessors: &'a [Vec<usize>],
    size: usize,
) -> impl Iterator<Item = Vec<usize>> + 'a {
    use Member::{Excluded, Optional, Required};
    let mut initial = vec![Excluded; predecessors.len()];
    for &i in group {
        initial[i] = Optional;
    }
    let mut pending = vec![initial];
    std::iter::from_fn(move || {
        'candidate: while let Some(mut membership) = pending.pop() {
            // Every included species needs a producing reaction with at least
            // one internal species on its reactant side in the chosen direction.
            loop {
                let mut changed = false;
                for &i in group.iter() {
                    if membership[i] == Excluded {
                        continue;
                    }
                    let mut inputs = predecessors[i]
                        .iter()
                        .copied()
                        .filter(|&j| membership[j] != Excluded);
                    match (membership[i], inputs.next(), inputs.next()) {
                        (Required, None, _) => continue 'candidate,
                        (Optional, None, _) => {
                            membership[i] = Excluded;
                            changed = true;
                        }
                        (Required, Some(j), None) if membership[j] == Optional => {
                            membership[j] = Required;
                            changed = true;
                        }
                        _ => {}
                    }
                }
                let required = group.iter().filter(|&&i| membership[i] == Required).count();
                let allowed = group.iter().filter(|&&i| membership[i] != Excluded).count();
                if required > size || allowed < size {
                    continue 'candidate;
                }
                if !changed {
                    if allowed == size {
                        return Some(
                            group
                                .iter()
                                .copied()
                                .filter(|&i| membership[i] != Excluded)
                                .collect(),
                        );
                    }
                    if required == size {
                        let selected: Vec<_> = group
                            .iter()
                            .copied()
                            .filter(|&i| membership[i] == Required)
                            .collect();
                        if selected
                            .iter()
                            .all(|&i| predecessors[i].iter().any(|&j| membership[j] == Required))
                        {
                            return Some(selected);
                        }
                        continue 'candidate;
                    }
                    break;
                }
            }
            let i = *group
                .iter()
                .find(|&&i| membership[i] == Optional)
                .expect("an undecided species");
            let mut without = membership.clone();
            without[i] = Excluded;
            pending.push(without);
            membership[i] = Required;
            pending.push(membership);
        }
        None
    })
}

// Feasibility of S v > 0 is equivalent to S v >= 1 by scaling. Each column
// is one allowed direction, with a nonnegative variable for its magnitude.
pub fn feasible(columns: &[Vec<i32>], rows: usize) -> Option<Vec<BigRational>> {
    let count = columns.len();
    if (0..rows).any(|i| columns.iter().all(|column| column[i] <= 0)) {
        return None;
    }

    // Phase I simplex for -S v <= -1. Add slack variables as the initial
    // basis and one artificial variable to make the initial point feasible.
    // All pivots use exact rationals. Bland's rule prevents cycling.
    let artificial = count + rows;
    let rhs = count + 1;
    let mut basic: Vec<_> = (count..count + rows).collect();
    let mut nonbasic: Vec<_> = (0..count).chain([artificial]).collect();
    let mut table = vec![vec![BigRational::zero(); rhs + 1]; rows + 1];
    for (i, row) in table[..rows].iter_mut().enumerate() {
        for (j, column) in columns.iter().enumerate() {
            row[j] = BigRational::from_integer((-column[i]).into());
        }
        row[count] = -BigRational::one();
        row[rhs] = -BigRational::one();
    }
    table[rows][count] = BigRational::one();
    let mut leaving = 0;
    let mut entering = count;
    loop {
        let pivot = table[leaving][entering].clone();
        let pivot_row = table[leaving].clone();
        for (i, row) in table.iter_mut().enumerate() {
            if i == leaving || row[entering].is_zero() {
                continue;
            }
            let factor = &row[entering] / &pivot;
            for (j, term) in pivot_row.iter().enumerate() {
                if j != entering && !term.is_zero() {
                    row[j] -= term * &factor;
                }
            }
            row[entering] = -factor;
        }
        for (j, cell) in table[leaving].iter_mut().enumerate() {
            if j == entering {
                *cell = pivot.recip();
            } else {
                *cell /= &pivot;
            }
        }
        std::mem::swap(&mut basic[leaving], &mut nonbasic[entering]);

        let Some(next) = (0..rhs)
            .filter(|&j| nonbasic[j] != artificial && table[rows][j].is_negative())
            .min_by_key(|&j| nonbasic[j])
        else {
            break;
        };
        entering = next;
        leaving = (0..rows)
            .filter(|&i| table[i][entering].is_positive())
            .min_by(|&a, &b| {
                (&table[a][rhs] / &table[a][entering])
                    .cmp(&(&table[b][rhs] / &table[b][entering]))
                    .then_with(|| basic[a].cmp(&basic[b]))
            })
            .expect("the phase I objective is bounded by zero");
    }
    if !table[rows][rhs].is_zero() {
        return None;
    }
    let mut flow = vec![BigRational::zero(); count];
    for (i, &variable) in basic.iter().enumerate() {
        if variable < count {
            flow[variable] = table[i][rhs].clone();
        }
    }
    Some(flow)
}
