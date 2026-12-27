// After tests/suite.cjs, with a fresh Anvil chain and Rust anvil_server.
async page => {
  const rpc = async (method,params=[])=>{
    const reply=await page.request.post('http://127.0.0.1:18545',{data:{id:1,jsonrpc:'2.0',method,params}});
    const body=await reply.json();
    if(body.error)throw Error(body.error.message);
    return body.result;
  };
  if(!/anvil/i.test(await rpc('web3_clientVersion'))||await rpc('eth_chainId')!=='0x14a34')throw Error('Anvil only');
  const [alice,bob]=await rpc('eth_accounts');
  await page.exposeFunction('suiteRpc',rpc);
  await page.addInitScript(owner=>{
    window.owner=owner;
    window.ethereum={
      on(k,fn){if(k==='accountsChanged')window.change=fn},
      request({method,params}){
        if(['eth_requestAccounts','eth_accounts'].includes(method))return Promise.resolve([window.owner]);
        if(window.rejectSend&&method==='eth_sendTransaction')throw Object.assign(Error('Rejected'),{code:4001});
        return window.suiteRpc(method,params||[]);
      }
    };
  },alice);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/suite/events',route=>route.fulfill({json:[]}));
  await page.goto('http://127.0.0.1:13000/#studio');
  await page.click('#connect');
  const view=async key=>{
    await page.evaluate(k=>location.hash='#studio/'+k,key);
    await page.waitForFunction(k=>document.querySelector('#studio h2')&&document.querySelector('#studio h2').textContent===k,
      {vault:'MoonVault',profile:'Profile',auctions:'Auctions',treasury:'Treasury',pocket:'Pocket',pilot:'Pilot',race:'Star Sprint',drops:'Airdrops',bridge:'Bridge'}[key],{timeout:5000});
    if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Horizontal overflow on '+key);
  };
  const click=key=>page.click('[data-act="'+key+'"]',{timeout:5000});
  const status=text=>page.locator('.feedback').filter({hasText:text}).waitFor({timeout:9000});
  const send=async (key,title)=>{
    await click(key);
    await page.click('#action',{timeout:4000});
    await status(title+' · Confirmed');
    await page.waitForSelector('#studio .heading button:enabled');
  };
  for(const key of ['auctions','treasury','pocket','pilot','race','bridge','profile'])await view(key);
  await click('signin');
  await page.fill('[name=nickname]','Nova',{timeout:5000});
  await click('save');await status('Name saved');
  await click('logout');await status('Signed out');
  await view('vault');
  await page.evaluate(()=>window.rejectSend=true);
  await click('stake');await page.click('#action');
  await page.locator('#notice').filter({hasText:'canceled'}).waitFor({timeout:4000});
  await page.evaluate(()=>window.rejectSend=false);
  await send('stake','Approve MBYT');
  await send('stake','Stake');
  await rpc('evm_increaseTime',[60]);await rpc('evm_mine');
  await send('exit','Unstake');
  await view('drops');
  await page.fill('[name=recipients]',bob);
  await send('distribute','Approve MBYT');
  await send('distribute','Create drop');
  await page.evaluate(addr=>{window.owner=addr;window.change([addr])},bob);
  await send('claim','Claim drop');
  if(errors.length)throw Error(errors.join(', '));
  return 'All views, SIWE, profile, cancellation, approvals, stake/exit and two-wallet airdrop passed';
}
