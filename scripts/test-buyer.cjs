// Windows-only signer for the Base Sepolia test buyer. Run locally outside the web server.
// Install with npm install --prefix target/buyer --ignore-scripts --no-save ethers@6.16.0
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Wallet } = require('../target/buyer/node_modules/ethers');
const dir = path.join(process.env.LOCALAPPDATA, 'BaseBasics');
const file = path.join(dir, 'sepolia-buyer.dpapi');

function protect(bytes, decrypt = false) {
  // Keep key material out of arguments, output logs, and project files.
  const method = decrypt ? 'Unprotect' : 'Protect';
  const script = `
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $outputBytes=[Security.Cryptography.ProtectedData]::${method}($inputBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($outputBytes))
  `;
  const exe = path.join(process.env.SystemRoot, 'System32','WindowsPowerShell','v1.0','powershell.exe');
  const result = spawnSync(exe, ['-NoProfile','-NonInteractive','-Command',script], {
    input:bytes.toString('base64'), encoding:'utf8', windowsHide:true
  });
  if (result.status !== 0 || !result.stdout) throw new Error('Windows account protection failed.');
  return Buffer.from(result.stdout,'base64');
}

function buyer() {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir,{recursive:true});
    const wallet = Wallet.createRandom();
    fs.writeFileSync(file,protect(Buffer.from(wallet.privateKey)),{flag:'wx'});
  }
  return new Wallet(protect(fs.readFileSync(file),true).toString());
}
module.exports = {buyer,protect,dir};
if (require.main === module) console.log(buyer().address);
