//! Reproducible production-pipeline observation; paths remain local.
use media_analysis::{
    Cancellation, Tools,
    scenes::{self, Detail},
};
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = PathBuf::from(std::env::args_os().nth(1).ok_or("Pass a media path")?);
    let start = Instant::now();
    let mut cut_count = 0;
    let result = scenes::scan(
        &Tools::default(),
        &path,
        &Cancellation::default(),
        Duration::from_secs(1800),
        Detail::Standard,
        |update| {
            if let Some(cuts) = update.cuts {
                cut_count = cuts.len();
            }
            eprintln!(
                "{:.3}s {:?} {:.1}% {} cuts {:?}",
                start.elapsed().as_secs_f64(),
                update.phase,
                update.progress * 100.,
                cut_count,
                match update.unverified_candidates {
                    0 => None,
                    1 => Some("1 candidate could not be verified".to_owned()),
                    n => Some(format!("{n} candidates could not be verified")),
                }
            );
        },
    )?;
    println!(
        "{}",
        serde_json::json!({"seconds":start.elapsed().as_secs_f64(), "cuts":result.seconds})
    );
    Ok(())
}
