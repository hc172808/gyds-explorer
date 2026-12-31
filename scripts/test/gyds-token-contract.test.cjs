const test = require("node:test");
const assert = require("node:assert/strict");
const ganache = require("ganache");
const { BrowserProvider, ContractFactory } = require("ethers");
const artifact = require("../../artifacts/solana-explorer/src/lib/gyds-token-artifact.json");

const providers = [];

// Run on the same upgrade level as the live chain, so a newer build fails here.
const CHAIN = { chainId: 198282, hardfork: "london" };

async function deploy({ initial = 5n, cap = 10n, mintable = true } = {}) {
  const eip1193 = ganache.provider({ logging: { quiet: true }, chain: CHAIN });
  const provider = new BrowserProvider(eip1193);
  providers.push(eip1193);
  const owner = await provider.getSigner(0);
  const other = await provider.getSigner(1);
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, owner);
  const token = await factory.deploy("Sample Token", "SAMPLE", 6, initial, cap, mintable);
  await token.waitForDeployment();
  return { token, owner, other };
}

test.after(async () => {
  await Promise.all(providers.map((provider) => provider.disconnect()));
});

test("initial supply and minting obey the immutable on-chain cap", async () => {
  const { token, owner, other } = await deploy();
  assert.equal(await token.owner(), await owner.getAddress());
  assert.equal(await token.cap(), 10_000_000n);
  assert.equal(await token.totalSupply(), 5_000_000n);
  await (await token.mint(await other.getAddress(), 5n)).wait();
  assert.equal(await token.totalSupply(), 10_000_000n);
  await assert.rejects(token.mint(await other.getAddress(), 1n));
});

test("only the owner can mint; ownership transfer changes the enforced caller", async () => {
  const { token, owner, other } = await deploy();
  const ownerAddress = await owner.getAddress();
  const otherAddress = await other.getAddress();
  assert.notEqual(ownerAddress.toLowerCase(), otherAddress.toLowerCase());
  const nonOwnerToken = token.connect(other);
  await assert.rejects(() => nonOwnerToken.mint(otherAddress, 1n));
  await (await token.transferOwnership(otherAddress)).wait();
  assert.equal((await token.owner()).toLowerCase(), otherAddress.toLowerCase());
  assert.equal(await token.mintable(), true);
  const formerOwnerToken = token.connect(owner);
  const newOwnerToken = token.connect(other);
  const formerOwnerCanMint = await formerOwnerToken.mint.staticCall(ownerAddress, 1n).then(() => true, () => false);
  assert.equal(formerOwnerCanMint, false);
  await (await newOwnerToken.mint(ownerAddress, 1n)).wait();
});

test("standard transfers have no hidden fee and holders can burn their own tokens", async () => {
  const { token, owner, other } = await deploy({ initial: 5n, cap: 10n, mintable: false });
  const ownerAddress = await owner.getAddress();
  const otherAddress = await other.getAddress();
  await (await token.transfer(otherAddress, 1_000_000n)).wait();
  assert.equal(await token.balanceOf(otherAddress), 1_000_000n);
  assert.equal(await token.balanceOf(ownerAddress), 4_000_000n);
  await (await token.connect(other).burn(1_000_000n)).wait();
  assert.equal(await token.totalSupply(), 4_000_000n);
  assert.equal(await token.balanceOf(otherAddress), 0n);
  await assert.rejects(() => token.connect(other).burnFrom(ownerAddress, 1n));
});

test("minting disabled at deployment remains disabled on chain", async () => {
  const { token, other } = await deploy({ mintable: false });
  assert.equal(await token.mintable(), false);
  await assert.rejects(() => token.mint(other.address, 1n));
});

test("constructor rejects an initial supply above the cap", async () => {
  const eip1193 = ganache.provider({ logging: { quiet: true }, chain: CHAIN });
  const provider = new BrowserProvider(eip1193);
  providers.push(eip1193);
  const owner = await provider.getSigner(0);
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, owner);
  await assert.rejects(factory.deploy("Invalid", "BAD", 18, 11n, 10n, true));
});
