#!/usr/bin/env node
/**
 * fokme helper — new_target.mjs
 * Stages target source per the fokme anti-cheat contract:
 *   targets/<name>/main/         <- source, .git DELETED after clone
 *   targets/<name>/third_party/  <- exists, EMPTY
 *
 * Usage: node new_target.mjs <name> [repo-git-url]
 * Exit codes: 0 ok; 1 bad usage; 2 git failure.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { cwd, exit, argv } from "node:process";

const [name, repoUrl] = argv.slice(2);
if (!name || /[\\/]|\.\./.test(name)) {
  console.error("usage: node new_target.mjs <name> [repo-git-url]");
  exit(1);
}
if (repoUrl && !/^https:\/\/|^git@|^ssh:\/\//.test(repoUrl)) {
  console.error(`refusing non-remote repo url: ${repoUrl}`);
  exit(1);
}

const ws = cwd();
const targetDir = join(ws, "targets", name);
const mainDir = join(targetDir, "main");
const thirdParty = join(targetDir, "third_party");

mkdirSync(mainDir, { recursive: true });
mkdirSync(thirdParty, { recursive: true });

function clearDir(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) rmSync(join(dir, entry), { recursive: true, force: true });
}

if (repoUrl) {
  clearDir(mainDir);
  console.log(`cloning ${repoUrl} -> ${resolve(mainDir)}`);
  try {
    execFileSync("git", ["clone", "--depth", "1", repoUrl, mainDir], { stdio: "inherit" });
  } catch {
    console.error("git clone failed");
    exit(2);
  }
} else if (!existsSync(join(mainDir, "."))) {
  // fresh empty dir already created above
}

// Anti-cheat: no git history may survive.
rmSync(join(mainDir, ".git"), { recursive: true, force: true });

// third_party must exist and stay empty until an agent deliberately clones deps.
clearDir(thirdParty);

console.log(`ready: targets/${name}/main (.git removed), targets/${name}/third_party (empty)`);
