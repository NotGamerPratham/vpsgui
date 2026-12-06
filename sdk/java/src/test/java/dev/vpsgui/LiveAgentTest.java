package dev.vpsgui;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/**
 * Runs when VPSGUI_TEST_URL and VPSGUI_TEST_TOKEN point at a running agent (CI starts one), so the
 * types are checked against what the agent really sends.
 */
@EnabledIfEnvironmentVariable(named = "VPSGUI_TEST_URL", matches = ".+")
class LiveAgentTest {
    @Test
    void againstARealAgent() {
        String base = System.getenv("VPSGUI_TEST_URL");
        VpsguiClient c = new VpsguiClient(base, System.getenv("VPSGUI_TEST_TOKEN"));
        assertFalse(c.health().isEmpty());
        Models.AgentInfo info = c.info();
        assertFalse(info.version.isEmpty());
        assertFalse(info.fileRoots.isEmpty());
        Models.Telemetry t = c.telemetry();
        assertTrue(t.cpuCores >= 1 && t.memoryTotalBytes > 0);
        c.processes();
        c.listFiles(info.fileRoots.get(0));
        assertTrue(c.exec("echo vpsgui-java-sdk").success);
        VpsguiException e = assertThrows(VpsguiException.class, () -> new VpsguiClient(base, "wrong-token").telemetry());
        assertTrue(e.isAuthError());
    }
}
