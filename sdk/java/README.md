# VPSGUI Java SDK

A Java client for the VPSGUI agent API. Java 11 or newer; it uses the JDK's own `HttpClient` and
Jackson for JSON.

## Install

From **JitPack** (no login needed). Add the repository and the dependency:

```xml
<repositories>
  <repository>
    <id>jitpack.io</id>
    <url>https://jitpack.io</url>
  </repository>
</repositories>

<dependency>
  <groupId>com.github.NotGamerPratham</groupId>
  <artifactId>vpsgui</artifactId>
  <version>sdk-java-v0.1.0</version>
</dependency>
```

Gradle: `maven { url 'https://jitpack.io' }` and `implementation 'com.github.NotGamerPratham:vpsgui:sdk-java-v0.1.0'`.

Or from **GitHub Packages** as `dev.vpsgui:vpsgui:0.1.0`, repository
`https://maven.pkg.github.com/NotGamerPratham/vpsgui`. GitHub requires a token with `read:packages`
to download from it, even for a public package. It is not on Maven Central yet.

## Use

```java
import dev.vpsgui.Models;
import dev.vpsgui.VpsguiClient;

VpsguiClient c = new VpsguiClient("https://vps.example.com/api/v1", System.getenv("VPSGUI_AGENT_TOKEN"));

Models.Telemetry t = c.telemetry();
System.out.printf("CPU %.0f%% / %d cores%n", t.cpuPercent, t.cpuCores);

for (Models.Container ct : c.containers()) {
    System.out.println(ct.name + " " + ct.state + " " + ct.image);
}
```

`VpsguiClient.fromEnv()` reads `VPSGUI_API_URL` and `VPSGUI_AGENT_TOKEN`, the same variables the
`vpsgui` command uses in CI, and normalises the URL like `vpsgui login` (scheme added if missing,
`/api/v1` appended), so `http://127.0.0.1:46509` works. One client is thread-safe; share it.

## What it covers

`health` (no token), `info`, `telemetry`, `processes`, `services`, `containers`, `images`,
`containerAction`, `listFiles`, `readFile`, `writeFile`, `deleteFile`, `exec`, `createAccount`.

Anything else: `c.call("GET", "/catalog", null, JsonNode.class, null)`.

## Errors

Every failure is a `VpsguiException` with the agent's message, `getStatus()` (0 for a network
failure or a timeout) and `getEndpoint()`. `isAuthError()` is true for 401, 403 and 429.

## Security

The token is root-equivalent: anyone holding it controls the host. Read it from the environment or
a secret store, never commit it, and use an `https://` URL.

## Tests

`mvn verify` runs against a fake agent on the JDK's built-in HTTP server. With `VPSGUI_TEST_URL` and
`VPSGUI_TEST_TOKEN` set it also runs against a real agent, which CI does on every push.

## Releasing

Bump `<version>` in `pom.xml`, then push two tags: `sdk/java/vX.Y.Z` publishes to GitHub Packages,
and `sdk-java-vX.Y.Z` is the version JitPack builds.
