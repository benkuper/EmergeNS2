use model::{Channel, RunSpec};
use nalgebra::{DMatrix, DVector};

struct Term<'a> {
    channel: &'a Channel,
    net: Vec<(usize, f64)>,
}

/// Jacobian of the autonomous single-patch mass-action drift.
/// Each occurrence of a reactant contributes one product-rule term.
pub(crate) struct Jacobian<'a> {
    spec: &'a RunSpec,
    terms: Vec<Term<'a>>,
}

impl<'a> Jacobian<'a> {
    pub(crate) fn new(spec: &'a RunSpec, channels: &'a [Channel]) -> Self {
        let terms = channels
            .iter()
            .filter(|channel| channel.rate != 0. && !channel.left.is_empty())
            .filter_map(|channel| {
                let mut net = vec![0i32; spec.model.species.len()];
                for &index in &channel.left {
                    net[index] -= 1;
                }
                for &index in &channel.right {
                    net[index] += 1;
                }
                let net: Vec<_> = net
                    .into_iter()
                    .enumerate()
                    .filter(|&(index, count)| count != 0 && !spec.model.species[index].fixed)
                    .map(|(index, count)| (index, f64::from(count)))
                    .collect();
                (!net.is_empty()).then_some(Term { channel, net })
            })
            .collect();
        Self { spec, terms }
    }

    pub(crate) fn at(&self, x: &DVector<f64>) -> DMatrix<f64> {
        let mut matrix = DMatrix::zeros(x.len(), x.len());
        for (index, species) in self.spec.model.species.iter().enumerate() {
            if !species.fixed {
                matrix[(index, index)] = -species.sink;
            }
        }
        for Term { channel, net } in &self.terms {
            for (position, &column) in channel.left.iter().enumerate() {
                let slope = channel
                    .left
                    .iter()
                    .enumerate()
                    .filter(|&(k, _)| k != position)
                    .fold(channel.rate, |value, (_, &other)| value * x[other]);
                for &(row, coefficient) in net {
                    matrix[(row, column)] += coefficient * slope;
                }
            }
        }
        matrix
    }
}
