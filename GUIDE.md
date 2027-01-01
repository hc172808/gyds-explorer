# GYDS Network Guide (plain language)

Checked against this repository on 2026-12-31. These steps were written from the code; they have not been run on your servers.

## 1. The three parts

| Part | What it does | Holds coin balances? |
|---|---|---|
| Node (Geth) | Keeps a copy of the blockchain and talks to other nodes | Yes |
| API server (port 3001) | Answers the website and asks a node for data | No |
| Website | The explorer and admin pages people see | No |

**Your nodes do NOT use the website or the API server to sync.** Do not set the UI server as the "API server" on every node. Nodes talk to each other directly. The API server asks one node for information.

```
 Server 1: MAIN node  <---- port 30303 ---->  Server 2: RPC node (port 8545, local)
                                              + API server
                                              + website
                                                    ^
                                                    |  https://yourdomain.com/api/rpc
                                              Wallets and visitors

 Server 3 and up (optional): BOOST, FULL or VALIDATOR nodes
```

## 2. How it all connects (and what JSON-RPC is)

There are two different kinds of connection:

- **P2P (port 30303, TCP and UDP):** node to node. This is how blocks and transactions are shared.
- **JSON-RPC (port 8545 HTTP, port 8546 WebSocket):** app to node. It is a simple question-and-answer language. A wallet or website asks "what is this balance?" and the node replies.

Example question, run on a server that has a node:

```bash
curl -s -X POST http://127.0.0.1:8545 -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}'
```

Other common questions: `eth_chainId` (which network), `eth_getBalance` (how many coins), `eth_sendRawTransaction` (send a signed payment).

## 3. How every node knows how many coins people have

1. Every node starts from the same `genesis.json` file (the first block, with the starting balances).
2. When someone sends coins, the transaction is passed from node to node.
3. The MAIN node (or an approved validator) puts it into a block.
4. Every node receives the block and does the same math, so they all end up with the same balances.

No website or database has to tell them. The total supply is 3,000,000,000 GYDS. By default 1,000,000 goes to the founder wallet and the rest goes to the MAIN node's signing account. Move most of that to a wallet that is not kept on a server.

## 4. Node types

| Type | What it is for | How many | Do you need it? |
|---|---|---|---|
| main | Makes blocks. Keep its RPC private | Exactly 1 | Yes |
| rpc | Answers the website and wallets | 1 or more | Yes |
| boost | A backup RPC node. It is **not** a hub | 0 or more | Optional |
| full | An extra private copy of the chain | 0 or more | Optional |
| validator | Also makes blocks, after the MAIN node approves it | 0, or add 2 (see 5E) | Optional |
| lite | **Does not work** in the Geth version used here (1.13.15) | 0 | No |

Every other node is given the **MAIN node's enode address** (its network address card). Nodes do **not** need to connect to the boost node, and the boost node is not a middle step to the main node.

## 5. Setup, one node type at a time

Set them up in this order: **5A MAIN**, then **5B RPC**, then any optional ones.

Put **one node on each server**. The script stops if the server already has blockchain data.

### Do this first on every new server

```bash
sudo apt-get update && sudo apt-get install -y git curl ca-certificates
sudo git clone https://github.com/hc172808/gyds-explorer.git /var/www/gyds-explorer
cd /var/www/gyds-explorer
sudo chmod +x deploy.sh node-setup.sh update.sh check-services.sh
```

If the folder already exists, just run `cd /var/www/gyds-explorer`.

The setup script turns on a firewall and allows the normal SSH port (22). If you log in on a different port, allow it first (`sudo ufw allow YOUR_PORT/tcp`) or you can be locked out.

### Questions the script may ask

| Question | What to do |
|---|---|
| Friendly name for this node | Press Enter, or type a name |
| P2P firewall scope | Press Enter (public) |
| MAIN node IP address | Server 1's IP |
| MAIN node enode URL | The text from `sudo gyds-enode` on Server 1 |
| Path to genesis.json | Only if you skipped the copy step: the file's location |

If you run `sudo ./node-setup.sh` with no `NODE_TYPE`, it shows a menu: 1 main, 2 full, 3 lite, 4 rpc, 5 boost, 6 validator.

### 5A. MAIN node (Server 1)

Replace `0xYOUR_WALLET_ADDRESS` with your own wallet address.

```bash
sudo NODE_TYPE=main ADMIN_WALLET=0xYOUR_WALLET_ADDRESS ./node-setup.sh
sudo gyds-enode
```

- It also asks for a label for the admin wallet. Press Enter.
- A warning that it could not reach the explorer API is normal here, because the website is on Server 2.
- Copy the `enode://...` text. Every other node needs it.
- **Do section 6 now**, before connecting other servers.
- Back up `/var/lib/gyds/keystore` and `/etc/gyds` somewhere offline.

### 5B. RPC node with website and API (Server 2)

Install the website first. Use the same founder wallet address, and answer **N** when it asks to set up a node.

```bash
sudo ./deploy.sh yourdomain.com
```

Copy the genesis file from Server 1:

```bash
sudo mkdir -p /etc/gyds
sudo scp root@SERVER1_IP:/etc/gyds/genesis.json /etc/gyds/genesis.json
```

Install the node:

```bash
sudo NODE_TYPE=rpc PUBLIC_RPC=no MAIN_NODE_IP=SERVER1_IP \
  MAIN_NODE_ENODE='enode://PASTE_FROM_SERVER_1' ./node-setup.sh
```

Check it (see "Check any new node" below). Then open `https://yourdomain.com/admin`, go to **Nodes**, and add `http://127.0.0.1:8545` with type **rpc**. This makes the website use your own node first.

**If `scp` as root is refused:** on Server 1 run `sudo cp /etc/gyds/genesis.json /tmp/genesis.json && sudo chmod 644 /tmp/genesis.json`. Then on the new server run:

```bash
scp YOUR_USER@SERVER1_IP:/tmp/genesis.json /tmp/genesis.json
sudo mkdir -p /etc/gyds
sudo cp /tmp/genesis.json /etc/gyds/genesis.json
```

The genesis file is not secret. This works for every node type below too.

### 5C. FULL node (optional)

A private extra copy of the chain. The website and wallets do not use it.

Do "Do this first on every new server", then:

```bash
sudo mkdir -p /etc/gyds
sudo scp root@SERVER1_IP:/etc/gyds/genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=full MAIN_NODE_IP=SERVER1_IP \
  MAIN_NODE_ENODE='enode://PASTE_FROM_SERVER_1' ./node-setup.sh
```

Nothing else to do. Its RPC stays private on that server.

### 5D. BOOST node (optional backup for Server 2)

Do "Do this first on every new server", then:

```bash
sudo mkdir -p /etc/gyds
sudo scp root@SERVER1_IP:/etc/gyds/genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=boost MAIN_NODE_IP=SERVER1_IP \
  MAIN_NODE_ENODE='enode://PASTE_FROM_SERVER_1' ./node-setup.sh
```

A boost node is open to the whole internet by default. Allow only Server 2 to ask it questions:

```bash
sudo ufw delete allow 8545/tcp
sudo ufw delete allow 8546/tcp
sudo ufw allow from SERVER2_IP to any port 8545 proto tcp
```

Wait until it has caught up. Then in **Admin > Nodes** add `http://BOOST_SERVER_IP:8545` with type **boost**. If one node stops answering, the website tries another.

### 5E. VALIDATOR nodes (optional)

**Read this before you start.** Your MAIN node is block maker number 1. If you approve only one validator you have 2, and if either one stops, **the whole chain stops**. So prepare **two** validator servers and add both.

On each of the two new servers, do "Do this first on every new server", then:

```bash
sudo mkdir -p /etc/gyds
sudo scp root@SERVER1_IP:/etc/gyds/genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=validator MAIN_NODE_IP=SERVER1_IP \
  MAIN_NODE_ENODE='enode://PASTE_FROM_SERVER_1' ./node-setup.sh
```

- When asked for a validator address, press Enter to create one.
- Choose a password. Nothing shows while you type. Save it somewhere safe.
- Write down the `0x...` validator address shown at the end. Call them A and B.
- Back up `/var/lib/gyds/keystore`.

Wait until **both** have caught up with the MAIN node. Then approve them:

1. On **Server 1**, run `sudo gyds-console` and type `clique.propose("ADDRESS_A", true)`
2. Wait a few blocks. `clique.getSigners()` should now list A.
3. In the same Server 1 console, type `clique.propose("ADDRESS_B", true)`
4. On **validator A**, run `sudo gyds-console` and type `clique.propose("ADDRESS_B", true)`
5. Wait a few blocks. `clique.getSigners()` should list 3 addresses.

Do steps 1 to 5 in one sitting, and keep all three servers running. Never put a validator on the website server.

### 5F. LITE node: do not use

The script still offers it, but light mode does not work in this Geth version. Use an **RPC** node (5B) instead.

### Check any new node

```bash
sudo gyds-status
sudo gyds-peers
sudo gyds-console
```

Inside the console, type `eth.blockNumber` and compare it with the MAIN node. They should be almost the same. `eth.syncing` should be `false`. Type `exit` to leave.

If there are no peers, open port 30303 (TCP and UDP) in your hosting firewall on both servers. You can also type `admin.addPeer("enode://...")` in the console. That lasts only until the node restarts. (`gyds-add-bootnode` writes `static-nodes.json`, which this Geth version ignores.)

### Everyday commands (on any node server)

| Command | What it does |
|---|---|
| `sudo gyds-status` | Is it running? |
| `sudo gyds-logs` | Watch what it is doing (Ctrl+C to stop watching) |
| `sudo gyds-restart` | Restart it |
| `sudo gyds-stop` / `sudo gyds-start` | Stop or start it |
| `sudo gyds-peers` | How many nodes it is connected to |
| `sudo gyds-enode` | Show this node's address card |

## 6. Protect the MAIN node (required)

The setup script turns on a signing control feature (`clique`) that the website's RPC forwarding does not block. If the API server can reach the MAIN node, an outsider may be able to change who is allowed to make blocks. Turn it off for web requests. On Server 1:

```bash
sudo sed -i 's/txpool,debug,clique,admin/txpool,debug,admin/' /etc/systemd/system/gyds-node.service
sudo systemctl daemon-reload
sudo systemctl restart gyds-node
```

Check it. The answer must **not** list `clique`:

```bash
curl -s -X POST http://127.0.0.1:8545 -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"rpc_modules","params":[],"id":1}'
```

You can still use the signing controls from `sudo gyds-console`. **Repeat this step if you ever rebuild the MAIN node.**

## 7. Founder and admin

- The **founder wallet** controls the website admin pages at `https://yourdomain.com/admin` (open it in a normal browser tab). Set it before you share the website address.
- The **MAIN node's signing account** controls the blockchain itself.
- To add more block makers, follow 5E.
- Run 1 or 3 block makers. Never exactly 2, because if one stops, the chain stops.

## 8. Wallet settings for your users

| Setting | Value |
|---|---|
| Network name | GYDSChain |
| RPC URL | `https://yourdomain.com/api/rpc` |
| Chain ID | 198282 |
| Symbol | GYDS |
| Block explorer | `https://yourdomain.com` |

Use the public HTTPS RPC saved in Admin → Node Settings → Wallet RPC URLs.
Open `/wallet/setup` for the current copyable details. The app switches to an
existing wallet network first. If its RPC is outdated, edit the saved network's
RPC in your wallet; do not repeatedly import duplicate networks.

## 9. Why the coin logos do not show

### GYDS (the main coin)

Wallets do not take a new network's main coin logo just because your website offers one. MetaMask accepts the logo address when the network is added but does not use it. Trust Wallet shows icons only for networks it has verified. Changing your server will not fix this.

### GYD (the token)

The GYD logo can only be offered after a real Mainnet token exists. Do not deploy
the generic owner-mintable template as the collateral-backed GYD protocol.
Protocol deployment remains blocked until the controller, collateral, pricing,
governance and independent review requirements are complete and you approve it.

For an already approved deployment:

1. Use the contract address from the successful deployment receipt, not a wallet
   address or a pending transaction. Retain the transaction hash and chain ID.
2. Sign in as an authorized administrator, open Coins and save the GYD contract
   address. The server checks Mainnet `198282`, deployed bytecode, name `GYD`,
   symbol `GYD`, six decimals and readable total supply before saving it.
3. Open `/tokens/gyd` to see the saved contract and verified on-chain details.
4. Open `/wallet/setup`. Add the network, then use **Add GYD token**. The combined
   **Add network, then GYD** action asks for both approvals in order. Neither
   action sends funds or mints tokens.
5. If token import is unsupported, use **Copy GYD import details** in your
   wallet's manual token-import screen. Switch to Mainnet first.

The saved public address takes precedence over `VITE_GYD_TOKEN_ADDRESS`; changing
Coins does not require rebuilding the explorer. Metadata verification does not
prove collateral backing, a $1 trading price, audit completion or redeemability.
Never send funds to the token contract as though it were your wallet.

Public machine-readable metadata: `/api/coin-settings/wallet-metadata?network=mainnet`
and `?network=testnet`. These documents use saved public RPC settings, omit
private nodes and include GYD only after metadata validation. Testnet never
includes Mainnet GYD. Registry publication is separate from wallet import.

See [Wallet release and registry guide](docs/WALLET_RELEASE.md) for the support
matrix, troubleshooting and submission packet checklist.

Note: the GYD logo artwork spells "CURRRENCY" with three Rs. Fix the image before you promote it.

## 10. Safety rules

- Update with `sudo ./update.sh`.
- Never type `YES` to the `deploy.sh` reset question on a live network.
- Never share private keys or password files.
- Keep ports 3001, 5432 and 6060 closed to the internet.
