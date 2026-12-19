import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const windows = process.platform === 'win32';
const cargoName = windows ? 'cargo.exe' : 'cargo';
const installedCargo = join(homedir(), '.cargo', 'bin', cargoName);
const cargo = existsSync(installedCargo) ? installedCargo : cargoName;
const build = spawnSync(cargo, [
  'build', '--manifest-path', 'rust/Cargo.toml', '--target', 'wasm32-unknown-unknown', '--release',
], { stdio: 'inherit' });

if (build.error || build.status !== 0) {
  console.error('Rust build failed. Install Rust and run rustup target add wasm32-unknown-unknown.');
  process.exit(1);
}

copyFileSync('rust/target/wasm32-unknown-unknown/release/cloth_physics.wasm', 'public/wasm/cloth_physics.wasm');
