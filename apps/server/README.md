# Self-hosted Server

**English** · [中文](README.zh.md)

This build supports multiple accounts, device administration, WebRTC (LAN / P2P / TURN) and end-to-end encrypted Relay. Deploy it separately from the Host plugin. The Web UI does not include remote conversations.

**Public IP deployments** use [SSH administration](#ssh-administration). The Web UI below applies only to standalone and shared-token dual deployments.

## Account administration

1. Set the deployment owner in `DSH_SERVER_ACCOUNT` and `DSH_SERVER_PASSWORD`. For an upgrade, stop the server and back up the volume and configuration first. Keep the original account.
2. Sign in and open **管理后台** at `/app/admin`. Create users with an email address and an initial password of at least 12 characters. Emails are stored in lowercase. There is no email delivery or public signup. Share initial credentials securely.
3. Users can change their password on the device page before signing in on their Host and Client. The administrator can search accounts, disable or enable users, reset passwords, inspect device status and permanently revoke devices. Administration does not grant cross-account remote access.
4. Disabling a user or changing their password invalidates their Web sessions and device tokens and disconnects their control sockets. Sign in again or repeat QR pairing for restricted devices. Ownership and revocations persist. Change the deployment owner password through the environment only. Restarting with a new password clears all short-lived pairing recovery records and deployment owner device tokens, preserving other users' device tokens.

**Migration** keeps the existing v1 to v2 upgrade. Adding the first user upgrades the file to v3. Older builds reject v3 and changing `DSH_SERVER_ACCOUNT` stops startup. To roll back, stop the server and restore the previous backup. Restrict access to backups and state files containing salted scrypt verifiers.

## Self-hosted Web flow

The `/` landing page links to `/app/login`; a successful sign-in continues to `/app/remote`. Point both Host and Client at the same Server URL and use the same account and password. Device credentials are persisted by the Server, while Web sessions use an HttpOnly cookie.

The device list lets you rename a device and revoke ones you no longer use (`DELETE /api/v1/account/devices/:id`, requires a Web session). A revoked device disappears from the list immediately and all of its access/refresh credentials stop working; the record is kept as a revoked tombstone, so the same `deviceId` cannot register again with either the original or a new key. The device itself clears its local credentials on `DEVICE_REVOKED` and registers a rotated identity the next time you sign in.

## QR pairing and upgrades

[QR pairing](../../docs/device-pairing-v1.md) is enabled by default. Set `DSH_SERVER_DEVICE_PAIRING_ENABLED=0` in `.env` and recreate the container to disable it. This clears pairing recovery records. Revoke existing relationships separately.

Each account supports multiple paired devices. Either the Host or the phone must already have an active registration. If both are registered they must have the same owner. If both devices are new, sign in and register either one before scanning. Each confirmation authorizes only that pair. Restoring a revoked relationship requires explicit pairing again.

The self-hosted Server no longer creates independent `device_only` accounts. Upgrades retain their device identities but reject their credentials and never transfer the devices to the configured account.

The single-process Server encrypts short-lived pairing records with a key derived separately from the configured password. Restarting with unchanged credentials preserves the original deadlines and token pairs.

## Refresh response recovery

If a refresh succeeds but its response is lost, retrying the previous refresh token returns the same successor pair, including after a Server restart. Recovery requires an unexpired predecessor and ends when the successor rotates, is revoked, or expires; it does not extend either token's lifetime. An expired recovered access token can be replaced by rotating the recovered refresh token. Older tokens are rejected without revoking current credentials.

Existing device state remains compatible. Tokens already consumed before this Server upgrade have no recovery metadata and cannot be recovered. Revoked or expired credentials still require sign-in. Updating the Plugin alone does not add this Server behavior. Recovery metadata contains no plaintext bearer tokens; see [the refresh protocol](../../docs/protocol.md#82-refresh).

## Headless Host reauthorization

After a Headless Host's refresh token expires, it can renew device credentials without enrolling a new device:

```http
POST /api/v1/devices/reauthorize
Authorization: Bearer <webAccountToken>
```

The body matches `/api/v1/devices/register`. The Server issues a new token pair only when that `deviceId` already exists, is not revoked, and its `role` and `identityKey` match exactly. The original identity is preserved so paired Clients keep trusting its public key. A missing record returns `404 DEVICE_NOT_FOUND`, a revoked one `403 DEVICE_REVOKED`, and a mismatch `409 PEER_IDENTITY_MISMATCH`; none of these enroll a new device. Older Servers return `404 METHOD_NOT_FOUND`, which the Plugin reports as unsupported instead of falling back to ordinary registration.

Run this locally on the Host:

```bash
DSH_REMOTE_SERVER=https://remote.example.com \
  ds-harness-remote reauthorize --email owner@example.com
```

The command renews credentials for the existing Host identity and preserves its device name and version information. Hosts waiting for credentials with automatic reconnect enabled resume after renewal. Otherwise start or restart Harness. See [the Host plugin integration guide](../../docs/plugin-integration.md#55-已有设备的重新授权不新建登记) for details.

## Shared server on a public IP

Use one public IPv4 address and an existing trusted certificate with that IP in its SAN. Each person connects to their own home computer. Home computers need outbound HTTPS and WebSocket access only. Keep them awake and online.

Use Docker Compose 2.24.4 or newer. Back up `.env` and `server-data` before switching. Run `down` with the previous Compose file set, keeping volumes. Use this overlay independently of the shared-token dual overlay below.

1. Put `fullchain.pem` and its matching `privkey.pem` in a protected directory outside the repository. Mount only that directory. Symlinks outside it may break inside the container.
2. In `apps/server`, run `umask 077 && cp -n .env.example .env`. Keep the original `DSH_SERVER_ACCOUNT`, set a strong `DSH_SERVER_PASSWORD` and add the following settings using the real public IP.

```dotenv
DSH_PUBLIC_IP=203.0.113.10
DSH_HTTPS_PORT=443
DSH_TLS_DIR=/etc/dsh/tls
DSH_GO_MAX_STREAMS_PER_ACCOUNT=32
```

3. Generate a dedicated master key once. Keep it backed up separately from public files. Open only the selected TCP port for this service. Caddy terminates HTTPS directly, overriding the single-service port and public URL.

```bash
grep -q '^DSH_GO_RELAY_MASTER_KEY=.' .env || printf '\nDSH_GO_RELAY_MASTER_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
docker compose -f compose.yaml -f compose.friends.yaml up -d --build --wait
node --env-file=.env check-dual.mjs --friends
```

The check needs Node.js 22.4+ and access to the public IP. It verifies TLS, Remote and the relay control channel. For an authenticated probe temporarily set `DSH_GO_PERSONAL_ID` (last path segment) and `DSH_GO_PERSONAL_TOKEN`. Keep personal tokens out of deployment files. After your certificate tool renews both files, run `docker compose -f compose.yaml -f compose.friends.yaml restart edge` and repeat the check. Expect brief downtime. For upgrades repeat the full start command, adding `--force-recreate` for mounted script or Caddy configuration changes. The upstream pin and local build option below also apply here.

**Prebuilt images.** Download the deployment artifact from [Self-hosted Docker images](https://github.com/xzl01/ds-harness-remote/actions/workflows/selfhost-images.yml), or use this checkout’s `apps/server` directory. Prepare the IP certificate, account and master key above. Use the same Compose project name for upgrades. Sign in to private GHCR packages with a token granting `read:packages`. Replace the source build with these commands.

```bash
docker login ghcr.io -u YOUR_GITHUB_USER
docker compose -f compose.yaml -f compose.friends.yaml -f compose.images.yaml pull
docker compose -f compose.yaml -f compose.friends.yaml -f compose.images.yaml up -d --no-build --wait
node --env-file=.env check-dual.mjs --friends
```

Keep all three files for future commands, including `restart edge`. The artifact pins all three images in `.env.example` with `DSH_IMAGE_TAG=sha-<full commit>`. Copy the new bundle's `DSH_IMAGE_TAG`, `DSH_SERVER_DIGEST`, `DSH_GATEWAY_DIGEST` and `DSH_EDGE_DIGEST` together when upgrading. Keep your existing credentials and relay master key. A tag is required. Actions scans both architectures of both services and the rebuilt Caddy edge, saves CycloneDX and Trivy reports and blocks promotion for fixable high or critical findings. The AMD64 HTTPS check verifies a personal DSH Go dial.

### SSH administration

The friends edge forwards only native Remote and Gateway requests. Web pages, static assets, administrator APIs, password changes and relay management return 404. Native login still issues bearer tokens. Session cookies are stripped. Keep port 8081 private to the container namespace. Upgrade `Caddyfile.friends`, `dshctl`, `admin-cli.mjs` and `check-dual.mjs` together and restart the edge. Replace the old example password before upgrading.

SSH to the Linux server and use Bash, flock and Docker Compose in the deployment directory. Preserve any custom `COMPOSE_PROJECT_NAME`. By default the CLI uses the owner credentials inside the container. Only trusted operators should have Docker access. Sensitive actions use server-side password checks. Look for `security_audit` in the server logs.

```bash
chmod 700 dshctl
./dshctl help
./dshctl list
./dshctl relay show
./dshctl add friend@example.com
./dshctl --as friend@example.com passwd --yes
./dshctl --as friend@example.com relay create
```

Deliver the random initial password securely. Each operator should change their own password before creating a relay. Passwords are read silently from the terminal. Keep credentials out of command arguments, shared logs and chat. Running `relay create` again returns the existing credentials. Use `relay rotate --yes` to replace them.

Use `grant EMAIL` or `demote EMAIL` for application roles. Operators with Docker access can already act as owner. Use `disable EMAIL --yes`, `enable EMAIL`, `reset EMAIL --yes` and `revoke DEVICE_ID --yes` to manage ordinary accounts and devices. Application administrators cannot disable, reset or revoke one another.

- **Remote plugin** users sign in on their home Host and DSH Go phone with the same personal account at the root URL, e.g. `https://203.0.113.10`. Include the port when using a nonstandard port. Update the Host plugin separately. Confirm each new phone via local QR pairing or preapprove independently verified client public keys in the Host's `approvedClientKeys` array. Previously pinned keys are retained. The terminal defaults to off. Standalone DSH Go Gateway pairing is unchanged.
- **Desktop Gateway** users run `./dshctl --as EMAIL relay create` for their own credentials. Omit `--as EMAIL` for the owner. Configure the full `https://203.0.113.10/relay/<id>` address and token under Devices on the desktop. Scan a fresh pairing code with the phone and enter the same token when prompted. Shared `/relay` credentials are disabled here. Never distribute the master key.
- Test on mobile data with Wi-Fi off. Each account has separate host registrations, tickets and a concurrent stream cap (default 32, range 1–1024). The cap applies to Gateway streams only. It does not limit bandwidth.
- Revoking a role preserves personal relay access. Disabling an account or changing its password revokes its route. Reissue the configuration after reactivation. Rotation or revocation disconnects that account’s relay streams. Loss of the private control channel closes all streams, with a 12-second heartbeat timeout. LAN and P2P paths can remain active. Remove lost devices on the home computer and revoke their Remote credentials too.

**Trust boundary** People with root or Docker control can inspect deployment secrets and replace services or account data. Use distinct passwords and keep home keys and pairing confirmations on the home computer. Use separately administered instances if operators cannot trust one another.

## DSH Go dual deployment

Both desktop paths can share a domain. For the Remote plugin alone, use the regular Docker deployment below.

| Desktop | DSH Go on the phone | Address and credentials |
| --- | --- | --- |
| DeepSeek Harness with the Remote plugin in Host mode | Choose a self-hosted server, sign in by email and select the online Host | Use `https://remote.example.com` and the same local account on both devices |
| DSH Go desktop with self-hosted relay enabled under Devices | Scan a fresh desktop pairing code and enter the relay token when prompted | Configure `https://remote.example.com/relay` and a separate `DSH_GO_RELAY_TOKEN` on the desktop |

The overlay keeps the same published port and `server-data` volume. Back up existing data and configuration. When switching from the single service, run `docker compose down` in its original directory first, keeping the volume.

```bash
cd apps/server
umask 077
cp -n .env.example .env
# Edit .env to set the admin email, strong password and DSH_SERVER_PUBLIC_URL (e.g. https://remote.example.com)
# Generate a separate token once
grep -q '^DSH_GO_RELAY_TOKEN=.' .env || printf '\nDSH_GO_RELAY_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
docker compose -f compose.yaml -f compose.dual.yaml up -d --build --wait
# Node.js 22.4+ after configuring the HTTPS proxy
node --env-file=.env check-dual.mjs
```

- Forward the entire HTTPS site to the default `127.0.0.1:8080`, preserving Host, Origin, paths including `/relay`, queries and WebSocket upgrades. Use a trusted certificate and a domain reachable from the phone. Internal Caddy serves HTTP and Remote listens on container loopback.
- Dual mode overrides `DSH_SERVER_TRUSTED_PROXY_IPS`. For per-client rate limits, set `DSH_GO_TRUSTED_PROXIES` to space-separated outer proxy IPs as seen by Caddy. The outer proxy must overwrite `X-Forwarded-For` with the client IP. Trust only controlled peers and block direct access. With the loopback-only default, users behind a proxy may share a rate limit.
- The check uses `DSH_SERVER_PUBLIC_URL` and sends the token only over HTTPS or loopback HTTP. It checks both health endpoints, Remote discovery, WebSocket upgrades and relay authentication. For phone acceptance, turn off Wi-Fi and open a remote session on each path to rule out LAN fallback.
- Manage Gateway pairings on the desktop. Disabling a Remote account or revoking a Remote device leaves Gateway pairings intact. Devices using the relay share a token independent of passwords and pairing codes. Protect `.env` and keep tokens out of URLs. After rotation recreate the relay and update each device.
- The relay shares the STUN list. Optional `DSH_GO_TURN_URLS` and `DSH_GO_TURN_SECRET` support coturn REST only. Leave both empty for WebSocket relay without TURN.
- Always use both `-f` arguments for dual mode, including updates, recreations and shutdown. Repeat the full start command for updates. Run `docker compose -f compose.yaml -f compose.dual.yaml down` without `-v` before switching back to the single-service commands below.

Compose builds the pinned [DSH Go Gateway Relay](https://github.com/ccch1mneyyy/dsh-go/tree/8d197d8a9f0f77bdcaf953cc5c05e514425a1032/services/gateway-relay) separately (AGPL-3.0). If Docker cannot reach GitHub, check out the linked revision locally and set `DSH_GO_RELAY_CONTEXT=/path/to/dsh-go/services/gateway-relay` in `.env`. Neither path requires a membership, Zhihu or OAuth.

## Docker deployment

Build this checkout for multi-account support. The upstream prebuilt image does not include this administration interface.

```bash
cd apps/server
cp -n .env.example .env
# Configure the administrator, a strong password and the public URL in .env
docker compose up -d --build server
```

Open <http://localhost:8080>. Keep the `server-data` volume and existing `.env` when rebuilding after a source update. Stop with `docker compose down`.

If an image fails to resolve `@ds-harness-remote/protocol` (`@dsh-remote/protocol` in older images), update the source and rebuild with `docker compose build --no-cache server && docker compose up -d server`. The image explicitly includes the compiled protocol package and checks the Server import graph during the build. Rebuilding preserves the data volume.

Put an HTTPS reverse proxy in front of it instead of exposing the Node listener directly to the public internet.

### Blank page or static assets returning 403

`DSH_SERVER_PUBLIC_URL` must match the browser-facing origin, including `http` / `https`, hostname, and any non-default port. Do not use the internal container address or a page path. For access through `https://remote.example.com`, set this in `.env`:

```dotenv
DSH_SERVER_PUBLIC_URL=https://remote.example.com
```

Apply it with `docker compose up -d --force-recreate server`; `docker compose restart` does not update environment variables. Keep the existing data volume; do not run `down -v`.

If JS/CSS returns 403 with `AUTH_INVALID` in the JSON response, compare this setting with the request's `Origin`. The Server checks origins before serving static assets, so the HTML may load while JS/CSS is rejected. The browser then reports an `application/json` MIME error and displays a blank page. Do not change MIME types or remove origin checks to bypass this. If the response comes from the reverse proxy, check its access rules; preserve the browser's original `Origin` header.

For protocol entry-resolution errors during Docker source builds, also inspect source permissions (`ls -ld packages/protocol packages/protocol/package.json`). The image normalizes read/directory-traversal permissions on published files and checks module loading as the final `node` user.

## Local setup

Requires Node.js 22 and pnpm 9.15.4. From the repository root:

```bash
pnpm install
pnpm --filter @ds-harness-remote/protocol build
pnpm --filter @ds-harness-remote/server build
cp apps/server/.env.example apps/server/.env
```

Edit `apps/server/.env` with your account and a password of at least 12 characters, then start:

```bash
cd apps/server
node --env-file=.env dist/main.js
```

Open <http://localhost:8080>. Set the same Server URL on your Host and Client, then sign in with the same account. Use an email address as the account name for compatibility with existing clients.

| Variable | Purpose / default |
| --- | --- |
| `DSH_SERVER_ACCOUNT` | Required login account |
| `DSH_SERVER_PASSWORD` | Required; at least 12 characters |
| `DSH_SERVER_PUBLIC_URL` | Browser-facing URL; default `http://localhost:8080` |
| `DSH_SERVER_HOST` | Listen / port-binding address; default `127.0.0.1`, use `0.0.0.0` for LAN access |
| `DSH_SERVER_PORT` | Default `8080` |
| `DSH_SERVER_DATA_FILE` | Default `data/state.json`, relative to the working directory |
| `DSH_SERVER_TRUSTED_PROXY_IPS` | Comma-separated trusted reverse-proxy peer IPs; empty (default) disables forwarded-IP handling |
| `DSH_SERVER_P2P_ENABLED` | Standalone signaling, default `0`. Only `1` enables `/ws/v1/p2p`. |
| `DSH_SERVER_WEBRTC_ENABLED` | Main `/ws/v1/connect` WebRTC, default `1`. Set `0` to disable server-coordinated WebRTC and advertise Relay only (blocking in-band `remote.transport.upgrade.v1` also requires an updated Host plugin or Client). Leaves `/ws/v1/p2p` unchanged. |
| `DSH_SERVER_STUN_URLS` | Comma-separated STUN URLs handed to Host/Client; empty (default) keeps host candidates only |
| `DSH_SERVER_WEBRTC_FALLBACK_TIMEOUT_MS` | WebRTC fallback timeout hint advertised in `hello.ack`, in milliseconds (integer 1–2147483647). Unset or empty uses 3000 for direct-only WebRTC and 12000 otherwise. Clients apply their own timeout rules. |
| `DSH_SERVER_TURN_URLS` | Comma-separated TURN URLs; requires `DSH_SERVER_TURN_SECRET` or `DSH_SERVER_TURN_USERNAME` + `DSH_SERVER_TURN_PASSWORD` |
| `DSH_SERVER_TURN_SECRET` | coturn REST API shared secret; never sent to clients |
| `DSH_SERVER_TURN_USERNAME` | Static TURN username for deployments that cannot use a shared secret; mutually exclusive with `DSH_SERVER_TURN_SECRET` |
| `DSH_SERVER_TURN_PASSWORD` | Static TURN password; must be set together with `DSH_SERVER_TURN_USERNAME` |
| `DSH_SERVER_TURN_TTL_SECONDS` | TURN credential lifetime in seconds, 60–3600, default `300` (applies to short-lived credentials only) |
| `DSH_SERVER_MAX_UPLOAD_BYTES` | Optional TURN/Relay file-transfer limit in bytes, 1–1073741824. Empty keeps the plugin defaults (20 MiB, or 100 MiB for members). LAN/P2P remains capped at 1 GiB by the plugin. |
| `DSH_SERVER_ATTENTION_WEBHOOK_URL` | Optional zero-plaintext blind attention webhook URL; empty (default) disables it. Allows only `https:` or loopback `http://127.0.0.1` / `http://localhost` / `http://[::1]`, rejects embedded credentials, and never follows redirects |
| `DSH_SERVER_DEVICE_PAIRING_ENABLED` | Device QR pairing (`dsh-pairing-v1` / `fragment-ticket-v1`), default `1`. Set `0` to disable `/api/v1/device-pairing/*` and omit `devicePairing` from `/api/v1/auth/oauth/providers` |
| `DSH_SERVER_REFRESH_SLIDING_ENABLED` | Default `0` keeps the initial 30-day deadline. Set to `1` to renew for 30 days on each successful device token rotation. An expired token cannot renew. A stolen token in regular use can stay valid until revocation or the configured limit. |
| `DSH_SERVER_REFRESH_MAX_LIFETIME_DAYS` | Optional with sliding enabled. Set an integer from 30 to 36500 (e.g. `365`) to cap renewed deadlines from initial device authorization. Empty means no cap. Changes apply on rotation and do not rewrite existing deadlines. |

For public access, use an HTTPS reverse proxy and set `DSH_SERVER_PUBLIC_URL` to your domain. The proxy must support WebSocket Upgrade at `/ws/v1/connect` with an idle timeout above 75 seconds.

## Optional standalone P2P signaling

This endpoint is off by default. To offer rendezvous to two external clients, set `DSH_SERVER_P2P_ENABLED=1` in `.env` and forward WebSocket upgrades for `/ws/v1/p2p`. The switch leaves `/ws/v1/connect` and DSH WebRTC, TURN and Relay unchanged. The standalone endpoint shares only `DSH_SERVER_STUN_URLS`. An empty list allows host candidates only. Browser origins must match `DSH_SERVER_PUBLIC_URL`.

The endpoint requires no DSH login. Each peer sends `{"type":"join","roomId":"…","deviceId":"…"}` within five seconds. Use the unpadded base64url encoding of 32 random bytes agreed by both peers or derived locally from a shared key. Supply a persistent random installation UUID as `deviceId`, or omit it for a new identity on every join. The first peer receives `waiting`. Both receive `matched` with their role, session ID and STUN configuration, exchange `offer`, `answer` and `ice`, and send `ready` to end signaling. Rooms last at most 60 seconds. Matching does not authenticate peers. Authenticate each other before sending application data and keep shared keys off the wire.

The existing data volume stores one hashed device observation per join in `<DSH_SERVER_DATA_FILE>.p2p-devices.jsonl` and one summary per closed signaling session in `<DSH_SERVER_DATA_FILE>.p2p-connections.jsonl`. Both files use the same session ID and omit raw device IDs, room IDs, IP addresses, SDP and ICE. They grow until rotated. An abrupt shutdown can leave a session without its final record.

## WebRTC and TURN

### Optional self-hosted STUN

LAN peers can connect using local addresses. Across networks, STUN helps peers discover their public mappings. Direct connectivity still depends on both networks. This example keeps TCP 9443 and adds UDP 9443 on the same IP. Leave the standalone `/ws/v1/p2p` route and TURN disabled if unused.

Start STUN as a separate project in the deployment directory. The default bind address is loopback. The following configuration exposes a public UDP service. Allow UDP 9443 at the cloud firewall and apply source and rate limits as appropriate. The service handles STUN requests only and carries no session traffic.

```bash
printf 'DSH_STUN_BIND=0.0.0.0\nDSH_STUN_PORT=9443\n' > .env.stun
docker compose --env-file .env.stun -p dsh-stun -f compose.stun.yaml up -d
```

Run the probe from a client network with the server's public IPv4 address. On timeout, check UDP ingress, VPN routing and container status. HTTPS reachability alone does not verify UDP.

```bash
DSH_PUBLIC_IP=203.0.113.10 DSH_STUN_PORT=9443 node check-stun.mjs
```

After the probe succeeds, update these entries in the main `.env` and rerun your original `docker compose … up -d --wait` command so Remote and the DSH Go relay load the new settings. A plain `restart` retains the previous container environment.

```dotenv
DSH_SERVER_WEBRTC_ENABLED=1
DSH_SERVER_STUN_URLS=stun:203.0.113.10:9443
DSH_SERVER_WEBRTC_FALLBACK_TIMEOUT_MS=5000
```

Try the 5-second setting above if direct Remote connections regularly hit the default 3-second deadline. This can delay fallback when direct paths are unavailable. A healthy relay may stay active after returning to home Wi-Fi. Once the network settles and the session is idle, disconnect and reconnect to the Host and check for LAN. DSH Go may skip direct attempts for about 45 seconds after a failure. To disable STUN, remove its URL and reapply the main configuration before replacing `up -d` with `down` in the STUN command.

### Connection paths and TURN configuration

The Server coordinates the same four paths as the hosted Server: `LAN -> P2P -> TURN -> Relay`.

- It forwards WebRTC `signal.offer` / `signal.answer` / `signal.ice` between the two devices of an authorized connection, and forwards the initiator's `transport.selected` (including the legacy `lan -> p2p` downgrade for older Hosts).
- It issues short-lived STUN/TURN servers through `GET /api/v1/turn/credentials` only to the two devices of an establishing connection. TURN credentials use the coturn REST API: `username=<expiryUnixSeconds>:<deviceId>`, `credential=base64(HMAC-SHA1(secret, username))`.
- `DSH_SERVER_MAX_UPLOAD_BYTES` optionally overrides the TURN/Relay file-transfer limit. The Server includes it in `connect.incoming`; the Host advertises the effective value to the Client and both enforce it. Leaving it empty preserves the existing 20 MiB / 100 MiB member tiers. LAN/P2P remains 1 GiB because that traffic does not pass through the Server.
- It never sees or decrypts session traffic: WebRTC carries Noise ciphertext directly, TURN only forwards WebRTC packets, and Relay forwards ciphertext over WebSocket.
- Clients fall back to encrypted Relay when WebRTC is unavailable. Empty STUN and TURN lists still allow direct LAN connections through host candidates. Set `DSH_SERVER_WEBRTC_ENABLED=0` to disable server-coordinated WebRTC on `/ws/v1/connect` and advertise `webrtcEnabled: false`. Because the Server blind-forwards Noise ciphertext, also blocking in-band WebRTC upgrades (`remote.transport.upgrade.v1`) requires either an updated Host plugin or an updated Client (auto-mode mobile clients otherwise attempt in-band upgrades against older Host plugins).

Deploy coturn separately with `use-auth-secret` and `static-auth-secret` matching `DSH_SERVER_TURN_SECRET`, open the TURN ports (normally 3478/UDP and TCP plus a relay port range), and point the STUN/TURN URLs at addresses reachable from the Host and Client. The HTTPS reverse proxy is only needed for the control WebSocket and REST API; WebRTC and TURN traffic do not pass through it.

For a TURN deployment that cannot use a shared secret, set `DSH_SERVER_TURN_USERNAME` + `DSH_SERVER_TURN_PASSWORD` instead of `DSH_SERVER_TURN_SECRET` (never both); the Server then hands the static pair to connection participants. Prefer short-lived REST API credentials — static ones are shared by every connection until rotated.

### Rate limiting behind a reverse proxy

By default the Server rate-limits by the socket peer IP and ignores `X-Forwarded-For`. Behind a reverse proxy every connection comes from the proxy, so all clients share one 240/min API limit and one 20/min login limit. Set `DSH_SERVER_TRUSTED_PROXY_IPS` to a comma-separated list of proxy peer IPs to restore per-client limits:

```dotenv
DSH_SERVER_TRUSTED_PROXY_IPS=172.18.0.2,2001:db8::2
```

Only bare IPv4 and IPv6 literals are accepted. Ports (`10.0.0.1:8080`), CIDR ranges (`10.0.0.0/8`) and hostnames make the Server fail at startup; no private network is trusted implicitly. IPv4-mapped IPv6 (`::ffff:127.0.0.1`) is normalized to `127.0.0.1`, so either form matches the same entry.

A request from a trusted peer must carry exactly one `X-Forwarded-For` header whose value is a single IP literal. A missing or duplicate header, a comma-separated list, an `IP:port` value or a hostname is rejected with HTTP 400 `INVALID_MESSAGE`. Requests from any other peer always use their socket IP, so a client cannot spoof a different address by sending the header itself.

The trusted proxy must **overwrite** `X-Forwarded-For` with the real client IP (do not append to or pass through a client-supplied value), and the Server port must not be reachable directly from the public internet, or the trust boundary is bypassed. In Docker the trusted IP is the proxy's address **as seen from the Server container** (check `docker network inspect <network>`), not `127.0.0.1`: inside the container that address is the Server itself. WebSocket upgrades and clients sharing one public NAT IP still share a per-IP limit.

Apply the change with `docker compose up -d --force-recreate server`; `docker compose restart` does not reload environment variables.

## Features

- Device registration, credential refresh, device discovery, Control, WebRTC LAN/P2P/TURN coordination, and end-to-end encrypted Relay.
- Single-process operation with persistent data. Device credentials survive restarts; Web users sign in again. Changing the password requires devices to reauthorize.

Tests: `pnpm --filter @ds-harness-remote/server test`. Cross-machine and long-running validation remain pending. UI sources: [web/UPSTREAM.md](web/UPSTREAM.md).

## Release Tag checks

A release tag must match the versions in the root `package.json` and `packages/plugin/package.json`, for example `v0.4.15`. The Tag workflow runs workspace checks, tests, builds, npm plugin packing, browser-extension packaging, and SHA256 checksums; the Server image is built from the same tag.

Run the checks locally before creating a tag:

```bash
pnpm --filter './packages/**' -r build
pnpm -r check
pnpm -r test
NODE_ENV=production pnpm --workspace-concurrency=1 -r build
node scripts/verify-dsh-plugin.mjs
pnpm --dir packages/plugin pack --pack-destination /tmp/dsh-release-assets
```
