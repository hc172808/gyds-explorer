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

 Server 3 (optional): BOOST node, a backup for Server 2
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

| Type | Use it for |
|---|---|
| main | Makes blocks. Have exactly one. Keep its RPC private |
| rpc | Answers the website and wallets. Recommended |
| boost | A backup RPC node. It is **not** a hub |
| full | Optional extra copy of the chain |
| validator | Makes blocks after the MAIN node approves it |
| lite | **Do not use.** Light mode does not work in the Geth version used here (1.13.15) |

Every node is given the **MAIN node's enode address** (its network address card). Nodes do **not** need to connect to the boost node, and the boost node is not a middle step to the main node.

## 5. Setup

### On every server

```bash
sudo apt-get update && sudo apt-get install -y git curl ca-certificates
sudo git clone https://github.com/hc172808/gyds-explorer.git /var/www/gyds-explorer
cd /var/www/gyds-explorer
sudo chmod +x deploy.sh node-setup.sh update.sh check-services.sh
```

### Server 1: MAIN node

Replace `0xYOUR_WALLET_ADDRESS` with your own wallet address.

```bash
sudo NODE_TYPE=main ADMIN_WALLET=0xYOUR_WALLET_ADDRESS ./node-setup.sh
sudo gyds-enode
```

Copy the `enode://...` text that is shown. **Then do section 6 right away.** Back up `/var/lib/gyds/keystore` and `/etc/gyds` somewhere offline.

### Server 2: website, API and RPC node

```bash
sudo ./deploy.sh yourdomain.com
```

Use the same founder wallet address. Answer **N** when it asks to set up a node. Then:

```bash
sudo mkdir -p /etc/gyds
sudo scp root@SERVER1_IP:/etc/gyds/genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=rpc PUBLIC_RPC=no MAIN_NODE_IP=SERVER1_IP \
  MAIN_NODE_ENODE='enode://PASTE_FROM_SERVER_1' ./node-setup.sh
```

### Server 3 (optional): BOOST backup

```bash
sudo mkdir -p /etc/gyds
sudo scp root@SERVER1_IP:/etc/gyds/genesis.json /etc/gyds/genesis.json
sudo NODE_TYPE=boost MAIN_NODE_IP=SERVER1_IP \
  MAIN_NODE_ENODE='enode://PASTE_FROM_SERVER_1' ./node-setup.sh
sudo ufw delete allow 8545/tcp
sudo ufw delete allow 8546/tcp
sudo ufw allow from SERVER2_IP to any port 8545 proto tcp
```

Then in **Admin > Nodes** add `http://SERVER3_IP:8545` with type **boost**.

### Check that the nodes are connected

```bash
sudo gyds-peers
sudo gyds-console
```

Inside the console, `eth.syncing` should become `false` and `eth.blockNumber` should match the MAIN node.

If there are no peers, check that port 30303 is open on both servers. You can also type `admin.addPeer("enode://...")` in the console. That lasts only until the node restarts. (`gyds-add-bootnode` writes `static-nodes.json`, which this Geth version ignores.)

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

You can still use the signing controls from `sudo gyds-console`. **Repeat this step every time you run `node-setup.sh` again on the MAIN node.**

## 7. Founder and admin

- The **founder wallet** controls the website admin pages at `https://yourdomain.com/admin` (open it in a normal browser tab). Set it before you share the website address.
- The **MAIN node's signing account** controls the blockchain itself.
- To approve a validator, in the MAIN console: `clique.propose("VALIDATOR_ADDRESS", true)`, then check with `clique.getSigners()`.
- Run 1 or 3 block makers. Never exactly 2, because if one stops, the chain stops.

## 8. Wallet settings for your users

| Setting | Value |
|---|---|
| Network name | GYDSChain |
| RPC URL | `https://yourdomain.com/api/rpc` |
| Chain ID | 198282 |
| Symbol | GYDS |
| Block explorer | `https://yourdomain.com` |

Use HTTPS. If an old GYDS network is already saved in the wallet, remove it first.

## 9. Why the coin logos do not show

### GYDS (the main coin)

Wallets do not take a new network's main coin logo just because your website offers one. MetaMask accepts the logo address when the network is added but does not use it. Trust Wallet shows icons only for networks it has verified. Changing your server will not fix this.

### GYD (the token)

The GYD logo can only be offered to a wallet after a token contract exists. `VITE_GYD_TOKEN_ADDRESS` is empty by default.

1. Open Remix (remix.ethereum.org) and add `token-contract.sol`.
2. Compile with EVM version **london**.
3. Deploy with MetaMask on network 198282 using: name `GYD`, symbol `GYD`, decimals `6`, initial supply `0`, max supply (your choice, it cannot be changed later), mintable `true`.
4. Put the contract address in `VITE_GYD_TOKEN_ADDRESS` in `/var/www/gyds-explorer/.env`.
5. Run `sudo ./update.sh`.
6. Each user presses the "add to wallet" button once on each device.

This is a simple token that the owner mints. It is not the collateral-backed GYD in `contracts/gyd`.

Note: the GYD logo artwork spells "CURRRENCY" with three Rs. Fix the image before you promote it.

## 10. Safety rules

- Update with `sudo ./update.sh`.
- Never type `YES` to the `deploy.sh` reset question on a live network.
- Never share private keys or password files.
- Keep ports 3001, 5432 and 6060 closed to the internet.
