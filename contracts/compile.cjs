// Optional rebuild. From the project root run
// npm install --prefix target/compiler --ignore-scripts --no-save solc@0.8.30 @openzeppelin/contracts@5.6.1
// node contracts/compile.cjs
const fs = require('node:fs');
const solc = require('../target/compiler/node_modules/solc');
function compile(contract) {
  const name = contract + '.sol';
  const content = fs.readFileSync(__dirname + '/' + name, 'utf8').replaceAll('\r\n', '\n');
  const output = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { [name]: { content } },
    settings: {
      evmVersion: 'cancun',
      optimizer: { enabled: true, runs: 200 },
      ...(contract === 'MoonSuite' && {viaIR:true}),
      outputSelection: { '*': { '*': ['abi','evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.methodIdentifiers'] } }
    }
  }), {
    import: path => {
      if (!path.startsWith('@openzeppelin/contracts/') || path.includes('..')) return { error: 'Unknown import' };
      return { contents: fs.readFileSync(__dirname + '/../target/compiler/node_modules/' + path, 'utf8') };
    }
  }));
  for (const error of output.errors || []) console.error(error.formattedMessage);
  if (!output.contracts || output.errors?.some(error => error.severity === 'error')) process.exit(1);
  const evm = output.contracts[name][contract].evm;
  const artifact = {
    compiler: solc.version(),
    creation: '0x' + evm.bytecode.object,
    runtime: '0x' + evm.deployedBytecode.object,
  };
  for (const [signature, selector] of Object.entries(evm.methodIdentifiers)) {
    artifact[signature.split('(')[0]] = '0x' + selector;
    if (signature === 'safeTransferFrom(address,address,uint256,bytes)') {
      artifact.safeTransferWithData = '0x' + selector;
    }
  }
  if (contract === 'MoonSuite') artifact.abi = output.contracts[name][contract].abi;
  fs.writeFileSync(__dirname + '/' + contract + '.json', JSON.stringify(artifact, null, 2) + '\n');
}
compile('Counter');
compile('Moonbyte');
compile('Orbitals');
compile('Moonpool');
compile('OrbitalMarket');
compile('MoonDAO');
compile('MoonSuite');
