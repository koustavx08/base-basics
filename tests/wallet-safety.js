// In a fresh Playwright session. The mock rejects access and never signs.
async page => {
  const origin = 'http://127.0.0.1:3000';
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.calls=[];
    window.policyErrors=[];
    window.addEventListener('securitypolicyviolation',e=>policyErrors.push(e.violatedDirective));
    window.addEventListener('eip6963:requestProvider',()=>{
      calls.push('discover');
      const provider={request:async({method})=>{
        calls.push(method);
        throw Object.assign(Error('Cancelled'),{code:4001});
      }};
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail:{info:{name:'Test wallet'},provider}}));
    });
  });
  const response=await page.goto(origin);
  if(origin.startsWith('https:')&&!response.headers()['content-security-policy']?.includes("script-src 'self'"))throw Error('Missing CSP');
  await page.click('.safety summary');
  await page.click('.safety a[href="#activity"]');
  await page.waitForSelector('#lookup:visible');
  await page.click('.safety summary');
  await page.click('#dashboard');
  await page.waitForSelector('#studio .launcher',{timeout:15000});
  await page.click('a[href="#studio/auctions"]');
  await page.waitForSelector('#studio .worlds img',{timeout:15000});
  await page.waitForFunction(()=>[...document.querySelectorAll('.worlds img')].every(img=>img.naturalWidth>0));
  if(await page.evaluate(()=>calls.length))throw Error('Premature wallet request');
  for(const width of [320,390,1024]){
    await page.setViewportSize({width,height:850});
    if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Horizontal overflow at '+width);
  }
  await page.click('#connect');
  await page.locator('#notice').filter({hasText:'canceled'}).waitFor({timeout:5000});
  const result=await page.evaluate(()=>({calls,policyErrors}));
  if(result.calls.join()!= 'discover,eth_requestAccounts'||result.policyErrors.length||errors.length)
    throw Error(JSON.stringify({result,errors}));
  return result;
}
