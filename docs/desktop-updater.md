# CommanderLab Desktop Auto-Updater Setup

The CommanderLab Windows desktop client (`launcher/src-tauri`) uses `tauri-plugin-updater` to check for signed updates against GitHub Releases at:

`https://github.com/gordonjames1220-lab/CommanderLab/releases/latest/download/latest.json`

Existing Tailscale defaults (`http://100.88.183.66:5173`, `http://100.88.183.66:8787`, `100.88.183.66:17171`) and bundled UI fallback remain intact; updates are checked before loading the remote or bundled UI, and if the check fails or is offline the app launches normally.

## 1. Generate the Tauri updater signing keypair

Run Tauri's minisign key generator locally (PowerShell or bash):

```bash
npx --yes @tauri-apps/cli@2 signer generate -w "$HOME/.tauri/commanderlab.key"
```

On Windows PowerShell:

```powershell
npx --yes @tauri-apps/cli@2 signer generate -w "$env:USERPROFILE\.tauri\commanderlab.key"
```

Enter a strong password when prompted (or leave empty if you prefer passwordless CI signing). This creates two files:
- **Private key**: `~/.tauri/commanderlab.key` (keep secret — never commit!)
- **Public key**: `~/.tauri/commanderlab.key.pub`

## 2. Put the public key in `launcher/src-tauri/tauri.conf.json`

Copy the contents of `commanderlab.key.pub` (the base64 string printed by `signer generate`) into `plugins.updater.pubkey` in `launcher/src-tauri/tauri.conf.json`:

```json
"plugins": {
  "updater": {
    "active": true,
    "endpoints": [
      "https://github.com/gordonjames1220-lab/CommanderLab/releases/latest/download/latest.json"
    ],
    "dialog": false,
    "pubkey": "<PASTE_YOUR_PUBLIC_KEY_HERE>"
  }
}
```

Commit and push that change to `master`.

## 3. Configure GitHub Actions secrets

In GitHub: **Settings → Secrets and variables → Actions → New repository secret**, add:

1. `TAURI_SIGNING_PRIVATE_KEY`
   - Paste the **exact contents** of `~/.tauri/commanderlab.key` (both lines, including the `untrusted comment:` line).
2. `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
   - Paste the password you entered when generating the keypair (required if you set one; omit or leave empty if you generated the key without a password).

## 4. Publish a signed Windows release

1. Bump `"version"` in `launcher/src-tauri/tauri.conf.json` (and `launcher/Cargo.toml` / `launcher/src-tauri/Cargo.toml` to keep versions aligned), commit, and push to `master`.
2. Trigger `.github/workflows/desktop-windows.yml` either by pushing a matching tag:
   ```bash
   git tag desktop-v0.9.2
   git push origin desktop-v0.9.2
   ```
   or via **Actions → CommanderLab Windows Desktop Build → Run workflow** with `tag` set (e.g. `desktop-v0.9.2`).

The workflow builds signed `.exe` / `.msi` installers plus `.sig` files, generates `latest.json` for `windows-x86_64`, and uploads them to the GitHub Release.
