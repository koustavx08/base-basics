// Run on a fresh Playwright page with the local server running. No real wallet is used.
async page => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const origin = 'http://127.0.0.1:3000';
  const account = '0x' + '1'.repeat(40);
  const click = id => page.locator('#' + id).click({timeout: 4000});
  const wait = text => page.getByText(text, {exact: false}).first().waitFor({timeout: 6000});

  await page.goto(origin);
  await click('connect');
  await wait('Browser wallet needed');
  await click('dismiss');
  await page.addInitScript(owner => {
    const events = {};
    window.mock = { chain: '0x1', owner, sent: [], events, grants: 0, attempts: 0 };
    window.ethereum = {
      on(name, fn) { events[name] = fn; },
      async request({method, params}) {
        switch (method) {
          case 'eth_accounts': return [mock.owner];
          case 'eth_requestAccounts':
            if (mock.denied) throw {code: 4100};
            return [mock.owner];
          case 'eth_chainId': return mock.chain;
          case 'wallet_switchEthereumChain':
            if (!mock.denySwitch) mock.chain = params[0].chainId;
            return null;
          case 'wallet_requestPermissions':
            if (mock.chain !== '0x14a34' || JSON.stringify(params) !== '[{"eth_accounts":{}}]') {
              throw new Error('Incorrect permission request');
            }
            if (mock.cancelGrant) throw {code: 4001};
            mock.grants++;
            mock.denied = false;
            return [{parentCapability: 'eth_accounts'}];
          case 'eth_sendTransaction':
            mock.attempts++;
            if (mock.denied) throw {code: 4100};
            if (mock.reject) throw {code: 4001};
            mock.sent.push(params[0]);
            return mock.nextHash || '0x' + 'a'.repeat(64);
          default: throw new Error('Unexpected method ' + method);
        }
      }
    };
  }, account);
  await page.route('**/api/balance/*', route => route.fulfill({json: {eth: '0.0123456'}}));
  await page.route('**/api/history/*', route => route.fulfill({json: []}));
  await page.route('**/api/receipt/*', route => route.fulfill({json: {status: 'Confirmed'}}));
  await page.reload();
  await page.evaluate(() => { mock.denied = true; });
  await click('connect');
  await wait('eth_requestAccounts, 4100');
  await page.evaluate(() => { mock.denied = false; });
  await page.locator('#value').fill('0.001');
  await click('connect');
  await wait('0.012346');
  check(await page.locator('#value').inputValue() === '0.001', 'Connecting cleared the draft');
  check(await page.evaluate(() => mock.chain === '0x1'), 'Connection requested a network switch');
  await click('self');
  check(await page.locator('#recipient').inputValue() === account, 'Wrong recipient');
  await page.locator('#value').fill('0.0000000000000000001');
  await click('submit');
  await wait('up to 18 decimal places');
  await page.locator('#value').fill('0.001');
  await click('submit');
  await wait('Review transfer');
  await page.evaluate(() => { mock.chain = '0x1'; mock.denySwitch = true; });
  await click('action');
  await wait('Switch your wallet');
  check(await page.evaluate(() => mock.sent.length === 0), 'Attempted wrong-chain send');
  await page.evaluate(() => { mock.denySwitch = false; mock.reject = true; });
  await click('submit');
  await click('action');
  await wait('Request canceled');
  await page.evaluate(() => { mock.reject = false; mock.denied = true; });
  await click('submit');
  await click('action');
  await wait('eth_sendTransaction, 4100');
  check(await page.locator('#submit').isDisabled(), 'Stale authorization');
  await page.evaluate(() => { mock.chain = '0x1'; mock.cancelGrant = true; });
  await click('renew-access');
  await wait('Request canceled');
  check(await page.locator('#submit').isDisabled(), 'Canceled renewal enabled signing');
  await page.evaluate(() => { mock.cancelGrant = false; });
  await click('renew-access');
  await wait('Review your transaction again');
  check(await page.evaluate(() => mock.grants === 1 && mock.attempts === 2), 'Unexpected send during renewal');
  await click('self');
  await page.locator('#value').fill('0.001');
  await click('submit');
  await click('action');
  await wait('Confirmed');
  const sent = await page.evaluate(() => mock.sent);
  check(sent.length === 1 && sent[0].value === '0x38d7ea4c68000' &&
        sent[0].chainId === '0x14a34' && sent[0].from === account && sent[0].to === account,
        'Unexpected wallet request');
  await click('connect');
  await click('renew-account');
  await wait('Review your transaction again');
  check(await page.evaluate(() => mock.grants === 2 && mock.attempts === 3), 'Account menu sent a transaction');
  await click('theme');
  await click('send');
  for (const width of [320, 390, 540, 768, 1440]) {
    await page.setViewportSize({width, height: 800});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width);
  }
  await page.evaluate(() => mock.events.accountsChanged([]));
  await wait('Connect wallet');
  check(await page.locator('#submit').isDisabled(), 'Still enabled after disconnect');
  await page.evaluate(() => {
    const announce = (name, provider) => window.dispatchEvent(new CustomEvent('eip6963:announceProvider',
      { detail: { info: { name }, provider } }));
    announce('Wallet A', {request: () => { throw new Error('Wrong provider'); }});
    announce('Wallet B', window.ethereum);
  });
  await click('connect');
  await page.selectOption('#providers', { label: 'Wallet B' });
  await click('action');
  await wait('0.012346');
  // A creation transaction has no "to" until its receipt supplies a contract.
  const token = '0x' + '2'.repeat(40);
  const pool = '0x' + '3'.repeat(40);
  const hash = '0x' + 'b'.repeat(64);
  let mined = false;
  await page.route('**/api/pool', route => route.fulfill({json:{
    action:'deploy', token, tx:{from:account,chainId:'0x14a34',data:'0x1234',value:'0x0'}
  }}));
  await page.route('**/api/receipt/' + hash, route => route.fulfill({json:
    mined ? {status:'Confirmed',contract:pool} : {status:'Pending'}
  }));
  await page.route('**/api/pool/*/state/*', route => route.fulfill({json:{
    token, provider:account, eth:'0', tokens:'0', balance:'100', approved:false
  }}));
  await page.route('**/api/pool/*/events', route => route.fulfill({json:[]}));
  await page.evaluate(hash => { mock.nextHash = hash; }, hash);
  await click('swap-tab');
  await page.fill('#pool-token',token);
  await click('pool-deploy');
  await click('action');
  await wait('Submitted');
  const notice = await page.innerText('#notice');
  check(!notice, notice);
  await click('history');
  const row = page.locator('#rows .row').filter({hasText:'Moonpool deployment'});
  await row.getByText('Pending').waitFor({timeout:3000});
  mined = true;
  await row.getByText('Confirmed').waitFor({timeout:8000});
  check((await row.innerText()).includes('0x3333…3333'), 'Missing deployed address');
  check(await page.evaluate(() => mock.sent.length === 2), 'Duplicate wallet submission');
  return 'Wallet flow passed';
}
