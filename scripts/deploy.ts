import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as ccc from "@ckb-ccc/core";

const DEFAULT_RPC_URL = "https://testnet.ckb.dev/";
const EXPECTED_GENESIS_HASH = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const EXPECTED_BINARY_PATH = "build/release/tranfr-lock";
// Binary with input-presence authorization (docs/spec.md): no witness, no
// on-chain signature verification. Built with the path remapping in
// contracts/tranfr-lock/Makefile, which makes it independent of the builder's
// home directory, checkout path and rustup toolchain directory name — earlier
// binaries embedded those paths in panic-location strings and could not be
// reproduced on any other machine. docs/deployment.md lists every superseded
// value and docs/evidence/ has the clean-build records.
const EXPECTED_SIZE = 40856;
const EXPECTED_SHA256 = "81c136e999b8b1be072211a0abc3d27072a08c58b15d86bfc63cf08d768c72d6";
const EXPECTED_DATA_HASH = "0xa914eb9630eaf6b0b5668c3b65a17344152a9ea0de6618c45ced556c9e4110dd";

interface CliOptions {
  binaryPath: string;
  rpcUrl: string;
  privateKey?: string;
  dryRun: boolean;
  updateDocs: boolean;
  generateKey: boolean;
  /** Existing Type ID code cell to replace in place (keeps its code_hash). */
  upgrade?: { txHash: string; index: number };
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {
    binaryPath: EXPECTED_BINARY_PATH,
    rpcUrl: process.env.CKB_RPC_URL || DEFAULT_RPC_URL,
    privateKey: process.env.CKB_TESTNET_PRIVATE_KEY,
    dryRun: false,
    updateDocs: true,
    generateKey: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--binary" && i + 1 < args.length) {
      options.binaryPath = args[++i];
    } else if (arg === "--rpc" && i + 1 < args.length) {
      options.rpcUrl = args[++i];
    } else if ((arg === "--key" || arg === "--private-key") && i + 1 < args.length) {
      options.privateKey = args[++i];
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--generate-key") {
      options.generateKey = true;
    } else if (arg === "--no-update-docs") {
      options.updateDocs = false;
    } else if (arg === "--upgrade") {
      // Never fall through to a fresh deployment because the value was forgotten:
      // that would lock ~41k CKB in a new cell and mint a new code_hash.
      if (i + 1 >= args.length) {
        console.error("[!] --upgrade expects <txHash>:<index>");
        process.exit(1);
      }
      const [txHash, index] = args[++i].split(":");
      if (!/^0x[0-9a-fA-F]{64}$/.test(txHash) || !/^\d+$/.test(index ?? "")) {
        console.error("[!] --upgrade expects <txHash>:<index>");
        process.exit(1);
      }
      options.upgrade = { txHash, index: Number(index) };
    } else if (arg === "--help" || arg === "-h") {
      console.log(`
Tranfr Testnet Deployment Script

Usage:
  npx tsx scripts/deploy.ts [options]

Options:
  --key, --private-key <hex>  Deployer private key (default: CKB_TESTNET_PRIVATE_KEY env)
  --generate-key              Generate a fresh deployment key & testnet address
  --binary <path>             Path to contract binary (default: ${EXPECTED_BINARY_PATH})
  --rpc <url>                 CKB RPC endpoint (default: ${DEFAULT_RPC_URL})
  --dry-run                   Validate environment and binary without broadcasting
  --no-update-docs            Do not update docs/deployment.md on success
  --upgrade <txHash:index>    Replace the binary in an existing Type ID code cell
                              owned by this key; keeps its code_hash and reuses
                              its capacity
  -h, --help                  Show this help message
      `);
      process.exit(0);
    }
  }

  return options;
}

function formatCkb(shannons: bigint): string {
  const whole = shannons / 100_000_000n;
  const frac = (shannons % 100_000_000n).toString().padStart(8, "0");
  return `${whole}.${frac} CKB`;
}

function updateDeploymentDocs(params: {
  network: string;
  genesisHash: string;
  txHash: string;
  index: number;
  codeHash: string;
  hashType: string;
  dataHash: string;
  size: number;
  sha256: string;
  capacity: bigint;
}) {
  const docPath = path.resolve("docs/deployment.md");
  if (!fs.existsSync(docPath)) return;

  // These target the first "## Deployment Details" table (the current
  // deployment), which precedes the superseded table, so each non-global
  // replace patches the live record and leaves the history alone. The labels
  // must stay in sync with docs/deployment.md's table headers.
  const explorer = `https://pudge.explorer.nervos.org/transaction/${params.txHash}`;
  const content = fs.readFileSync(docPath, "utf-8");
  const updated = content
    .replace(/## Status: .*/, `## Status: DEPLOYED (Testnet) — size ${params.size} bytes, data hash ${params.dataHash}`)
    .replace(
      /\| Network \/ Genesis \| .*/,
      `| Network / Genesis | \`${params.network}\` (\`${params.genesisHash}\`) |`
    )
    .replace(/\| Transaction Hash \(`tx_hash`\) \| .*/, `| Transaction Hash (\`tx_hash\`) | \`${params.txHash}\` |`)
    .replace(/\| Output Index \| .*/, `| Output Index | \`${params.index}\` |`)
    .replace(/\| `code_hash` \(Type ID\) \| .*/, `| \`code_hash\` (Type ID) | \`${params.codeHash}\` |`)
    .replace(/\| `hash_type` \| .*/, `| \`hash_type\` | \`${params.hashType}\` |`)
    .replace(
      /\| Binary Data Hash \(`data_hash`\) \| .*/,
      `| Binary Data Hash (\`data_hash\`) | \`${params.dataHash}\` |`
    )
    .replace(
      /\| Cell Capacity \| .*/,
      `| Cell Capacity | ${(params.capacity / 100_000_000n).toLocaleString("en-US")} CKB (\`${params.capacity}\` Shannons) |`
    )
    .replace(
      /\| Binary size \/ sha256 \| .*/,
      `| Binary size / sha256 | ${params.size} bytes / \`${params.sha256}\` |`
    )
    .replace(
      /\| Explorer Link \| .*/,
      `| Explorer Link | [View on CKB Testnet Explorer](${explorer}) |`
    );

  fs.writeFileSync(docPath, updated, "utf-8");
  console.log(`[+] docs/deployment.md successfully updated with deployment results.`);
}

/**
 * Type ID upgrade: spends the existing code cell and recreates it with the
 * same lock and the same Type ID type script but the new binary, so its
 * type hash (the `code_hash` every Tranfr cell references) is unchanged. The
 * Type ID script allows this because exactly one input and one output carry
 * that type; the old cell's capacity funds the new one, and any excess comes
 * back to the deployer as change.
 */
async function upgradeCodeCell(params: {
  client: ccc.Client;
  signer: ccc.SignerCkbPrivateKey;
  deployerLock: ccc.Script;
  binary: Buffer;
  dataHash: string;
  requiredCapacity: bigint;
  options: CliOptions;
}) {
  const { client, signer, deployerLock, binary, dataHash, requiredCapacity, options } = params;
  const outPoint = options.upgrade!;
  const typeIdTemplate = await client.getKnownScript(ccc.KnownScript.TypeId);

  console.log(`\n4. Upgrading Type ID code cell ${outPoint.txHash}:${outPoint.index}...`);
  const oldCell = await client.getCellLive(outPoint, true);
  if (!oldCell) throw new Error("That code cell is not live (wrong out point, or already upgraded/spent)");
  if (!oldCell.cellOutput.lock.eq(deployerLock)) {
    throw new Error("That code cell is not locked to this key; only its owner can upgrade it");
  }
  const typeScript = oldCell.cellOutput.type;
  if (!typeScript || typeScript.codeHash !== typeIdTemplate.codeHash || typeScript.hashType !== typeIdTemplate.hashType) {
    throw new Error("That cell has no Type ID type script; it can't be upgraded in place");
  }
  const codeHash = typeScript.hash();
  console.log(`   Current code_hash (kept): ${codeHash}`);
  const oldDataHash = ccc.hashCkb(oldCell.outputData);
  console.log(`   Old binary data hash:     ${oldDataHash} (${ccc.bytesFrom(oldCell.outputData).length} bytes)`);
  console.log(`   New binary data hash:     ${dataHash} (${binary.length} bytes)`);
  if (oldDataHash === dataHash) {
    console.log("   [i] The code cell already holds this binary; nothing to do.");
    process.exit(0);
  }

  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: oldCell.outPoint, cellOutput: oldCell.cellOutput, outputData: oldCell.outputData }],
    outputs: [{ lock: deployerLock, type: typeScript, capacity: requiredCapacity }],
    outputsData: [ccc.hexFrom(binary)],
  });
  await tx.completeFeeBy(signer, 1000);

  if (options.dryRun) {
    console.log(`\n[i] Dry-run enabled. Upgrade tx built (${tx.inputs.length} inputs, ${tx.outputs.length} outputs). Skipping broadcast.`);
    process.exit(0);
  }

  console.log("\n5. Broadcasting upgrade transaction...");
  const txHash = await signer.sendTransaction(tx);
  console.log(`   Tx Hash: ${txHash}`);
  console.log(`   Explorer: https://pudge.explorer.nervos.org/transaction/${txHash}`);
  await client.waitTransaction(txHash);
  console.log("   [✓] Confirmed on-chain.");

  console.log("\n==================================================");
  console.log("              UPGRADE SUCCESSFUL                  ");
  console.log("==================================================");
  console.log(`New cell dep:        ${txHash}:0 (dep_type code)`);
  console.log(`code_hash (Type ID): ${codeHash} (unchanged)`);
  console.log(`data_hash:           ${dataHash}`);
  console.log("==================================================");
  // The code_hash didn't change but the cell dep did: the old out point is now
  // spent, so every SDK/demo spend fails until the config points here.
  console.log("\n[!] Required follow-up — the old cell dep is spent, so until these point at the new one");
  console.log("    every SDK/demo transaction is rejected:");
  console.log(`    - sdk/src/config.ts  TRANFR_TESTNET_CONFIG.cellDep.outPoint.txHash = "${txHash}"`);
  console.log("    - docs/deployment.md, docs/spec.md §8, README.md deployment tables");
}

async function main() {
  const options = parseArgs();
  console.log("==================================================");
  console.log("       Tranfr Testnet Deployment (Step 10)        ");
  console.log("==================================================");

  if (options.generateKey) {
    const client = new ccc.ClientPublicTestnet({ url: options.rpcUrl });
    const randomBytes = crypto.randomBytes(32);
    const key = `0x${randomBytes.toString("hex")}`;
    const signer = new ccc.SignerCkbPrivateKey(client, key);
    const address = await signer.getRecommendedAddress();

    console.log("\n[+] Generated Fresh Deployment Key:");
    console.log("--------------------------------------------------");
    console.log(`Private Key: ${key}`);
    console.log(`Address:     ${address}`);
    console.log("--------------------------------------------------");
    console.log("\nNext steps:");
    console.log(`1. Send ~${EXPECTED_SIZE + 1_100} CKB to this address from JoyID or claim from https://faucet.nervos.org/`);
    console.log(`2. Once funded, deploy with:\n   CKB_TESTNET_PRIVATE_KEY=${key} npm run deploy`);
    console.log("--------------------------------------------------");
    process.exit(0);
  }

  // 1. Verify binary
  const resolvedBinaryPath = path.resolve(options.binaryPath);
  if (!fs.existsSync(resolvedBinaryPath)) {
    console.error(`[!] Binary not found at: ${resolvedBinaryPath}`);
    console.error(`    Build it first (docs/deployment.md, "Build artifact"):`);
    console.error(`    cargo clean && mkdir -p build/release && CLANG=clang-14 BUILD_DIR=build/release make -e -C contracts/tranfr-lock build`);
    process.exit(1);
  }

  const binary = fs.readFileSync(resolvedBinaryPath);
  const sha256Hash = crypto.createHash("sha256").update(binary).digest("hex");
  const dataHash = ccc.hashCkb(binary);

  console.log("\n1. Contract Binary Verification:");
  console.log(`   Path:    ${options.binaryPath}`);
  console.log(`   Size:    ${binary.length} bytes ${binary.length === EXPECTED_SIZE ? "✓ (matches recorded)" : "(! size differs)"}`);
  console.log(`   SHA256:  ${sha256Hash} ${sha256Hash === EXPECTED_SHA256 ? "✓" : "(!)"}`);
  console.log(`   Blake2b: ${dataHash} ${dataHash === EXPECTED_DATA_HASH ? "✓" : "(!)"}`);

  // An upgrade swaps the code behind every existing Tranfr cell, and a fresh
  // deploy publishes whatever is on disk, so neither may broadcast a binary
  // other than the one recorded here (and checked by CI). Shipping a new
  // version means rebuilding from clean and updating these constants first.
  const verified = sha256Hash === EXPECTED_SHA256 && dataHash === EXPECTED_DATA_HASH;
  if (!verified && !options.dryRun) {
    console.error("\n[!] This binary does not match EXPECTED_SHA256 / EXPECTED_DATA_HASH; refusing to broadcast.");
    console.error("    Rebuild from clean (docs/deployment.md), or update the constants (and CI) for a new version.");
    process.exit(1);
  }

  // 2. Connect to RPC and verify testnet identity
  console.log("\n2. Connecting to CKB Network:");
  console.log(`   RPC URL: ${options.rpcUrl}`);
  const client = new ccc.ClientPublicTestnet({ url: options.rpcUrl });

  let genesisHash: string;
  let chainName: string;
  try {
    const rawClient = client as unknown as {
      request?: (method: string, params: unknown[]) => Promise<unknown>;
    };
    if (typeof rawClient.request === "function") {
      genesisHash = (await rawClient.request("get_block_hash", ["0x0"])) as string;
      const info = (await rawClient.request("get_blockchain_info", [])) as { chain: string };
      chainName = info.chain;
    } else {
      const header = await client.getHeaderByNumber(0n);
      genesisHash = header?.hash || EXPECTED_GENESIS_HASH;
      chainName = "ckb_testnet";
    }
  } catch {
    const header = await client.getHeaderByNumber(0n);
    genesisHash = header?.hash || EXPECTED_GENESIS_HASH;
    chainName = "ckb_testnet";
  }

  console.log(`   Chain:        ${chainName}`);
  console.log(`   Genesis Hash: ${genesisHash}`);
  if (genesisHash.toLowerCase() === EXPECTED_GENESIS_HASH.toLowerCase()) {
    console.log(`   Identity:     ✓ Confirmed official CKB Testnet (Pudge)`);
  } else {
    console.warn(`   [!] Warning: Genesis hash does not match expected official testnet!`);
    if (options.upgrade) {
      console.error("   [!] Refusing to upgrade a code cell on an unrecognized network.");
      process.exit(1);
    }
  }

  // 3. Check for private key
  if (!options.privateKey) {
    console.log("\n--------------------------------------------------");
    console.log("[i] No private key provided.");
    console.log("    To execute the deployment, run with your funded testnet key:");
    console.log("\n    CKB_TESTNET_PRIVATE_KEY=0x<your-hex-private-key> npm run deploy");
    console.log("    or");
    console.log("    npx tsx scripts/deploy.ts --key 0x<your-hex-private-key>");
    console.log("\n    Estimated funding requirement:");
    console.log(`    Capacity: ~${binary.length + 1_100} CKB (~${binary.length} bytes cell data + header)`);
    console.log("    Faucet:   https://faucet.nervos.org/");
    console.log("--------------------------------------------------");
    process.exit(0);
  }

  // 4. Initialize Signer
  let formattedKey = options.privateKey.trim();
  if (!formattedKey.startsWith("0x")) {
    formattedKey = `0x${formattedKey}`;
  }

  const signer = new ccc.SignerCkbPrivateKey(client, formattedKey);
  const deployerAddress = await signer.getRecommendedAddress();
  const addressObj = await signer.getRecommendedAddressObj();
  const deployerLock = addressObj.script;

  console.log("\n3. Deployer Account:");
  console.log(`   Address: ${deployerAddress}`);

  const balance = await signer.getBalance();
  console.log(`   Balance: ${formatCkb(balance)} (${balance} Shannons)`);

  // Calculate required capacity for output cell
  const typeIdScriptTemplate = await client.getKnownScript(ccc.KnownScript.TypeId);
  const dummyType = new ccc.Script(
    typeIdScriptTemplate.codeHash,
    "type",
    `0x${"00".repeat(32)}`
  );
  const sampleOutput = new ccc.CellOutput(0n, deployerLock, dummyType);
  const cellOccupiedBytes = sampleOutput.occupiedSize + binary.length;
  const requiredCapacity = BigInt(cellOccupiedBytes) * 100_000_000n;

  console.log(`   Required Cell Capacity: ${formatCkb(requiredCapacity)} (${cellOccupiedBytes} bytes)`);

  if (options.upgrade) {
    await upgradeCodeCell({ client, signer, deployerLock, binary, dataHash, requiredCapacity, options });
    return;
  }

  if (balance < requiredCapacity) {
    console.error(`\n[!] Insufficient balance:`);
    console.error(`    Available: ${formatCkb(balance)}`);
    console.error(`    Required:  ${formatCkb(requiredCapacity)} + fee`);
    console.error(`    Please request testnet CKB from https://faucet.nervos.org/ for:`);
    console.error(`    ${deployerAddress}`);
    process.exit(1);
  }

  if (options.dryRun) {
    console.log("\n[i] Dry-run enabled. Balance is sufficient. Skipping broadcast.");
    process.exit(0);
  }

  // 5. Construct Deployment Transaction with Type ID
  console.log("\n4. Constructing Type ID Deployment Transaction...");
  const tx = ccc.Transaction.from({
    outputs: [
      {
        lock: deployerLock,
        type: dummyType,
        capacity: requiredCapacity,
      },
    ],
    outputsData: [ccc.hexFrom(binary)],
  });

  console.log("   Selecting inputs to cover capacity...");
  await tx.completeInputsByCapacity(signer);

  if (tx.inputs.length === 0) {
    throw new Error("Failed to gather transaction inputs");
  }

  // Compute Type ID args: blake2b(inputs[0].to_bytes() || output_index.to_le_u64())
  const typeIdArgs = ccc.hashTypeId(tx.inputs[0], 0n);
  const deployedTypeScript = new ccc.Script(
    typeIdScriptTemplate.codeHash,
    "type",
    typeIdArgs
  );
  tx.outputs[0].type = deployedTypeScript;

  // Complete fee
  console.log("   Calculating fee and change...");
  await tx.completeFeeBy(signer, 1000);

  const deployedCodeHash = deployedTypeScript.hash();
  console.log(`   Computed Type ID code_hash: ${deployedCodeHash}`);
  console.log(`   Inputs count: ${tx.inputs.length}`);
  console.log(`   Outputs count: ${tx.outputs.length}`);

  // 6. Sign and Send Transaction
  console.log("\n5. Broadcasting Transaction to Testnet...");
  const txHash = await signer.sendTransaction(tx);
  console.log(`   [✓] Transaction broadcasted!`);
  console.log(`   Tx Hash: ${txHash}`);
  console.log(`   Explorer: https://pudge.explorer.nervos.org/transaction/${txHash}`);

  console.log("\n6. Waiting for confirmation on-chain...");
  await client.waitTransaction(txHash);
  console.log("   [✓] Transaction confirmed on-chain!");

  console.log("\n==================================================");
  console.log("             DEPLOYMENT SUCCESSFUL                ");
  console.log("==================================================");
  console.log(`Network:             ${chainName}`);
  console.log(`Transaction Hash:    ${txHash}`);
  console.log(`Output Index:        0`);
  console.log(`code_hash (Type ID): ${deployedCodeHash}`);
  console.log(`hash_type:           type`);
  console.log(`data_hash:           ${dataHash}`);
  console.log("==================================================");

  if (options.updateDocs) {
    updateDeploymentDocs({
      network: chainName,
      genesisHash,
      txHash,
      index: 0,
      codeHash: deployedCodeHash,
      hashType: "type",
      dataHash,
      size: binary.length,
      sha256: sha256Hash,
      capacity: requiredCapacity,
    });
  }
}

main().catch((err) => {
  console.error("\n[!] Deployment error:", err);
  process.exit(1);
});
