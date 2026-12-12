//! Headless desktop engine entry point for parity tests and timing.
#[path = "../src/engine.rs"]
mod engine;

fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut args = std::env::args_os().skip(1);
    let input = std::fs::read(args.next().ok_or("Missing input")?)?;
    let start = std::time::Instant::now();
    let result = engine::process(&input)?;
    println!("{}", start.elapsed().as_millis());
    std::fs::write(args.next().ok_or("Missing output")?, result)?;
    Ok(())
}
