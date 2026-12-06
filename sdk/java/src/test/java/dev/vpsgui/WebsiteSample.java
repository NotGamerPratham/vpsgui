package dev.vpsgui;

/** The sample shown on vpsgui.dev, kept here so the build compiles it against the SDK. */
final class WebsiteSample {
    private WebsiteSample() {}

    static void run() {
        VpsguiClient c = new VpsguiClient(
            "https://vps.example.com/api/v1",
            System.getenv("VPSGUI_AGENT_TOKEN"));

        Models.Telemetry t = c.telemetry();
        System.out.printf("CPU %.0f%% / %d cores%n", t.cpuPercent, t.cpuCores);

        for (Models.Container ct : c.containers()) {
            System.out.println(ct.name + " " + ct.state + " " + ct.image);
        }
    }
}
