//! The sample shown on vpsgui.dev; kept here so it is compiled with the SDK.
fn main() -> Result<(), vpsgui::Error> {
    let c = vpsgui::Client::new(
        "https://vps.example.com/api/v1",
        std::env::var("VPSGUI_AGENT_TOKEN").ok(),
    )?;

    let t = c.telemetry()?;
    println!("CPU {:.0}% / {} cores", t.cpu_percent, t.cpu_cores);

    for ct in c.containers()? {
        println!("{} {} {}", ct.name, ct.state, ct.image);
    }
    Ok(())
}
