// The expert way: nodes in one Vec, linked by u32 index. Fast, but a stale index is no longer caught by the compiler.
use std::time::Instant;
const NONE: u32 = u32::MAX;
struct Node { left: u32, right: u32 }
struct Tree { nodes: Vec<Node> }
impl Tree {
    fn add(&mut self, left: u32, right: u32) -> u32 { self.nodes.push(Node { left, right }); (self.nodes.len() - 1) as u32 }
    fn build(&mut self, depth: i64) -> u32 { if depth == 0 { return self.add(NONE, NONE); } let l = self.build(depth - 1); let r = self.build(depth - 1); self.add(l, r) }
    fn size(&self, n: u32) -> i64 { let n = &self.nodes[n as usize]; let mut c = 1; if n.left != NONE { c += self.size(n.left); } if n.right != NONE { c += self.size(n.right); } c }
}
fn main() {
    let t = Instant::now(); let mut total = 0; let mut tree = Tree { nodes: Vec::new() };
    for _ in 0..10 { let root = tree.build(20); total += tree.size(root); tree.nodes.clear(); }
    println!("{total}"); println!("time {:.1} ms", t.elapsed().as_secs_f64() * 1000.0);
}
