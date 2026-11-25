//! Retrieval check for the local semantic model on the demo vault.
//! The queries share (almost) no words with their target note, so only a
//! model that understands meaning finds them. Needs the downloaded model:
//!
//!     UNBOUNDSLATE_MODELS=<dir> cargo test --release --test semantic_eval -- --ignored --nocapture

#![cfg(feature = "semantic")]

use std::sync::Arc;

use unboundslate_lib::core::embedding::neural::NeuralEmbedder;
use unboundslate_lib::core::index::{NodeFilter, SearchMode};
use unboundslate_lib::core::{demo, Vault};

const CASES: &[(&str, &str)] = &[
    ("Anmeldung mit dem Firmenkonto", "SSO integration with Azure AD"),
    ("how fast does the system answer", "Latency test plan"),
    ("Kundendienst-Chatbot", "Support Agent Concept"),
    ("servers located in Germany", "Deploy EU cluster"),
    ("check that incoming calls are authentic", "Verify webhook signatures"),
    ("Bestellungen aus dem Onlineshop übernehmen", "Shopify order sync"),
    ("Wie testen wir die Antworten der KI?", "Prompt evaluation suite"),
    ("first meeting with the customer", "Acme kickoff 2026-11-24"),
];

fn hits(v: &Vault, mode: SearchMode) -> usize {
    let filter = NodeFilter { limit: Some(3), ..Default::default() };
    let mut found = 0;
    for (q, want) in CASES {
        let r = v.index.search(q, &filter, mode).unwrap();
        let titles: Vec<&str> = r.iter().map(|n| n.title.as_str()).collect();
        let scores: Vec<f64> = r.iter().map(|n| n.score.unwrap_or(0.0)).collect();
        let ok = titles.contains(want);
        found += ok as usize;
        println!("{} {q:45} → {titles:?} {scores:?}", if ok { "✓" } else { "✗" });
    }
    found
}

#[test]
#[ignore]
fn neural_model_finds_meaning() {
    let models = std::env::var("UNBOUNDSLATE_MODELS").expect("set UNBOUNDSLATE_MODELS");
    let dir = tempfile::tempdir().unwrap();
    demo::write_demo_vault(dir.path()).unwrap();
    let v = Vault::open_ephemeral(dir.path()).unwrap();
    v.full_scan().unwrap();
    println!("word hashing:");
    let hashing = hits(&v, SearchMode::Semantic);

    let t = std::time::Instant::now();
    v.index.set_embedder(Arc::new(NeuralEmbedder::load(std::path::Path::new(&models), true).unwrap()));
    println!("model loaded in {:?}", t.elapsed());
    let t = std::time::Instant::now();
    let mut n = 0;
    loop {
        let done = v.index.embed_pending(64).unwrap();
        if done == 0 {
            break;
        }
        n += done;
    }
    let s = v.index.embedding_status().unwrap();
    println!("embedded {n} passages in {:?} ({}/{})", t.elapsed(), s.embedded, s.total);
    assert_eq!(s.embedded, s.total);
    println!("neural:");
    let t = std::time::Instant::now();
    let neural = hits(&v, SearchMode::Semantic);
    println!("{} queries in {:?}", CASES.len(), t.elapsed());
    println!("hybrid (full-text + neural):");
    let hybrid = hits(&v, SearchMode::Hybrid);
    println!("top-3: hashing {hashing}/{n}, neural {neural}/{n}, hybrid {hybrid}/{n}", n = CASES.len());
    assert!(neural >= 6, "neural found only {neural}");
    assert!(hybrid >= 6, "hybrid found only {hybrid}");
    assert!(neural > hashing);
}
