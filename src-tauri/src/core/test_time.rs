//! Wall-clock limits in tests.
//!
//! A limit is the product's budget on a developer machine. Shared CI runners
//! (GitHub Actions sets `CI=true`) are slower and noisier: on Windows, antivirus
//! scanning of fresh files alone has pushed a 300 ms attachment write to 527 ms.
//! There a limit gets a fixed slack, so a busy runner does not fail a correct
//! change, while a real regression (an order of magnitude) still does.

use std::time::Duration;

/// How much slower than a developer machine a CI runner may be.
pub const CI_SLACK: u32 = 5;

/// `budget` locally, `budget × CI_SLACK` on CI.
pub fn limit(budget: Duration) -> Duration {
    if std::env::var_os("CI").is_some() {
        budget * CI_SLACK
    } else {
        budget
    }
}
