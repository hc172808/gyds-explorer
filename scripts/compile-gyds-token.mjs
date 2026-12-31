import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import solc from "solc";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, "artifacts/solana-explorer/src/lib/GYDSToken.sol");
const artifactPath = path.join(root, "artifacts/solana-explorer/src/lib/gyds-token-artifact.json");
const source = await readFile(sourcePath, "utf8");

function resolveImport(importPath) {
  if (!importPath.startsWith("@openzeppelin/contracts/")) {
    return { error: `Import is not allowlisted: ${importPath}` };
  }
  try {
    const resolvedPath = path.resolve(root, "node_modules", importPath);
    const allowedRoot = path.resolve(root, "node_modules/@openzeppelin/contracts");
    if (!resolvedPath.startsWith(`${allowedRoot}${path.sep}`)) {
      return { error: "Import path escapes the OpenZeppelin contracts package." };
    }
    return { contents: readFileSync(resolvedPath, "utf8") };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not read import." };
  }
}

const { readFileSync } = await import("node:fs");
const input = {
  language: "Solidity",
  sources: { "GYDSToken.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    // The chain is Clique proof-of-authority, which has no Shanghai upgrade:
    // anything newer than "london" emits an instruction the nodes reject.
    evmVersion: "london",
    metadata: { bytecodeHash: "none" },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  },
};
const output = JSON.parse(solc.compile(JSON.stringify(input), { import: resolveImport }));
const errors = (output.errors ?? []).filter((error) => error.severity === "error");
if (errors.length) throw new Error(errors.map((error) => error.formattedMessage).join("\n"));

const contract = output.contracts?.["GYDSToken.sol"]?.GYDSToken;
if (!contract?.evm?.bytecode?.object) throw new Error("Solidity compiler did not produce GYDSToken bytecode.");

await writeFile(artifactPath, `${JSON.stringify({
  contractName: "GYDSToken",
  compilerVersion: solc.version(),
  openZeppelinVersion: "5.4.0",
  evmVersion: "london",
  abi: contract.abi,
  bytecode: `0x${contract.evm.bytecode.object}`,
})}\n`);
console.log(`Wrote ${path.relative(root, artifactPath)} using ${solc.version()}`);
