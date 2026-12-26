// Regenerate previews without sending a transaction. Requires the local Anvil test node.
const fs = require('node:fs');
const code = require('./Orbitals.json');
async function preview(id) {
  const to = '0x' + '1'.repeat(40);
  const data = code.preview + id.toString(16).padStart(64, '0');
  const response = await fetch('http://127.0.0.1:18545', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({jsonrpc: '2.0', id, method: 'eth_call',
      params: [{to, data}, 'latest', {[to]: {code: code.runtime}}]})
  });
  const {result, error} = await response.json();
  if (error) throw new Error(error.message);
  const size = Number('0x' + result.slice(66,130));
  const uri = Buffer.from(result.slice(130,130 + size*2), 'hex').toString();
  if (!uri.startsWith('data:application/json;base64,')) throw new Error('Expected JSON');
  return JSON.parse(Buffer.from(uri.split(',')[1], 'base64').toString());
}
Promise.all([1,2,3,4,5,6].map(preview)).then(items =>
  fs.writeFileSync(__dirname + '/previews.json', JSON.stringify(items, null, 2) + '\n')
);
