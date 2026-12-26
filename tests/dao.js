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
  const [alice,bob] = await request('eth_accounts');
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
  const token = await send('moonbyte',{action:'deploy',from:alice});
  await send('moonbyte',{action:'mint',contract:token,from:alice});
  await send('moonbyte',{action:'mint',contract:token,from:bob});
  const word = addr => addr.slice(2).padStart(64,'0');
  const call = async (to,data) => BigInt(await request('eth_call',[{to,data},'latest']));
  const balance = owner => call(token,'0x70a08231' + word(owner));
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
  },alice);
  const switchTo = wallet => page.evaluate(addr => {
    window.wallet = addr;
    window.changed([addr]);
  },wallet);
  await page.route('**/api/history/*',route => route.fulfill({json:[]}));
  await page.route('**/api/dao/*/events',route => route.fulfill({json:[]}));
  await page.goto(app + '/#dao/new/' + token);
  const action = async (text,button='vote-review') => {
    await page.click('#' + button,{timeout:5000});
    await page.click('#action',{timeout:5000});
    await page.locator('#dao-result').getByText(text,{exact:true}).waitFor({timeout:7000});
    check(!await page.innerText('#notice'),await page.innerText('#notice'));
  };
  await page.click('#connect');
  await action('MoonDAO deployed','dao-deploy');
  await page.waitForSelector('#proposal-title:visible',{timeout:6000});
  const dao = await page.getAttribute('#dao-link','title');
  const title = 'Should we mint a second collection? 🪐';
  await page.fill('#proposal-title',title);
  await action('Proposal published','proposal-review');
  await page.waitForURL('**/#dao/' + dao + '/1',{timeout:6000});
  check(await page.innerText('#poll-title') === title,'Title mismatch');
  const approve = 'Approved. Review your vote again.';
  const allowance = user => call(token,'0xdd62ed3e' + word(user) + word(dao));
  const rejected = async data => {
    const r=await page.request.post(app + '/api/dao',{data:{dao,id:1,from:alice,...data}});
    check(r.status() === 409,'Expected conflict');
  };
  const rejectOnChain = async tx => {
    const reverted = await request('eth_call',[tx,'latest']).then(()=>false,()=>true);
    check(reverted,'Expected contract rejection');
  };
  const unit = 10n**18n;
  const first = 125n*unit/10n;
  await page.fill('#vote-amount','12.5');
  await action(approve);
  check(await allowance(alice) === first,'Approval not exact');
  const vote={action:'vote',from:alice,dao,id:1,support:true,amount:'12.5'};
  const plan = await prepare('dao',vote);
  await action('Vote recorded');
  await page.locator('#poll-yes:text-is("12.5 MBYT")').waitFor({timeout:6000});
  check(await allowance(alice) === 0n && await balance(dao) === first,'Lock mismatch');
  await rejected(vote);
  await rejectOnChain(plan.tx);
  await rejected({action:'reclaim'});
  const transfer = await page.request.post(app+'/api/moonbyte',{data:{action:'transfer',from:alice,contract:token,to:bob,amount:'100'}});
  check(transfer.status()===400,'Locked funds transferable');
  await switchTo(bob);
  await page.selectOption('#vote-side','no');
  await page.fill('#vote-amount','7');
  await action(approve);
  await action('Vote recorded');
  await page.locator('#poll-no:text-is("7 MBYT")').waitFor({timeout:6000});
  check(await balance(dao) === first+7n*unit,'Bad escrow');
  await page.reload();
  await page.locator('#poll-no:text-is("7 MBYT")').waitFor({timeout:6000});
  await page.click('#connect');
  await request('evm_increaseTime',[301]);
  await request('evm_mine');
  await page.click('#dao-refresh');
  await page.locator('#poll-state:text-is("Passed")').waitFor({timeout:6000});
  await rejected(vote);
  const reclaim = await prepare('dao',{action:'reclaim',from:alice,dao,id:1});
  await action('MBYT reclaimed','dao-reclaim');
  await rejectOnChain(reclaim.tx);
  await rejected({action:'reclaim'});
  await switchTo(bob);
  await action('MBYT reclaimed','dao-reclaim');
  check(await balance(dao)===0n && await balance(alice)===100n*unit && await balance(bob)===100n*unit,'Incorrect refund');
  await page.click('#dao-compose summary');
  await page.fill('#proposal-title','Should we continue?');
  await action('Proposal published','proposal-review');
  await page.waitForURL('**/#dao/' + dao + '/2',{timeout:6000});
  await page.click('#dao-prev');
  await page.locator('#poll-yes:text-is("12.5 MBYT")').waitFor({timeout:6000});
  check((await page.innerText('#vote-info')).includes('Tokens reclaimed'),'Lost receipt');
  await page.click('#history');
  const rows = await page.innerText('#rows');
  check(rows.includes('Proposal #2') && rows.includes('Reclaim from #1'),rows);
  await page.goto(app + '/#dao/' + dao + '/1');
  await page.locator('#poll-state:text-is("Passed")').waitFor({timeout:6000});
  return {dao,token,yes:'12.5',no:'7',fullyRefunded:true};
}
