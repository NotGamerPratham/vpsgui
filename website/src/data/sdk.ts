import type { CodeSample } from '@/types';

import { site } from './site';

/**
 * The samples are copied from the SDK READMEs and compile against the SDKs: Node,
 * Python, Go, Rust and Java as published. CI runs the Go and Rust SDKs against a real agent. The token is read from the
 * environment in each one on purpose: it is root-equivalent, and a landing page is the last place a
 * hardcoded-credential example should be normalised.
 */
export const sdkSamples: CodeSample[] = [
  {
    id: 'node',
    label: 'Node.js',
    install: 'npm install vpsgui',
    language: 'typescript',
    registryUrl: site.packages.npm,
    code: `import { VpsguiClient } from 'vpsgui';

const client = new VpsguiClient({
  baseUrl: 'https://vps.example.com/api/v1',
  token: process.env.VPSGUI_AGENT_TOKEN!,
});

const telemetry = await client.system.telemetry();
console.log(\`CPU \${telemetry.cpuPercent}% / \${telemetry.cpuCores} cores\`);

for (const c of await client.docker.listContainers()) {
  console.log(c.name, c.state, c.image);
}`,
  },
  {
    id: 'python',
    label: 'Python',
    install: 'pip install vpsgui',
    language: 'python',
    registryUrl: site.packages.pypi,
    code: `import os
from vpsgui import VpsguiClient

with VpsguiClient(
    base_url="https://vps.example.com/api/v1",
    token=os.environ["VPSGUI_AGENT_TOKEN"],
) as client:
    telemetry = client.system.telemetry()
    print(f"CPU {telemetry['cpuPercent']}% / {telemetry['cpuCores']} cores")

    for c in client.docker.list_containers():
        print(c["name"], c["state"], c["image"])`,
  },
  {
    id: 'go',
    label: 'Go',
    install: 'go get github.com/NotGamerPratham/vpsgui/sdk/go@latest',
    language: 'go',
    registryUrl: 'https://pkg.go.dev/github.com/NotGamerPratham/vpsgui/sdk/go',
    code: `c, err := vpsgui.New("https://vps.example.com/api/v1", os.Getenv("VPSGUI_AGENT_TOKEN"))
if err != nil {
	log.Fatal(err)
}
ctx := context.Background()

t, err := c.System.Telemetry(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Printf("CPU %.0f%% / %d cores\\n", t.CPUPercent, t.CPUCores)

containers, err := c.Docker.Containers(ctx)
if err != nil {
	log.Fatal(err)
}
for _, ct := range containers {
	fmt.Println(ct.Name, ct.State, ct.Image)
}`,
  },
  {
    id: 'rust',
    label: 'Rust',
    install: 'cargo add vpsgui',
    language: 'rust',
    registryUrl: 'https://crates.io/crates/vpsgui',
    code: `let c = vpsgui::Client::new(
    "https://vps.example.com/api/v1",
    std::env::var("VPSGUI_AGENT_TOKEN").ok(),
)?;

let t = c.telemetry()?;
println!("CPU {:.0}% / {} cores", t.cpu_percent, t.cpu_cores);

for ct in c.containers()? {
    println!("{} {} {}", ct.name, ct.state, ct.image);
}`,
  },
  {
    id: 'java',
    label: 'Java',
    install: 'com.github.NotGamerPratham:vpsgui:sdk-java-v0.1.0',
    language: 'java',
    registryUrl: 'https://jitpack.io/#NotGamerPratham/vpsgui',
    code: `// Maven: repository https://jitpack.io,
// dependency com.github.NotGamerPratham:vpsgui:sdk-java-v0.1.0
VpsguiClient c = new VpsguiClient(
    "https://vps.example.com/api/v1",
    System.getenv("VPSGUI_AGENT_TOKEN"));

Models.Telemetry t = c.telemetry();
System.out.printf("CPU %.0f%% / %d cores%n", t.cpuPercent, t.cpuCores);

for (Models.Container ct : c.containers()) {
    System.out.println(ct.name + " " + ct.state + " " + ct.image);
}`,
  },
  {
    id: 'curl',
    label: 'curl',
    install: 'curl --version',
    language: 'bash',
    registryUrl: site.docs.apiReference,
    code: `# Health is the only unauthenticated route.
curl -s https://vps.example.com/api/v1/health

# Everything else wants the bearer token.
curl -s https://vps.example.com/api/v1/system/telemetry \\
  -H "Authorization: Bearer $VPSGUI_AGENT_TOKEN"

# POST bodies are JSON.
curl -s https://vps.example.com/api/v1/docker/containers/action \\
  -H "Authorization: Bearer $VPSGUI_AGENT_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"id":"a1b2c3","action":"restart"}'`,
  },
];
