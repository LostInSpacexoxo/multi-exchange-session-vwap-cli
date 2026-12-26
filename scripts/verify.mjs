import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "vwap-pack-"));
const name = "multi-exchange-session-vwap-cli";
const run = (program, args, cwd = root) =>
  execFileSync(program, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
try {
  const [pack] = JSON.parse(
    run(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", root],
      process.cwd(),
    ),
  );
  const tarball = join(root, pack.filename);
  const files = run("tar", ["-tzf", tarball]).trim().split("\n");
  for (const path of [
    "package.json",
    "README.md",
    "LICENSE",
    "dist/cli.js",
    "dist/index.js",
    "dist/index.d.ts",
  ])
    assert.ok(files.includes("package/" + path), "Missing " + path);
  for (const path of files) {
    if (
      !/^package\/(?:LICENSE|README\.md|package\.json|dist\/[a-z-]+\.(?:js|d\.ts))$/.test(
        path,
      )
    )
      throw new Error("Unexpected package entry");
    const content = run("tar", ["-xOzf", tarball, path]);
    if (
      content.includes(process.cwd()) ||
      /(?:\/(?:work[s]pace|home|Users|tmp)\/|[A-Z]:\\Users\\|BEGIN [\w ]*PRIVATE KEY|npm_[a-z0-9]{30,}|(?:api[_-]?(?:secret|key)|password|passphrase|private[_-]?key|token)["']?\s*[:=]\s*["'][^"'\n]{8,}["'])/i.test(
        content,
      )
    )
      throw new Error("Potential local path or credential in " + path);
  }
  writeFileSync(join(root, "package.json"), JSON.stringify({ private: true }));
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    tarball,
  ]);
  const installed = join(root, "node_modules", name);
  const manifest = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8"),
  );
  assert.equal(manifest.version, "0.1.0");
  assert.equal(manifest.scripts.postinstall, undefined);
  assert.match(
    run(join(root, "node_modules", ".bin", name), ["--help"]),
    /vwap --symbol/,
  );
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `import {calculateVwap,exchanges,plan,report} from '${name}';
 if(exchanges.length!==10 || typeof plan!=='function' || typeof report!=='function'||calculateVwap([{time:0,volume:1,price:42}]).vwap!==42)throw Error('ESM import failed')`,
  ]);
  console.log(
    "Verified",
    pack.filename,
    files.length,
    "files, installed CLI and ESM library",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
