// Run with the local Rust test server and a disposable Anvil chain only.
async page => {
  const app = 'http://127.0.0.1:13000';
  const rpc = 'http://127.0.0.1:18545';
  const request = async (method,params=[]) => {
    const result = await page.request.post(rpc,{data:{jsonrpc:'2.0',id:1,method,params}});
    const body = await result.json();
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  if (!(await request('web3_clientVersion')).toLowerCase().includes('anvil') ||
      await request('eth_chainId') !== '0x14a34') throw new Error('Local Anvil required');
  const [seller,buyer] = await request('eth_accounts');
  const prepare = async (route,data) => {
    const reply = await page.request.post(app + '/api/' + route,{data});
    if (!reply.ok()) throw new Error(await reply.text());
    return reply.json();
  };
  const send = async (route,data) => {
    const tx = await prepare(route,data);
    const hash = await request('eth_sendTransaction',[tx]);
    let receipt;
    for (let i = 0; i < 50 && !receipt; i++) {
      receipt = await request('eth_getTransactionReceipt',[hash]);
      if (!receipt) await page.waitForTimeout(100);
    }
    if (receipt?.status !== '0x1') throw new Error('Failed setup transaction ' + hash);
    return receipt.contractAddress;
  };
  const collection = await send('orbitals',{action:'deploy',from:seller});
  const token = await send('moonbyte',{action:'deploy',from:seller});
  await send('orbitals',{action:'mint',contract:collection,id:6,from:seller});
  await send('moonbyte',{action:'mint',contract:token,from:buyer});
  const word = addr => addr.slice(2).padStart(64,'0');
  const call = async (to,data) => BigInt(await request('eth_call',[{to,data},'latest']));
  const balance = owner => call(token,'0x70a08231' + word(owner));
  const owner = () => call(collection,'0x6352211e' + '6'.padStart(64,'0'));
  const check = (test,message) => {if (!test) throw new Error(message);};
  await page.exposeFunction('testRPC',request);
  await page.addInitScript(wallet => {
    window.wallet = wallet;
    window.ethereum = {
      on(event,fn) { if (event === 'accountsChanged') window.changed = fn; },
      request({method,params}) {
        if (['eth_accounts','eth_requestAccounts'].includes(method)) return Promise.resolve([window.wallet]);
        return window.testRPC(method,params || []);
      }
    };
  },seller);
  const switchTo = wallet => page.evaluate(addr => {
    window.wallet = addr;
    window.changed([addr]);
  },wallet);
  await page.route('**/api/history/*',route => route.fulfill({json:[]}));
  await page.route('**/api/market/*/events',route => route.fulfill({json:[]}));
  await page.goto(app + '/#market/new/' + collection + '/' + token);
  const action = async (text,button='market-action') => {
    await page.click('#' + button,{timeout:5000});
    await page.click('#action',{timeout:5000});
    await page.locator('#market-result').getByText(text,{exact:true}).waitFor({timeout:7000});
    check(!await page.innerText('#notice'),await page.innerText('#notice'));
  };
  await page.click('#connect');
  await action('Market deployed','market-deploy');
  await page.waitForSelector('#market-price:visible',{timeout:6000});
  const market = await page.getAttribute('#market-link','title');
  const allowance = () => call(token,'0xdd62ed3e' + word(buyer) + word(market));
  const listing = async price => {
    await page.fill('#market-price',price,{timeout:5000});
    await action('Planet listed');
    check(await owner() === BigInt(market),'Missing escrow');
  };
  const reject = async tx => {
    const reverted = await request('eth_call',[tx,'latest']).then(()=>false,()=>true);
    check(reverted,'Expected onchain revert');
  };
  await listing('8');
  const cancel = await prepare('market',{action:'cancel',market,from:seller,id:6});
  await reject({...cancel.tx,from:buyer});
  await switchTo(buyer);
  await action('Approved. Review the purchase again.');
  check(await allowance() === 8n*10n**18n,'Wrong approval');
  const prev = await prepare('market',{action:'buy',market,from:buyer,id:6,seller,price:'8'});
  await switchTo(seller);
  await action('Listing canceled');
  check(await owner() === BigInt(seller),'Cancel did not return NFT');
  await listing('7.125');
  await reject(prev.tx);
  await page.reload();
  await page.waitForSelector('#market-link:visible',{timeout:6000});
  await page.click('#connect');
  await switchTo(buyer);
  await action('Approval revoked');
  check(await allowance() === 0n,'Revoke failed');
  await action('Approved. Review the purchase again.');
  const cost = 7125000000000000000n;
  check(await allowance() === cost,'Approval not exact');
  await action('Purchase confirmed');
  check(await owner() === BigInt(buyer) && await allowance() === 0n,'Settlement failed');
  check(await balance(seller) === cost && await balance(buyer) === 100n*10n**18n-cost,'Incorrect payment');
  await page.click('#history');
  check((await page.innerText('#rows')).includes('Buy Orbitals #6'),'Buyer history missing');
  await switchTo(seller);
  check((await page.innerText('#rows')).includes('Sell Orbitals #6'),'Seller history missing');
  await page.click('#nft-tab');
  await page.click('#market-tab');
  await page.waitForSelector('#market-link:visible',{timeout:5000});
  return {market,collection,token,price:'7.125 MBYT',sold:true};
}
