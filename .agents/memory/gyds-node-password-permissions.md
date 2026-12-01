---
name: GYDS signer password access
description: Required filesystem permissions for Geth's unlocked Clique signer account.
---

The Main-node Geth service runs as the `gyds` user and group. Its config directory must allow group traversal (`root:gyds`, mode `710`), and its signer password file must be group-readable (`root:gyds`, mode `640`). The user confirmed applying these permissions restored node startup and block sealing. Keep unrelated admin password files restricted to root (`600`).

**Why:** Geth needs to read the signer password to unlock the Clique account; restrictive directory or file modes prevent sealing even when the service is launched by root-controlled systemd.

**How to apply:** Preserve these modes at the end of node setup and verify the Geth service account can read the signer password without printing its contents. Do not add `gyds` to the root group.
