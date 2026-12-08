---
name: browser
version: 0.1.4
description: General-purpose browser automation capability
type: capability

lifecycle:
  npm: true
  service: null
  data_dir: ~/zylos/components/browser
  hooks:
    post-install: hooks/post-install.js
    pre-upgrade: hooks/pre-upgrade.js
    post-upgrade: hooks/post-upgrade.js
    pre-uninstall: hooks/pre-uninstall.js
  preserve:
    - config.json
    - .vncpasswd
    - knowledge/
    - sequences/
    - screenshots/
    - chrome-profile/

upgrade:
  repo: zylos-ai/zylos-browser
  branch: main

config:
  required: []

bin:
  zylos-browser: src/cli.js
  agent-browser: node_modules/.bin/agent-browser

dependencies: []
---

# Browser

General-purpose browser automation capability for Zylos agents.

## Important

- **Display must be started** before any browser commands: `zylos-browser display start`

## Dependencies

- agent-browser CLI (installed as npm dependency, linked to ~/zylos/bin/)
- Chrome/Chromium with CDP enabled (auto-installed by post-install)
- Xtigervnc (TigerVNC), websockify (auto-installed by post-install)

## When to Use

- Navigating websites and web applications
- Taking screenshots of web pages
- Filling forms and clicking buttons
- Running pre-recorded browser sequences
- Managing site-specific knowledge for automation

## How to Use

### Core Browser Control

```bash
# Navigate
zylos-browser open <url>
zylos-browser back
zylos-browser forward
zylos-browser reload

# Interact (snapshot first to get element refs)
zylos-browser snapshot -i
zylos-browser click <ref>
zylos-browser type <ref> "text"
zylos-browser fill <ref> "text"
zylos-browser select <ref> <value>
zylos-browser check <ref>
zylos-browser scroll <up|down|left|right> [pixels]
zylos-browser keypress <key>

# Visual
zylos-browser screenshot [path]

# Tab management
zylos-browser tabs
zylos-browser tab <index>
zylos-browser newtab [url]
zylos-browser closetab [index]
```

### Sequence Runner

```bash
# Run a pre-recorded sequence
zylos-browser run <sequence-name> [--var key=value ...]

# List available sequences
zylos-browser sequences
```

### Site Knowledge

```bash
# View knowledge for a domain
zylos-browser knowledge <domain>

# Add a gotcha
zylos-browser knowledge add-gotcha <domain> "gotcha text"

# List all domains with knowledge
zylos-browser knowledge domains
```

### Display Management

```bash
# Check display status (Xvfb, VNC, noVNC)
zylos-browser display status

# Start/stop display infrastructure
zylos-browser display start
zylos-browser display stop

# Generate a VNC password and print it once
zylos-browser display set-password

# Or read a 6–8 character VNC password from stdin
zylos-browser display set-password --stdin
```

TigerVNC reads the password file when a client authenticates. Keep VNC
passwords out of command arguments, shell history, logs, and shared messages.

### Optional public noVNC access

Use an SSH tunnel by default, for example `ssh -N -L 6080:127.0.0.1:6080 user@host`.
For Tailscale, connect to the host over its Tailscale address and use the same
SSH forwarding. Open `http://127.0.0.1:6080/vnc.html?autoconnect=true&resize=scale`
on the client. Use the configured noVNC port if it differs from `6080`.

When the user explicitly requests public access:

1. Generate a separate strong random password of at least 16 characters. Pass it
   to `~/zylos/bin/caddy hash-password` on stdin to produce a bcrypt hash.
   Share the plaintext with the user through a private handoff.
2. In the HTTPS site block of `~/zylos/http/Caddyfile`, outside every
   `# BEGIN zylos-component:...` block, add the following. Replace the sample
   username and hash, and use the configured noVNC port.

   ```caddyfile
   # Browser noVNC (manual)
   handle /vnc/* {
       basic_auth {
           browser <bcrypt-hash>
       }
       uri strip_prefix /vnc
       reverse_proxy 127.0.0.1:6080
   }
   ```

3. Run `~/zylos/bin/caddy validate --config ~/zylos/http/Caddyfile --adapter caddyfile`.
   After validation succeeds, run `pm2 reload caddy`. Use
   `zylos-browser display vnc-url` for the public URL, including the
   `vnc/websockify` WebSocket path. The browser first authenticates with Caddy
   and then uses the separate TigerVNC password.

To turn public access off or before uninstalling the component, remove the
manual `handle /vnc/*` block, validate with the same command, and reload Caddy
with `pm2 reload caddy` after validation succeeds. If upgrading from an older
release, verify the old component-managed browser route has been removed before
enabling the manual route.

## Config Location

- Config: `~/zylos/components/browser/config.json`
- Knowledge: `~/zylos/components/browser/knowledge/`
- Sequences: `~/zylos/components/browser/sequences/`
- Screenshots: `~/zylos/components/browser/screenshots/`
- Logs: `~/zylos/components/browser/logs/`
