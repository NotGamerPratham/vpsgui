//! Runs when VPSGUI_TEST_URL and VPSGUI_TEST_TOKEN point at a running agent (CI starts one), so
//! the types are checked against what the agent really sends.

#[test]
fn against_a_real_agent() {
    let Ok(base) = std::env::var("VPSGUI_TEST_URL") else {
        eprintln!("VPSGUI_TEST_URL not set: skipped");
        return;
    };
    let c = vpsgui::Client::new(&base, std::env::var("VPSGUI_TEST_TOKEN").ok()).unwrap();
    assert!(!c.health().unwrap().is_empty());
    let info = c.info().unwrap();
    assert!(
        !info.version.is_empty() && !info.file_roots.is_empty(),
        "{info:?}"
    );
    let t = c.telemetry().unwrap();
    assert!(t.cpu_cores >= 1 && t.memory_total_bytes > 0, "{t:?}");
    c.processes().unwrap();
    c.list_files(&info.file_roots[0]).unwrap();
    assert!(c.exec("echo vpsgui-rust-sdk").unwrap().success);
    let bad = vpsgui::Client::new(&base, Some("wrong-token".into())).unwrap();
    assert!(bad.telemetry().unwrap_err().is_auth());
}
