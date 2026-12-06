# Getting Started

From a fresh server to a signed-in console.

## 1. Install

Pick the line for your distribution (details and requirements: [[Installation]]).

**Debian, Ubuntu and relatives** (adds the signed repository once):

```bash
curl -fsSL https://vpsgui.dev/key.gpg | sudo gpg --dearmor -o /usr/share/keyrings/vpsgui.gpg
echo "deb [signed-by=/usr/share/keyrings/vpsgui.gpg] https://vpsgui.dev/apt stable main" | sudo tee /etc/apt/sources.list.d/vpsgui.list
sudo apt update && sudo apt install vpsgui -y
```

**RHEL, Rocky, Alma, Fedora:**

```bash
sudo curl -fsSL https://vpsgui.dev/vpsgui.repo -o /etc/yum.repos.d/vpsgui.repo
sudo dnf install vpsgui -y
```

**Anything else with systemd and glibc 2.28+:** one line downloads the installer and opens its text interface (arrow keys and Enter)
(install, upgrade, a specific version, or remove). The script stays on disk as `vpsgui-install.sh`
so you can read it.

```bash
curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh
```

> The repository one-liners work once the maintainer has published the signed repositories. Until
> then use the `.deb`, `.rpm` or `install.sh` attached to each
> [release](https://github.com/NotGamerPratham/vpsgui/releases).

Installing from source (needs Node.js 18+ and git):

```bash
git clone https://github.com/NotGamerPratham/vpsgui.git && cd vpsgui && sudo ./run.sh
```

## 2. Read the agent token

The installer generates a 64-character token on first install and stores it, mode `0600`, in
`/opt/vpsgui/agent/agent.env`:

```bash
sudo grep AGENT_TOKEN /opt/vpsgui/agent/agent.env
```

## 3. Open the console

Browse to `http://<your-server>/`. The first page asks you to create the first account and for the agent
token, once; it is sent with that one request and not kept. From then on the console works on its session cookie. The `vpsgui` command and the SDKs send the token as a
bearer header, and without a session or the token every privileged endpoint answers `401`.

The token is root-equivalent, so do not type it into a console served over plain HTTP from another
machine: anyone on the network path can read it. Put TLS in front first (see [[Security Model|Security-Model]]),
or reach the console through an SSH tunnel (`ssh -L 8080:127.0.0.1:80 you@your-server`) for the first sign-in.

## 4. Create the dashboard account

Create the first account in the browser on first visit, or from the server:

```bash
TOKEN="$(sudo sed -n 's/^AGENT_TOKEN=//p' /opt/vpsgui/agent/agent.env)"
curl -X POST http://127.0.0.1:46509/api/v1/auth/bootstrap \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"choose-something-long"}'
```

Creating the first account needs the agent token and works only while no account exists. More in
[[Authentication]].

## 5. Put it behind TLS

The token travels as a bearer header on every request, so plain HTTP lets anything on the network
path read it.

```bash
sudo certbot --nginx -d your-domain.example
```

Do this before you sign in from anywhere but localhost.

## 6. Check it is healthy

```bash
systemctl status vpsgui-agent
curl -s http://127.0.0.1/api/v1/health
```

If something is off, see [[Troubleshooting]].

## Next

- [[Configuration]]: file roots, disabling the terminal, upload limits
- [[CLI and SDKs|CLI-and-SDKs]]: `vpsgui status`, `vpsgui ps`, scripting
- [[Security Model|Security-Model]]: what is and is not protected
