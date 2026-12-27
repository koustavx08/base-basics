// Mock Privy's login boundary. Never uses an actual account or sends a transaction.
async page=>{
  const origin='http://127.0.0.1:3000';
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route(origin+'/',async route=>{
    const raw=await route.fetch();
    const body=(await raw.text()).replace('<html lang="en">','<html lang="en" data-privy-app="test0000000000001">');
    await route.fulfill({response:raw,body});
  });
  await page.route('**/api/balance/*',r=>r.fulfill({json:{eth:'0.001'}}));
  await page.route('**/api/history/*',r=>r.fulfill({json:[]}));
  await page.route('**/api/suite/events',r=>r.fulfill({json:[]}));
  await page.route('**/privy.js',r=>r.fulfill({contentType:'text/javascript',body:`
    window.loaded=true;
    export async function openPrivy({appId}) {
      if(appId!=='test0000000000001') throw Error('wrong app');
      if(window.cancelLogin)throw Error('Login canceled');
      let chain;
      return {
        wallet:{
          address:'0x'+'1'.repeat(40),
          async switchChain(id){chain=id},
          async getEthereumProvider(){
            const id=chain;
            return {async request({method}) {
              if(method==='eth_chainId')return id;
              if(method==='eth_getCode')return '0x01';
              throw Error('Unexpected wallet method '+method);
            }};
          }
        },
        logout:async()=>{window.signedOut=true}
      };
    }`}));
  await page.goto(origin);
  const click=id=>page.click('#'+id,{timeout:5000});
  await click('connect');
  check(await page.isVisible('#browser-login'),'No browser wallet fallback');
  check(!await page.evaluate(()=>window.loaded),'Loaded Privy before consent');
  await click('browser-login');
  await page.waitForSelector('#dialog-title:has-text("Browser wallet needed")');
  await click('dismiss');
  await page.evaluate(()=>window.cancelLogin=true);
  await click('connect');await click('action');
  await page.waitForSelector('#notice:has-text("Login canceled")',{timeout:4000});
  await page.evaluate(()=>window.cancelLogin=false);
  await click('connect');await click('action');
  await page.waitForSelector('#connect:has-text("0x1111")',{timeout:4000});
  await click('connect');
  check(!await page.isVisible('#renew-account'),'Unexpected extension permissions option');
  await click('action');
  await page.waitForFunction(()=>window.signedOut===true,null,{timeout:5000});
  await page.waitForSelector('#connect:has-text("Connect wallet")');
  const result=await page.evaluate(async()=>{
    const {embeddedProvider}=await import('/embedded.js');
    const address='0x'+'1'.repeat(40);
    let id;
    const provider=await embeddedProvider({wallet:{
      address,switchChain:async chain=>{id=chain},
      getEthereumProvider:async()=>{
        const chain=id;
        return {request:async({method})=>{
          if(method==='eth_chainId')return chain;
          throw Error('Forwarded a disallowed signing request');
        }};
      }
    }});
    const change=chainId=>provider.request({method:'wallet_switchEthereumChain',params:[{chainId}]});
    const read=()=>provider.request({method:'eth_chainId'});
    const base=await read();
    await change('0xaa36a7');
    const l1=await read();
    const rejected=await Promise.all([
      change('0x1'),
      provider.request({method:'eth_sendTransaction',params:[{from:address,chainId:'0x14a34'}]}),
      provider.request({method:'personal_sign',params:['0x1234',address]})
    ].map(p=>p.then(()=>false,error=>!error.message.includes('Forwarded'))));
    return base==='0x14a34'&&l1==='0xaa36a7'&&rejected.every(Boolean);
  });
  check(result,'Wrong provider or network restriction');
  check(!errors.length,errors.join(', '));
  return 'Privy chooser, lazy loading, cancellation, embedded connection, logout and chain guards passed';
}
