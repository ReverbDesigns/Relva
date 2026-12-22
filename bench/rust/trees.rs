// The textbook way: each node owns its children through a Box.
use std::time::Instant;
struct Node { left: Option<Box<Node>>, right: Option<Box<Node>> }
fn build(depth: i64) -> Box<Node> { if depth == 0 { return Box::new(Node { left: None, right: None }); } Box::new(Node { left: Some(build(depth - 1)), right: Some(build(depth - 1)) }) }
fn size(n: &Node) -> i64 { let mut c = 1; if let Some(l) = &n.left { c += size(l); } if let Some(r) = &n.right { c += size(r); } c }
fn main() {
    let t = Instant::now(); let mut total = 0;
    for _ in 0..10 { let tree = build(20); total += size(&tree); }
    println!("{total}"); println!("time {:.1} ms", t.elapsed().as_secs_f64() * 1000.0);
}
