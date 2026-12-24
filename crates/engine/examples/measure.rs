use std::time::Instant;
fn main() {
    let specs: Vec<model::RunSpec> = serde_json::from_reader(std::io::stdin()).unwrap();
    let mut rows = vec![];
    for s in specs {
        let mut elapsed = vec![];
        let mut evidence = serde_json::Value::Null;
        for _ in 0..21 {
            let mut run = engine::Run::new(s.clone(), "native").unwrap();
            let before = Instant::now();
            while run.advance(1024).unwrap() < 1. {}
            elapsed.push(before.elapsed().as_secs_f64() * 1000.);
            evidence = serde_json::json!({"digest":run.out.digest,"events":run.out.events.len(),"samples":run.out.t.len(),"last":run.out.values.iter().map(|col|col.last().unwrap()).collect::<Vec<_>>()});
        }
        rows.push(serde_json::json!({"timings":elapsed,"evidence":evidence}))
    }
    println!("{}", serde_json::to_string(&rows).unwrap());
}
