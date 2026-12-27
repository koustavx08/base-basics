// Public project smoke test. Never enters account details or starts OAuth.
async page=>{
  const origin='http://127.0.0.1:3000';
  const errors=[];
  page.on('pageerror',error=>errors.push(error.name));
  page.on('console',event=>{if(event.type()==='error')errors.push(event.text().split('?')[0].slice(0,128))});
  await page.addInitScript(()=>{
    window.violations=[];
    window.walletRequests=[];
    window.ethereum={request:async({method})=>{
      window.walletRequests.push(method);
      throw Object.assign(Error('Canceled'),{code:4001});
    }};
    window.addEventListener('securitypolicyviolation',event=>violations.push(event.effectiveDirective));
  });
  const response=await page.goto(origin);
  if(!response.headers()['content-security-policy']?.includes('https://auth.privy.io'))throw Error('Privy is not configured on this origin');
  if(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/privy.js'))))throw Error('SDK loaded before consent');
  const open=async()=>{
    await page.click('#connect');
    await page.waitForSelector('#browser-login:visible');
    await page.click('#action');
    await page.waitForSelector('[role=dialog] input[type=email]',{timeout:20000});
  };
  const cancel=async()=>{
    await page.click('[aria-label="close modal"]');
    await page.waitForSelector('#connect:enabled',{timeout:4000});
  };
  await open();
  const google=await page.locator('[role=dialog]').getByText('Google',{exact:true}).isVisible();
  await cancel();
  await open();
  await cancel();
  if(await page.evaluate(()=>window.walletRequests.length))throw Error('Unexpected browser wallet request during Privy login');
  await page.click('#connect');
  await page.click('#browser-login');
  await page.locator('#notice').filter({hasText:'canceled'}).waitFor({timeout:5000});
  const requests=await page.evaluate(()=>window.walletRequests);
  if(requests.join()!=='eth_requestAccounts')throw Error('Incorrect browser wallet request');
  const violations=await page.evaluate(()=>window.violations);
  if(errors.length||violations.length)throw Error(JSON.stringify({errors,violations}));
  return {email:true,google,closedAndReopened:true,requests,errors,violations};
}
