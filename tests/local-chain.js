// Run only with a disposable local Anvil node. The test never uses a browser extension.
async page => {
  const app = 'http://127.0.0.1:13000';
  const rpc = 'http://127.0.0.1:18545';
  const request = async (method, params = []) => {
    const response = await page.request.post(rpc, {data: {jsonrpc:'2.0', id:1, method, params}});
    const {error, result} = await response.json();
    if (error) throw new Error(error.message);
    return result;
  };
  if (!(await request('web3_clientVersion')).toLowerCase().includes('anvil') ||
      await request('eth_chainId') !== '0x14a34') throw new Error('Start the local test chain first');
  const [sender, receiver] = await request('eth_accounts');
  const balance = async address => BigInt(await request('eth_getBalance', [address, 'latest']));
  const before = await balance(receiver);

  // Adapt the local node to the browser wallet interface. Rust reads receipts, code and state from Anvil.
  await page.addInitScript(url => {
    window.denyDeployment = !sessionStorage.testGrant;
    window.ethereum = {
      async request({method, params = []}) {
        // Simulate MetaMask exposing an account but lacking a chain-specific grant.
        if (method === 'eth_sendTransaction' && !params[0].to && window.denyDeployment) {
          throw {code:4100};
        }
        if (method === 'wallet_requestPermissions' && params[0].eth_accounts) {
          window.denyDeployment = false;
          sessionStorage.testGrant = 'approved';
          return [{parentCapability: 'eth_accounts'}];
        }
        if (method === 'eth_requestAccounts') method = 'eth_accounts';
        const response = await fetch(url, {
          method: 'POST', headers: {'Content-Type':'application/json'},
          body: JSON.stringify({jsonrpc:'2.0', id:1, method, params})
        });
        const {result,error} = await response.json();
        if (error) throw new Error(error.message);
        return result;
      }
    };
  }, rpc);
  await page.route('**/api/history/*', route => route.fulfill({json: []}));
  await page.route('**/api/counter/*/events', route => route.fulfill({json: []}));
  await page.route('**/api/moonbyte/*/events', route => route.fulfill({json: []}));
  await page.route('**/api/orbitals/*/events', route => route.fulfill({json: []}));
  await page.route('**/api/pool/*/events', route => route.fulfill({json: []}));
  await page.goto(app);
  await page.click('#connect');
  await page.fill('#recipient', receiver);
  await page.fill('#value', '0.00001');
  await page.click('#submit', {timeout:6000});
  await page.click('#action', {timeout:6000});
  await page.getByText('Confirmed').waitFor({timeout:8000});
  const hash = (await page.getAttribute('#rows a','href')).split('/').pop();
  const tx = await request('eth_getTransactionByHash', [hash]);
  if (tx.from !== sender || tx.to !== receiver || await balance(receiver) - before !== 10000000000000n) {
    throw new Error('Incorrect transfer on local chain');
  }
  await page.click('#counter-tab');
  const confirm = async () => {
    await page.click('#counter-action', {timeout:5000});
    await page.click('#action', {timeout:5000});
  };
  await confirm();
  await page.getByText('eth_sendTransaction, 4100', {exact:false}).waitFor({timeout:6000});
  const nonce = () => request('eth_getTransactionCount', [sender, 'pending']);
  const beforeRenew = await nonce();
  await page.click('#renew-access');
  await page.getByText('Review your transaction again', {exact:false}).waitFor({timeout:6000});
  if (await nonce() !== beforeRenew) throw new Error('Renewal submitted a transaction');
  await confirm();
  await page.getByText('Counter deployed').waitFor({timeout:8000});
  const address = await page.getAttribute('#contract-link', 'title');
  if (await request('eth_getCode', [address, 'latest']) === '0x') throw new Error('Missing bytecode');
  await page.locator('#count:text-is("0")').waitFor({timeout:6000});
  await confirm();
  await page.getByText('Increment confirmed').waitFor({timeout:8000});
  await page.locator('#count:text-is("1")').waitFor({timeout:6000});
  const stored = await request('eth_getStorageAt', [address, '0x0', 'latest']);
  if (BigInt(stored) !== 1n) throw new Error('Unexpected onchain count');
  await page.click('#history');
  const rows = await page.innerText('#rows');
  if (!rows.includes('Counter deployment') || !rows.includes('increment()')) throw new Error(rows);
  await page.click('#counter-tab');
  await page.reload();
  await page.locator('#count:text-is("1")').waitFor({timeout:6000});
  await page.click('#new-counter');
  await page.fill('#contract-address',receiver);
  await page.click('#load-contract button');
  await page.getByText('No matching Base Basics counter', {exact:false}).waitFor({timeout:5000});
  await page.fill('#contract-address',address);
  await page.click('#load-contract button');
  await page.locator('#count:text-is("1")').waitFor({timeout:6000});
  // Simulate one delayed receipt and reload. The app must resume polling without re-signing.
  await page.click('#connect');
  await page.route('**/api/receipt/*', route => route.fulfill({json: {status:'Pending'}}), {times:1});
  const firstRead = page.waitForResponse(response => response.url().includes('/api/receipt/'));
  await confirm();
  await firstRead;
  await page.reload();
  await page.locator('#count:text-is("2")').waitFor({timeout:8000});
  if (BigInt(await request('eth_getStorageAt', [address, '0x0', 'latest'])) !== 2n) {
    throw new Error('Pending transaction recovery failed');
  }
  await page.click('#token-tab');
  await page.click('#connect');
  const tokenAction = async (name, result) => {
    await page.getByRole('button',{name,exact:true}).click({timeout:6000});
    await page.click('#action', {timeout:6000});
    await page.getByText(result, {exact:true}).waitFor({timeout:8000});
  };
  await tokenAction('Deploy Moonbyte', 'Moonbyte deployed');
  await tokenAction('Mint 100 MBYT', 'Minted 100 MBYT');
  await page.locator('#token-balance:text-is("100")').waitFor({timeout:6000});
  const token = await page.getAttribute('#token-address', 'title');
  const duplicate = await page.request.post(app + '/api/moonbyte', {data:{from:sender, action:'mint', contract:token}});
  if (duplicate.status() !== 400) throw new Error('Repeated mint allowed');
  const evm = async (data, from=sender) => request('eth_call', [{from,to:token,data}, 'latest']);
  const bypass = await evm('0x1249c58b').then(() => true, () => false);
  if (bypass) throw new Error('Contract accepted a second mint');
  await page.fill('#token-recipient', receiver);
  await page.fill('#token-amount', '2.000000000000000001');
  await tokenAction('Send MBYT', 'Transfer confirmed');
  const heldBy = async owner => BigInt(await evm('0x70a08231' + owner.slice(2).padStart(64,'0')));
  if (await heldBy(receiver) !== 2000000000000000001n || await heldBy(sender) !== 97999999999999999999n ||
      BigInt(await evm('0x18160ddd')) !== 100000000000000000000n) throw new Error('MBYT accounting failed');
  await page.click('#history');
  const tokenRows = await page.innerText('#rows');
  if (!tokenRows.includes('Minted · 100 MBYT') || !tokenRows.includes('Sent · 2.000000000000000001 MBYT') ||
      !tokenRows.includes('Moonbyte deployment')) throw new Error(tokenRows);
  await page.click('#token-tab');
  await page.waitForURL('**/#moonbyte/' + token);
  await page.reload();
  await page.locator('#token-supply:text-is("100")').waitFor({timeout:6000});
  await page.click('#connect');
  await page.locator('#token-balance:text-is("97.999999999999999999")').waitFor({timeout:6000});
  await page.click('#nft-tab');
  await page.getByRole('button',{name:'Ember'}).click({timeout:5000});
  await tokenAction('Deploy Orbitals', 'Orbitals deployed');
  await tokenAction('Mint Ember', 'Minted Orbitals #2');
  await page.waitForSelector('#orb-json:visible',{timeout:8000});
  const collection = await page.getAttribute('#orb-address','title');
  const verifyArt = await page.evaluate(() => {
    const uri = document.getElementById('orb-json').href;
    const metadata = JSON.parse(atob(uri.split(',')[1]));
    return metadata.name === 'Orbitals #2 - Ember' &&
      metadata.image === document.querySelector('#planets button:nth-child(2) img').src;
  });
  if (!verifyArt) throw new Error('Artwork differs from preview');
  const calldata = '0xa0712d68' + '2'.padStart(64,'0');
  const secondClaim = await request('eth_call', [{from:receiver,to:collection,data:calldata},'latest'])
    .then(() => true, () => false);
  if (secondClaim) throw new Error('Duplicate NFT mint');
  await page.click('#history');
  const nftRows = await page.innerText('#rows');
  if (!nftRows.includes('Orbitals deployment') || !nftRows.includes('Minted · Orbitals #2')) throw new Error(nftRows);
  await page.click('#nft-tab');
  await page.waitForURL('**/#orbitals/' + collection);
  await page.reload();
  await page.locator('#planets button').nth(1).click({timeout:5000});
  await page.waitForSelector('#orb-svg:visible',{timeout:6000});
  if (await page.getAttribute('#orb-owner','title') !== sender) throw new Error('Wrong NFT owner');
  await page.click('#connect');
  await page.click('#swap-tab');
  if (await page.inputValue('#pool-token') !== token) throw new Error('Missing selected Moonbyte');
  const act = async (button, result) => {
    await page.click('#' + button, {timeout:6000});
    await page.click('#action', {timeout:6000});
    await page.locator('#pool-result').getByText(result, {exact:true}).waitFor({timeout:8000});
  };
  const approved = 'Approved. Review the action again to continue.';
  await act('pool-deploy','Pool deployed');
  await page.waitForSelector('#pool-fund:visible',{timeout:6000});
  const pool = await page.getAttribute('#pool-link','title');
  const allowance = async () => BigInt(await evm('0xdd62ed3e' +
    [sender,pool].map(addr => addr.slice(2).padStart(64,'0')).join('')));
  await act('review-fund',approved);
  if (await allowance() !== 10n**19n) throw new Error('Unexpected deposit approval');
  await act('review-fund','Pool funded');
  if (await balance(pool) !== 50000000000000n || await heldBy(pool) !== 10n**19n || await allowance()) {
    throw new Error('Deposit mismatch');
  }
  const product = async () => (await balance(pool)) * (await heldBy(pool));
  const initial = await product();
  const prepare = data => page.request.post(app + '/api/pool', {data:{from:sender,pool,...data}});
  if ((await prepare({action:'withdraw',from:receiver})).status() !== 403) throw new Error('Provider check failed');
  const withdrawal = (await (await prepare({action:'withdraw'})).json()).tx;
  const stale = (await (await prepare({action:'buy',amount:'0.000001'})).json()).tx;
  const rejects = async tx => {
    if (await request('eth_call',[tx,'latest']).then(() => true, () => false)) throw new Error('Expected revert');
  };
  await rejects({...withdrawal,from:receiver});
  await rejects({...stale,data:stale.data.slice(0,-64) + '0'.repeat(64)});
  await page.fill('#swap-input','0.000001');
  const preview = await page.innerText('#swap-output');
  await act('review-swap','Swap confirmed');
  const afterBuy = await product();
  if (afterBuy <= initial || (await balance(pool)) !== 51000000000000n ||
      await heldBy(pool) !== 10n**19n - BigInt(preview.split('.')[1].padEnd(18,'0'))) throw new Error('Buy mismatch');
  await rejects(stale);
  await rejects(withdrawal);
  await page.click('#swap-direction');
  await page.fill('#swap-input','0.1');
  await act('review-swap',approved);
  if (await allowance() !== 10n**17n) throw new Error('Unexpected sell approval');
  await act('pool-revoke','Approval revoked');
  if (await allowance()) throw new Error('Approval remains');
  await act('review-swap',approved);
  await act('review-swap','Swap confirmed');
  if (await allowance() || await product() <= afterBuy || await balance(pool) >= 51000000000000n) {
    throw new Error('Sell mismatch');
  }
  await page.click('#history');
  const poolRows = await page.innerText('#rows');
  for (const entry of ['Moonpool deployment','Fund Moonpool','ETH → MBYT','MBYT → ETH',preview + ' MBYT']) {
    if (!poolRows.includes(entry)) throw new Error(poolRows);
  }
  await page.click('#swap-tab');
  await page.waitForURL('**/#swap/' + pool);
  await page.reload();
  await page.waitForSelector('#pool-trade:visible',{timeout:6000});
  await page.click('#connect');
  await act('pool-withdraw','Liquidity withdrawn');
  if (await balance(pool) || await heldBy(pool) || await heldBy(sender) !== 97999999999999999999n) {
    throw new Error('Withdrawal mismatch');
  }
  return {network:'local Anvil only', hash, address, token, collection, verifyArt, pool, preview};
}
