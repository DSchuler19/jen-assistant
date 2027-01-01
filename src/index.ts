import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultCipher } from "./crypto/cipher.js";
import { PrivacyGateway } from "./gateway/privacy-gateway.js";
import { startJenMcpStdioServer } from "./mcp/server.js";
import { JenVault } from "./storage/vault.js";

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "..", "..");
  const dataDir = process.env["JEN_DATA_DIR"] ?? join(root, "data");
  const projectsRoot = process.env["JEN_PROJECTS_ROOT"] ?? join(root, "projetos");
  const cipher = VaultCipher.loadOrCreate(join(dataDir, "master.key"));
  const vault = new JenVault(join(dataDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);

  process.on("SIGINT", () => {
    vault.close();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    vault.close();
    process.exit(0);
  });

  await startJenMcpStdioServer(gateway, {
    projectsRoot,
    projectRoot: root,
  });
}

main().catch((err: unknown) => {
  process.stderr.write(`Jen MCP error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
