# GYDS Explorer server setup

This guide covers a clean Ubuntu 22.04 server running the explorer, its optional
API/indexer services, and a GYDS node. The deployment keeps the existing npm
workspace layout and uses Nginx for the browser UI.

## 1. What listens on each port

| Port | Service | Public? |
| --- | --- | --- |
| 80/tcp | Nginx explorer UI | Yes |
| 8080/tcp | Nginx direct UI alias (default) | Yes, optional |
| 443/tcp | Nginx HTTPS, when a domain/SSL is configured | Yes |
| 3001/tcp | API | No; Nginx proxies `/api/` locally |
| 3002/tcp | Feature-gate service, if installed | No |
| 30303/tcp + udp | GYDS peer-to-peer traffic | Yes for nodes |
| 8545/tcp | GYDS HTTP JSON-RPC | Only for `rpc`, `boost`, `full`, or `lite` nodes |
| 8546/tcp | GYDS WebSocket RPC | Only for `rpc`, `boost`, `full`, or `lite` nodes |
| 5432/tcp | PostgreSQL | No |
| 6060/tcp | Node metrics | No |
| 8008/tcp | pgAdmin's local Apache backend (only with `--with-pgadmin`) | No; use `/pgadmin4/` through Nginx |

The frontend is a static build. `PORT=8080` during `npm run build` does not
start a web server. After deployment, use either:

- `http://YOUR_SERVER_IP/`
- `http://YOUR_SERVER_IP:8080/` (the direct web-port alias)

If you choose a different direct port, use `--web-port=PORT` and use that port
in the second URL.

## 2. Clean explorer deployment

Install the required tools and clone the repository:

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates
sudo git clone https://github.com/hc172808/gyds-explorer.git /var/www/gyds-explorer
cd /var/www/gyds-explorer
sudo chmod +x deploy.sh node-setup.sh check-services.sh update.sh
```

Deploy the UI with the default ports:

```bash
sudo ./deploy.sh
```

Deploy with a domain and direct UI port:

```bash
sudo ./deploy.sh example.com --web-port=8080
```

The script installs Node.js 22.18 or newer, local PostgreSQL, Nginx, PM2, and
the workspace dependencies. It prompts for the public Founder wallet address,
builds the frontend and current API, creates `/var/www/gyds-explorer/dist`,
writes the server `.env`, configures Nginx, and prints the final URLs. It does
**not** install or configure Supabase.

pgAdmin is optional and is not installed by the normal command. To explicitly
install it and expose it at `/pgadmin4`, run:

```bash
sudo ./deploy.sh --with-pgadmin
```

The `--with-pgadmin` option installs `pgadmin4-web`, configures Apache on its
private port `8008`, adds the Nginx `/pgadmin4/` proxy, and writes generated
pgAdmin credentials to `.env`. `--no-web --with-pgadmin` skips pgAdmin because
there is no web interface to proxy it through.

The script asks whether to install a blockchain node. Answer `N` if this
machine should only host the explorer. The API is required: browser RPC calls,
wallet sessions, node settings, and admin features use it. Configure a reachable
Mainnet RPC in Admin → Nodes or set `GYDS_REMOTE_RPC_URL` and
`GYDS_REMOTE_RPC_URL_2` in the API server's `.env`. Leave those values blank
rather than relying on an unverified public endpoint.

## 2a. What `update.sh` does

`update.sh` pulls the selected Git branch with a fast-forward-only update,
installs workspace dependencies unless `--skip-deps` is supplied, applies the
additive automatic-update settings table, builds the frontend and API unless
`--skip-build` is supplied, restarts existing PM2 services and reloads Nginx
unless `--no-restart` is supplied, then runs the health check. It refuses to
stash or overwrite a dirty Git checkout.

Run a manual update from the application directory:

```bash
cd /var/www/gyds-explorer
sudo ./update.sh
```

The deployment and update scripts install a monthly systemd timer. It is
**disabled by default** and does nothing until an admin enables it in
**Admin → Auto Updates**. When enabled, the timer applies available Ubuntu
package upgrades, pulls the latest Git code, rebuilds the web/API apps, restarts
services, and checks health on the 15th of each month at 03:00
America/Guyana time. Package upgrades do not remove packages or automatically
reboot the server; if `/var/run/reboot-required` appears, plan a maintenance
reboot. A missed run is made up after the server starts again. Inspect the timer
and update log with:

```bash
sudo systemctl list-timers gyds-explorer-auto-update.timer
sudo journalctl -u gyds-explorer-auto-update.service --no-pager
sudo tail -n 100 /var/log/gyds-explorer-update.log
```

The API service root (`/` or `/api`) returns a JSON status response. The
explorer website root (`/`) should be served by Nginx from the built `dist`
directory; if a browser shows an API response instead, check that the domain
points at Nginx rather than the API port.

If pgAdmin was already installed on a server, `update.sh` leaves it installed
but does not configure, upgrade, or remove it. A normal `deploy.sh` rerun
without `--with-pgadmin` will not install pgAdmin and will remove the
pgAdmin proxy from the newly generated Nginx config; it will not uninstall an
existing pgAdmin package.

## 3. Verify the UI and firewall

Run the local health check:

```bash
cd /var/www/gyds-explorer
sudo bash check-services.sh
sudo nginx -t
sudo systemctl status nginx --no-pager
sudo ss -ltnp | grep -E ':(80|8080)\b'
curl -f http://127.0.0.1/
curl -f http://127.0.0.1:8080/
```

The installer runs this same check automatically before it prints a successful
deployment summary. It reports every configured port, whether it is listening
locally, and the active UFW rules. It deliberately keeps the API, database,
metrics, and pgAdmin backend ports private; use the `/api/` and `/pgadmin4/`
paths through the explorer URL instead of opening those backend ports.

From a different computer, test the public path:

```bash
nc -vz YOUR_SERVER_IP 80
nc -vz YOUR_SERVER_IP 8080
curl -f http://YOUR_SERVER_IP/
curl -f http://YOUR_SERVER_IP:8080/
```

If local `curl` works but the remote test fails, open the same ports in the
cloud provider's firewall/security group. On Ubuntu with UFW, the deployment
opens SSH, 80, and the configured direct web port. Check it with:

```bash
sudo ufw status verbose
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 8080/tcp
```

Do not open 3001, 3002, 5432, 6060, or 8008 to the internet. Only open 8545
and 8546 when this machine is intentionally a public RPC node.

### Re-running the deployment

Running `deploy.sh` against an existing deployment asks whether to reset the
generated state. Type `YES` only when a clean installation is intended. A
confirmed reset stops the managed PM2 services and GYDS node, drops and
recreates the explorer database, removes GYDS chain data, genesis, keystores,
node configuration, logs, backups, and the node systemd unit, then continues
through node setup again. The application source directory is retained.

Answer anything other than `YES` to preserve the database and node data. A
reset is destructive and cannot recover indexed data or node keys without an
external backup.

### Blank page or connection refused

Run these commands in order:

```bash
sudo systemctl status nginx --no-pager -l
sudo nginx -t
sudo journalctl -u nginx -n 100 --no-pager
sudo ss -ltnp | grep -E ':(80|8080)\b'
sudo bash /var/www/gyds-explorer/check-services.sh
```

Common causes are using port 8080 before deploying the Nginx alias, a cloud
firewall rule that allows neither 80 nor 8080, or Nginx failing its config
test. The app is not served by a Node process in production; `pm2 list` will
show API/indexer processes, not the UI.

## 4. Optional API and indexer checks

The API is intentionally local and is reached through Nginx:

```bash
curl -f http://127.0.0.1:3001/api/health
pm2 list
pm2 logs gyds-api --lines 100
pm2 logs gyds-indexer --lines 100
```

The generated `.env` contains a random API signing secret. Do not replace it
with a public value or commit the file.

## 5. GYDS node roles

The current GYDS genesis created by `node-setup.sh` uses **Clique
proof-of-authority**. A `validator` in this repository is a Clique authority
that signs blocks after the MAIN node authorizes its address. It is **not
proof-of-stake staking** and it does not earn rewards through a staking
contract.

That distinction matters: enabling `--mine` on the existing Clique genesis
cannot turn it into proof-of-stake. True staking requires a coordinated
protocol/genesis change across the whole network, validator deposit/reward
rules, and a migration plan. Do not change one node's consensus settings on a
live network.

There is no PoS miner URL in this deployment. Wallet and website RPC is for
reading chain data and submitting transactions; validator nodes connect to
other nodes over P2P. A future PoS design must define its validator client,
staking/finality rules, block slots, and attack assumptions before publishing
any miner-facing endpoint. Firewalls can limit network access, but they cannot
by themselves prevent a validator majority from controlling consensus.

### VPN-only node peering

The installer can advertise a VPN address and restrict P2P ingress to a VPN
interface and subnet. Use the same reachable VPN mesh on every participating
server, but set each node's own `P2P_ADVERTISE_IP` to that server's VPN IPv4
address. The VPN interface name and subnet must match the actual VPN on each
host; examples such as `wg0` and `10.20.0.0/24` are placeholders.

Set these values in `node.env` before setup, or answer the installer prompts:

```dotenv
P2P_FIREWALL_SCOPE=vpn
P2P_VPN_INTERFACE=wg0
P2P_VPN_CIDR=10.20.0.0/24
P2P_ADVERTISE_IP=10.20.0.10
PUBLIC_RPC=no
# Optional, only when a different VPN-connected API server needs direct RPC:
# RPC_VPN_BIND_IP=10.20.0.10
```

Use a different `P2P_ADVERTISE_IP` on each server. Set `MAIN_NODE_IP` and each
peer's enode host to the VPN-reachable address. `RPC_VPN_BIND_IP` is optional:
without it, HTTP/WS RPC stays on localhost; when set on a FULL, LITE, RPC, or
BOOST node, RPC binds to that VPN address and UFW allows it only from the
configured VPN subnet. MAIN and validator RPC remains localhost-only.

The installer removes simple broad UFW allow rules for P2P/RPC when switching
to the VPN scope, then installs interface/subnet-scoped rules. It cannot change
cloud-provider firewall rules or remove custom rules with other sources.
The installer still allows SSH so it does not unexpectedly disconnect the
operator; restrict SSH in the provider firewall to your management IPs or VPN
after confirming you can administer the host over that path.
Inspect both firewalls after setup:

```bash
sudo gyds-enode
sudo gyds-peers
sudo ufw status numbered
```

Confirm the enode advertises the VPN IP before giving it to another node. If
you change a VPN interface or subnet later, remove stale rules in both UFW and
the provider firewall.

### MAIN node (one per network)

Run this once on the authority server:

```bash
sudo NODE_TYPE=main ./node-setup.sh
sudo gyds-enode
sudo cp /etc/gyds/genesis.json /secure/location/genesis.json
```

Keep `/etc/gyds/account-password.txt`, the node key, and `genesis.json`
private. Give other node operators the exact matching genesis file and the
MAIN node's enode URL, not the account password or private key.

### FULL node

A FULL node keeps a complete chain replica and syncs from MAIN. It is useful
for operators who need local history or want to provide a trusted upstream to
lite nodes:

```bash
sudo install -o root -g root -m 600 genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=full \
  MAIN_NODE_IP=MAIN_PUBLIC_IP \
  MAIN_NODE_ENODE='enode://PUBLIC_KEY@MAIN_PUBLIC_IP:30303' \
  ./node-setup.sh
sudo gyds-status
sudo gyds-console
eth.syncing
eth.blockNumber
```

Open `30303/tcp` and `30303/udp` only to the intended peers (or only on the VPN
interface when using VPN scope). RPC defaults to localhost. Set `PUBLIC_RPC=yes`
only if you deliberately want it bound to all interfaces; for VPN access, set
`RPC_VPN_BIND_IP` instead.

### LITE node

A LITE node stores reduced state and exposes an RPC endpoint for wallets and
websites. It should peer with one or more FULL nodes:

```bash
sudo install -o root -g root -m 600 genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=lite \
  FULL_NODE_IPS='FULL_PUBLIC_IP' \
  MAIN_NODE_ENODE='enode://FULL_NODE_PUBLIC_KEY@FULL_PUBLIC_IP:30303' \
  ./node-setup.sh
sudo gyds-status
sudo gyds-console
eth.syncing
```

Add additional FULL node enodes to
`/var/lib/gyds/geth/static-nodes.json`, then run `sudo gyds-restart`.
By default, LITE HTTP/WS RPC binds to localhost. Set `RPC_VPN_BIND_IP` to make
it reachable from a VPN-connected API server, or deliberately set
`PUBLIC_RPC=yes` for broad access. Configure the API server's
`GYDS_REMOTE_RPC_URL` or add the node through Admin → Nodes. Keep browser
settings on the same-origin `/api/rpc` proxy; do not put upstream node URLs in
`VITE_RPC_URL`. For public use, expose only a protected HTTPS RPC endpoint.

### RPC node

An RPC node is a FULL-sync/archive node intended to serve wallets, explorers,
and other clients:

```bash
sudo install -o root -g root -m 600 genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=rpc \
  MAIN_NODE_IP=MAIN_PUBLIC_IP \
  MAIN_NODE_ENODE='enode://PUBLIC_KEY@MAIN_PUBLIC_IP:30303' \
  ./node-setup.sh
sudo gyds-status
sudo gyds-console
eth.syncing
```

For a deliberately public RPC node, open `30303/tcp`, `30303/udp`,
`8545/tcp`, and `8546/tcp` in both UFW and the cloud firewall. Test it from
another machine:

```bash
curl -sS -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' \
  http://SERVER_IP:8545
```

Use `https://` and `wss://` behind a domain/reverse proxy when wallets will
connect from a browser. Browsers and wallet extensions commonly reject
insecure RPC URLs on public hostnames.

### BOOST node

A BOOST node is a second, dedicated full-sync/archive RPC node used as the
explorer's failover endpoint. It runs the same Geth profile as an RPC node but
is recorded separately in the Admin Dashboard so it can be managed and tested
independently:

```bash
sudo install -o root -g root -m 600 genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=boost \
  MAIN_NODE_IP=MAIN_PUBLIC_IP \
  MAIN_NODE_ENODE='enode://PUBLIC_KEY@MAIN_PUBLIC_IP:30303' \
  ./node-setup.sh
sudo gyds-status
```

After it is reachable through HTTPS, configure it in Admin → Nodes as the
**Boost node RPC URL**, or set `GYDS_REMOTE_RPC_URL_2` in the API server's
`.env`. The browser continues to call the API proxy:

```dotenv
VITE_RPC_URL=/api/rpc
VITE_RPC_URL_2=/api/rpc
```

### Hosting the explorer UI and nodes separately

The web UI sends requests to the API server; the API server connects to the
configured node RPC endpoints. These can be on different machines:

1. Build the web UI with `VITE_API_BASE_URL` set to the API server origin, for
   example `https://api.example.com` or `https://api.example.com/api`. The
   default `/api` is for UI and API served on the same origin. The legacy
   `VITE_FEATURE_GATE_URL` setting is still accepted.
2. On the API server, optionally set
   `CORS_ALLOWED_ORIGINS=https://explorer.example.com` to allow that UI origin.
   Use HTTPS for public deployments.
3. In Admin → Nodes, choose whether each node is on the API server or on a
   remote server. A local URL such as `http://127.0.0.1:8545` is resolved from
   the API server, not the user's browser. For a remote node, enter an
   HTTP(S) RPC URL that the API server can reach. The block indexer reads these
   saved node URLs from PostgreSQL and accepts only chain ID 198282.

Do not expose a node's raw RPC or admin interface publicly without a protected
HTTPS proxy, access controls, and rate limiting.

The same setup can be started through the deployment script:

```bash
sudo ./deploy.sh --node-only --node-type=boost
# or
sudo ./deploy.sh --boost-node
```

### Validator authority node

Copy the exact MAIN genesis file to the validator server, then run:

```bash
sudo install -o root -g root -m 600 genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=validator \
  MAIN_NODE_IP=MAIN_PUBLIC_IP \
  MAIN_NODE_ENODE='enode://PUBLIC_KEY@MAIN_PUBLIC_IP:30303' \
  ./node-setup.sh
```

The script creates a local validator account when no address is supplied. On
an existing installation, set `VALIDATOR_ADDRESS` to the account already in
`/var/lib/gyds/keystore`; the script refuses to start with an address that is
not present in that keystore. The password is stored only in
`/etc/gyds/validator-password.txt` with mode 600.

On the MAIN node, authorize the validator through the local geth console:

```bash
sudo gyds-console
clique.propose("VALIDATOR_ADDRESS", true)
clique.getSigners()
```

Then verify the validator:

```bash
sudo gyds-status
sudo gyds-peers
sudo gyds-console
eth.syncing
eth.mining
eth.blockNumber
```

The validator must be synchronized and authorized before it can seal blocks.
Open only `30303/tcp` and `30303/udp` to the validator; its HTTP RPC remains
bound to localhost by design.

## 6. Wallet login and admin setup

The public **Connect Wallet** flow accepts any wallet after it signs a
one-time message. The **Admin Login** dialog additionally requires that the
wallet address exists as an active row in `admin_wallets`.

First, open the explorer directly in a browser tab, not inside an embedded
preview. Wallet extensions refuse `eth_requestAccounts` and signature
requests from many embedded iframes. Use the same origin as the API, for
example `http://SERVER_IP/` or the published HTTPS domain.

Then seed the public address that will sign in:

On a fresh deployment, `deploy.sh` can seed an operator-controlled public
wallet as Founder. It does not need that wallet's private key. On an existing
install, use:

```bash
cd /var/www/gyds-explorer
ADMIN_WALLET=0xYOUR_PUBLIC_WALLET_ADDRESS \
ADMIN_WALLET_LABEL=Founder \
npm run seed:admin --workspace=@workspace/api-server
```

Confirm the API and database are running before trying again:

```bash
curl -f http://127.0.0.1:3001/api/health
pm2 logs gyds-api --lines 100
```

Never put a private key in the server environment. Only the public wallet
address is seeded; the wallet extension signs the nonce locally. If sign-in
returns `Wallet not authorized`, seed the exact address currently selected in
the wallet. If it returns `No nonce found` or the API is unreachable, check
the API health command, `DATABASE_URL`, and the API/JWT/session secret.

### Importing an admin wallet generated by node setup

If you pressed Enter at the MAIN node's admin-wallet prompt, the installer
created a separate encrypted admin keystore. It is not the MAIN block signer.
The configured admin address is in `/etc/gyds/node.env`; the keystore is in
`/var/lib/gyds/keystore`, and its password is in
`/etc/gyds/admin-password.txt`. Geth 1.13 does not provide a supported
plaintext-key export command, so this project includes a local helper that
decrypts only the configured `ADMIN_WALLET` with the existing ethers dependency.

Run it from the deployment directory. It asks you to confirm the exact admin
address, then reads the protected password file without displaying its contents:

```bash
cd /var/www/gyds-explorer
sudo npm run gyds:export-admin-key -- --out /dev/shm/gyds-admin-key.txt
```

The helper refuses to export `MAIN_ACCOUNT`, does not overwrite an existing
file, and writes mode `0600` outside the project. Import the key from that
temporary file into your wallet's **Import account** flow, then remove it:

```bash
sudo cat /dev/shm/gyds-admin-key.txt
```

The `cat` command displays a plaintext private key; copy it directly into your
wallet's private-key import screen and never into chat, email, screenshots, or
websites. After the wallet import succeeds, remove the temporary file:

```bash
sudo rm -f /dev/shm/gyds-admin-key.txt
```

The file is plaintext while it exists. For a future fresh setup, entering a
wallet address you already control avoids creating a server-side admin
keystore at all.

## 7. Node port rules

The installer defaults P2P to public scope for compatibility. For public
Internet peers, allow:

```bash
sudo ufw allow 30303/tcp
sudo ufw allow 30303/udp
```

For VPN-only peering, configure `P2P_FIREWALL_SCOPE=vpn`, the VPN interface,
the VPN peer subnet, and that node's VPN IP in `P2P_ADVERTISE_IP`. Do not leave
broad `30303` rules in the provider firewall.

Keep RPC ports `8545/tcp` and `8546/tcp` private by default. For an
intentionally public RPC node, prefer a protected HTTPS/WSS reverse proxy with
rate limiting and method restrictions rather than exposing the raw ports.
`PUBLIC_RPC=yes` explicitly opens both ports broadly. For a separate API server
on the VPN, set `RPC_VPN_BIND_IP` and keep `PUBLIC_RPC=no`.

The health check distinguishes validator nodes from public RPC nodes and does
not report localhost-only validator RPC as a failure.

## 8. Updates and rollback-safe checks

Update the server with:

```bash
cd /var/www/gyds-explorer
sudo ./update.sh
sudo bash check-services.sh
```

If an update reports a failed build, fix that before restarting services.
Inspect `nginx -t`, `pm2 list`, `pm2 logs`, and the systemd node journal rather
than opening additional ports.

## 9. Fix nodes showing Disconnected / wallet RPC repair

If nodes work when tested directly but Admin → Nodes shows Disconnected or
wallets import the hosted `app.netlifegy.com` RPC, update the code and run the
repair script on the server:

```bash
cd /var/www/gyds-explorer
sudo ./update.sh
sudo ./fix-nodes-connectivity.sh --url https://your-domain.com
```

What the script does:

- Enables every feature gate once (disable any of them later in the UI at
  `/feature-gates`).
- Probes every node's RPC URL from the server and writes the correct
  `connected` / `disconnected` status to PostgreSQL.
- Sets `wallet_rpc_mainnet` / `wallet_rpc_testnet` to
  `https://your-domain.com/api/rpc?network=...` so wallet imports go through this
  server's node catalog instead of the hosted fallback.
- Restarts `gyds-api` and checks `/api/feature-gates`, `/api/nodes`, and the
  mainnet RPC proxy.

Use `--url` when the public address is not auto-detected. Use `--features-only`
or `--nodes-only` to run one part, and `--no-restart` to skip the PM2 restart.
Wallets cache the RPC URL from the first import: after running the script,
remove and re-add the network (or edit its RPC URL) in the wallet extension.
