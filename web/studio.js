// One snapshot supplies every dashboard view. Signing stays in the selected provider.
const pages = {
  vault:['MoonVault','Stake & claim'], auctions:['Auctions','Bid on Orbitals'],
  treasury:['Treasury','Vote on grants'], profile:['Profile','Sign in with Ethereum'],
  pocket:['Pocket','Gasless payments'], drops:['Airdrops','Check eligibility'],
  pilot:['Pilot','Automate sales'], bridge:['Bridge','Sepolia to Base'],
  race:['Star Sprint','Play for MBYT']
};
const zero = '0x' + '0'.repeat(40);
const bridge = '0xfd0Bf71F60660E2f608ed56e1659C450eB113120';
const esc = x => String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const short = x => x.slice(0,6) + '…' + x.slice(-4);
const btn = (key,label,disabled=false) => `<button data-act="${key}" ${disabled?'data-off disabled':''}>${label}</button>`;
const field = (key,label,value='',numeric=true) => `<label>${label}<input name="${key}" ${numeric?'inputmode="decimal"':''} autocomplete="off" value="${esc(value)}"></label>`;
const card = (title,content) => `<article><h3>${title}</h3>${content}</article>`;
const line = (title,value) => `<div class="metric"><span>${title}</span><strong>${value}</strong></div>`;
const clock = end => `<span data-end="${end}"></span>`;
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const now = () => Math.floor(Date.now()/1000);
const txKey = 'base-basics:84532:suite:pending';

export function studio({api,explorer,account,viewed,run,connect,dialog,notice,submitTransaction,submitted,checkReceipts,showHistory,wallet,switchNetwork,same}) {
  const root = document.querySelector('#studio');
  const value = key => root.querySelector('[name="'+key+'"]').value.trim();
  const link = address => `<a target="_blank" rel="noopener" href="${explorer}/address/${address}" title="${address}">${short(address)} ↗</a>`;
  let eth,abi,net,s,art,sponsored,mode='',owner,profile={},events=[],prediction;
  let busy=false,revision=0,received=0,last='',planet=1,automating=false;
  let ids = {grant:0,drop:0,race:0};
  let pending = JSON.parse(localStorage.getItem(txKey)||'null');
  if (pending) submitted.set(pending.hash.toLowerCase(),pending);
  const amount = x => eth.formatEther(x).replace(/\.0$/,'');
  const mb = x => amount(x)+' MBYT';
  const mine = address => owner!==zero && same(owner,address);
  const signed = () => mine(profile.account)&&profile.expires>now()&&mine(account());
  const time = () => s.nowTime+BigInt(Math.max(0,now()-received));
  const id = key => ids[key] || Number(({grant:s.grantsTotal,drop:s.drops,race:s.games})[key]);
  const planetImg = i => `<img src="${art[i-1].image}" alt="${esc(art[i-1].name)}">`;
  const pager = (key,total) => `<div class="pager">${btn(key+'Prev','Previous',id(key)<=1)} #${id(key)} of ${total} ${btn(key+'Next','Next',id(key)>=total)}</div>`;
  const selectPlanet = (all=false) => `<div class="worlds">${s.owners.map((addr,i)=>
    `<button data-act="planet${i+1}" aria-pressed="${planet===i+1}" ${!all&&!mine(addr)?'data-off disabled':''}>${planetImg(i+1)}#${i+1}${s.auctions[i].end?' •':''}</button>`).join('')}</div>`;
  const signIn = () => signed() ? '' : btn('signin','Sign in with Ethereum');
  const log = rows => rows.slice(0,8).map(row=>`<a class="event" href="${explorer}/tx/${row.hash}" target="_blank" rel="noopener"><span>${esc(row.title)}<small>${new Date(row.time).toLocaleString()}</small></span>${row.amount==='0'?'':esc(row.amount)+' MBYT'} ↗</a>`).join('') || '<p>No recent actions indexed.</p>';

  function dashboard(){
    const held = s.owners.map((a,i)=>mine(a)?i+1:0).filter(Boolean);
    const activity = new Set(events.map(e=>e.hash)).size;
    return `${owner===zero?'':`<div class="stats">${line('Available MBYT',amount(s.balance))}${line('Staked MBYT',amount(s.position.amount))}${line('Orbitals',held.length)}</div>`}
      ${held.length?'<div class="owned">'+held.map(planetImg).join('')+'</div>':''}
      <div class="launcher">${Object.entries(pages).map(([k,[name,detail]],i)=>`<a href="#studio/${k}">${icon(['moon','clock','cube','wallet','send-icon','drop','refresh','up','sun'][i])}<span>${name}<small>${k==='drops'&&s.gift?mb(s.gift)+' ready':detail}</small></span>${icon('chevron')}</a>`).join('')}</div>
      ${owner===zero?'':card('Recent dashboard activity',line('Transactions',activity)+line('Reward claims',events.filter(e=>e.title==='Claim rewards').length)+log(events))}
      <p>${owner===zero?'View a public address without connecting.':'Includes recent MoonSuite events for this address.'} <a href="#activity">Full activity ${icon('forward')}</a></p>`;
  }
  function vault(){
    const position=s.position;
    return card('Your stake',line('Principal',mb(position.amount))+line('Earned now','<span id="earned"></span>')+
      '<p>Earn up to 1% over one hour. Exit early to collect accrued rewards and principal. One position per wallet.</p>'+
      (position.amount?btn('claimRewards','Claim rewards')+btn('exit','Unstake all'):field('stake','Stake · MBYT','1')+btn('stake','Stake MBYT')))+
      card('Reward pool',line('Total staked',mb(s.staked))+line('Unallocated rewards',mb(s.freeRewards))+field('reserve','Donate MBYT')+btn('reserve','Fund rewards'))+
      card('Staking history',log(events.filter(e=>['Stake','Claim rewards','Unstake','Fund rewards'].includes(e.title))));
  }
  function auctions(){
    const a=s.auctions[planet-1],addr=s.owners[planet-1], noBid=a.bidder===zero;
    let panel=line('Owner',addr===zero?'Unminted':link(addr));
    if(a.end){
      panel=line('Seller',link(a.seller))+line(noBid?'Reserve':'Highest bid',mb(a.price))+
        (noBid?'':line('Leading',link(a.bidder)))+line('Time left',clock(a.end));
      if(time()>=a.end) panel+=btn('settle','Settle now');
      else if(mine(a.seller)&&noBid) panel+=btn('settle','Cancel auction');
      else if(!mine(a.seller)&&!mine(a.bidder)) panel+=field('bid','Your bid · MBYT')+btn('bid','Place bid');
    } else if(mine(addr)){
      panel+=field('price','Reserve · MBYT','1')+'<label>Duration<select name="duration"><option value="300">5 minutes</option><option value="3600">1 hour</option><option value="86400">1 day</option></select></label>'+btn('auction','Start auction');
    } else panel+='<p>No active auction. Select an Orbital you own to start one.</p>';
    return selectPlanet(true)+card(esc(art[planet-1].name),panel)+
      card('Outbid refunds',line('Available',mb(s.credit))+btn('refund','Recover bids',!s.credit))+
      '<p>The seller deposits the NFT until settlement. Winning bids pay the seller. Expired auctions request sponsored settlement while this dashboard is open. Anyone can also settle manually.</p>';
  }
  function treasury(){
    const g=s.grant, live=g.end>time();
    const grant = s.grantsTotal ? pager('grant',s.grantsTotal)+line('Recipient',link(g.recipient))+line('Request',mb(g.amount))+
      line('Support / oppose',amount(g.yes)+' / '+mb(g.no))+line('Voting',g.paid?'Paid':clock(g.end))+
      (s.locked?line('Locked',mb(s.locked))+btn('reclaim','Recover vote',live):
        live?field('weight','Lock MBYT until close','1')+btn('yes','Support')+btn('no','Oppose'):'')+
      (!live&&!g.paid&&g.yes>g.no&&g.yes>=10n**18n?btn('execute','Pay grant',g.amount>s.treasury):''):'<p>No proposals yet.</p>';
    return card('Community grants',line('Treasury',mb(s.treasury))+grant)+card('New proposal',
      '<p>Hold 1 MBYT to propose. Voting lasts five minutes. A majority with at least 1 MBYT in support can pay from available funds.</p>'+
      field('recipient','Recipient address','',false)+field('request','Request · MBYT')+btn('propose','Propose grant'))+
      card('Contribute',field('donate','Donate MBYT')+btn('donate','Fund treasury'));
  }
  function drops(){
    return card('Claim a drop',(s.drops?pager('drop',s.drops):'')+
      (s.gift?line('Available',mb(s.gift))+btn('claim','Claim MBYT'):'<p>No unclaimed allocation for this address in the selected drop.</p>'))+
      card('Create a drop','<p>Up to 50 unique wallets. Unclaimed tokens stay reserved for recipients.</p><label>Addresses, separated by commas or spaces<textarea name="recipients" rows="3"></textarea></label>'+
        field('each','MBYT per wallet','1')+btn('distribute','Review recipients'));
  }
  function pocket(){
    return card('Smart wallet',line('Balance',mb(s.funds))+(s.wallet===zero?'<p>Your first deposit creates your Pocket contract.</p>':line('Pocket',link(s.wallet)))+
      field('deposit','Deposit · MBYT','1')+btn('deposit','Fund Pocket')+btn('withdraw','Withdraw all',!s.funds))+
      card('Sponsored payment','<p>Deposits and withdrawals use gas. Sign a single payment from your Pocket and the sponsor pays its network fee.</p>'+
        field('recipient','Recipient address','',false)+field('payment','Send · MBYT')+
        (signIn()||btn('payment','Sign payment',!sponsored||!s.funds)));
  }
  function pilot(){
    const p=s.plan;
    return card('Price signal',prediction?line('Sell '+esc(prediction.slice)+' MBYT',esc(prediction.spot)+' ETH')+line('Next block estimate',esc(prediction.prediction)+' ETH')+
      line('Signal',prediction.sell?'Sell':'Wait'):'<p>Waiting for five recent quotes.</p>')+
      card('One-hour sell plan','<p>Linear regression on five blocks of pool quotes. Sell on flat or falling forecasts above your minimum, at most once a minute with 0.5% slippage protection. Predictions can be wrong.</p>'+
        (p.remaining?line('Remaining',mb(p.remaining))+line('Per sale',mb(p.slice))+line('Minimum',amount(p.floor)+' ETH')+line('Expires',clock(p.until))+btn('stop','Stop & recover MBYT'):
        field('slice','MBYT per sale','0.1')+field('count','Sales · 1 to 10','2')+field('floor','Minimum test ETH per sale')+btn('start','Review plan',!signed()||!sponsored))+
        signIn()+'<p>Keep Pilot open and signed in for automatic execution. Unsold tokens can be recovered even after expiry. '+link(net.pool)+'</p>');
  }
  function race(){
    const r=s.race;
    let panel='<p>No races yet.</p>';
    if(s.games){
      panel=pager('race',s.games)+line('Prize',mb(r.prize))+
        `<div class="runway">${planetImg(Number(r.first))}<div><strong>${r.left} to go</strong><progress value="${17n-r.left}" max="17"></progress></div>${r.second?planetImg(Number(r.second)):'?'}</div>`+
        line('Host',link(r.host))+(r.second?line('Challenger',link(r.rival)):'');
      if(r.winner!==zero) panel+=line(r.second?'Winner':'Refunded',link(r.winner));
      else {
        panel+=line('Time left',clock(r.deadline));
        if(time()>=r.deadline)panel+=btn('step0','Resolve timeout');
        else if(!r.second)panel+=mine(r.host)?btn('step0','Cancel race'):btn('join','Join with #'+planet,!mine(s.owners[planet-1])||planet===Number(r.first));
        else panel+=mine(r.turn)?[1,2,3].map(i=>btn('step'+i,'Move '+i,i>r.left)).join(''):line('Next turn',link(r.turn));
      }
    }
    return '<p>Choose an Orbital. Take turns advancing 1–3 spaces. Land on 17 to win the host’s prize. The challenger starts. Each turn lasts three minutes. Both NFTs stay in their wallets.</p>'+
      selectPlanet()+card('Race lobby',panel)+card('Open a race','<p>Wait up to 10 minutes for a challenger. Cancel before anyone joins.</p>'+field('prize','Winner’s prize · MBYT','1')+btn('host','Host with #'+planet,!mine(s.owners[planet-1])));
  }
  function bridgeView(){
    const hash=localStorage.getItem('bridge:'+owner);
    return card('Ethereum Sepolia → Base Sepolia','<p>Deposit test ETH to the same address via the standard bridge. You need Ethereum Sepolia ETH for the deposit and gas. Arrival on Base may take several minutes.</p>'+
      line('Destination',link(owner))+field('eth','Sepolia ETH')+btn('bridge','Review deposit')+
      (/^0x[a-f0-9]{64}$/i.test(hash)?`<p><a target="_blank" rel="noopener" href="https://sepolia.etherscan.io/tx/${hash}">Last L1 deposit ↗</a> · <span id="bridge-status">Checking receipt…</span></p>`:''));
  }
  function profileView(){
    return card('Wallet identity',line('Address',link(owner))+
      (signed()?line('Session expires',new Date(profile.expires*1000).toLocaleTimeString())+
        field('nickname','Display name',profile.name||localStorage.getItem('nickname:'+owner)||'',false)+btn('save','Save name')+btn('logout','Sign out'):
        '<p>Sign a message to start a one-hour session. Your display name stays on this device. Signing in grants no token approvals.</p>'+signIn()));
  }

  function tick(){
    if(root.hidden||!s)return;
    const t=time();
    for(const el of root.querySelectorAll('[data-end]')){
      const seconds=Number(BigInt(el.dataset.end)-t);
      el.textContent=seconds<=0?'Closed':[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
    }
    const earned=root.querySelector('#earned');
    if(earned){
      const {amount:principal,start,paid}=s.position;
      earned.textContent=mb(principal/100n*((t-start)>3600n?3600n:t-start)/3600n-paid);
    }
  }
  function render(locked){
    busy=locked;
    root.querySelectorAll('button').forEach(b=>b.disabled=busy||!!pending||b.hasAttribute('data-off'));
  }
  function draw(preserve=true){
    const focused=root.contains(document.activeElement)?document.activeElement:null;
    const drafts=preserve?[...root.querySelectorAll('[name]')].map(f=>[f.name,f.value]):[];
    const title=mode?pages[mode][0]:signed()&&profile.name?esc(profile.name):'Dashboard';
    const views={vault,auctions,treasury,profile:profileView,pocket,drops,pilot,bridge:bridgeView,race};
    root.innerHTML=`<div class="heading">${mode?'<a href="#studio">Dashboard</a>'+icon('chevron'):''}<h2>${title}</h2>${btn('refresh',icon('refresh')+'Refresh')}</div>
      <div class="feedback" role="status"></div>
      ${!account()?'<p class="identity">'+(owner===zero?'Connect to see your balances.':'Viewing '+link(owner))+btn('connect','Connect wallet')+'</p>':''}
      ${mode?views[mode]():dashboard()}
      ${s.allowance?'<p>Current approval · '+mb(s.allowance)+' '+btn('revoke','Revoke')+'</p>':''}
      <div class="suite-foot">MoonSuite ${link(net.hub)} · <a href="/MoonSuite.sol" target="_blank">Source ↗</a> · Sponsor ${sponsored?'enabled':'offline'}</div>`;
    for(const [name,v] of drafts){
      const input=root.querySelector('[name="'+name+'"]');
      if(input)input.value=v;
    }
    feedback(last);
    tick();
    render(busy);
    if(preserve&&focused){
      const next=[...root.querySelectorAll('button,a,input,select,textarea')].find(el=>
        focused.name?el.name===focused.name:focused.href?el.href===focused.href:
        focused.dataset.act&&el.dataset.act===focused.dataset.act);
      next?.focus({preventScroll:true});
    }
    if(mode==='bridge')checkBridge();
  }
  function feedback(text){
    last=text;
    const el=root.querySelector('.feedback');
    if(el)el.textContent=text;
  }
  async function refresh(preserve=true){
    if(root.hidden)return;
    const current=++revision;
    const user=viewed()||zero;
    try{
      if(!net){
        const [lib,cfg,images]=await Promise.all([import('./ethers.min.js'),api('suite'),api('previews')]);
        eth=lib;net=cfg.network;abi=new lib.Interface(cfg.abi);art=images;sponsored=cfg.sponsored;
      }
      if(current!==revision)return;
      const [raw,identity,logs,signal]=await Promise.all([
        api(`suite/${user}/${ids.grant}/${ids.drop}/${ids.race}`),
        account()?api('session',{action:'status'}).catch(()=>({})): {},
        (!mode||mode==='vault')&&user!==zero?api('suite/events').catch(()=>null):[],
        mode==='pilot'?api('forecast/'+user).catch(()=>null):null
      ]);
      if(current!==revision||root.hidden)return;
      s=abi.decodeFunctionResult('snapshot',raw)[0];
      owner=user;profile=identity;prediction=signal;received=now();
      events=(logs||[]).filter(e=>mine(e.from));
      if(!logs)feedback('Activity index unavailable. Balances are live.');
      if(!preserve&&mode==='race')planet=s.owners.findIndex(mine)+1||1;
      if(!preserve&&mode==='auctions')planet=s.auctions.findIndex(a=>a.end)+1||s.owners.findIndex(mine)+1||1;
      draw(preserve);
      automate();
    }catch(error){
      if(current!==revision)return;
      if(!s)root.innerHTML='<p>Could not load MoonSuite.</p>'+btn('refresh','Retry')+'<div class="feedback"></div>';
      feedback(error.message);
    }
  }
  function open(key){
    mode=Object.hasOwn(pages,key)?key:'';
    s=null;last=pending?'Waiting for confirmation…':'';
    root.innerHTML='<p role="status">Loading dashboard…</p>';
    refresh(false);
  }
  function changed(){
    revision++;s=null;ids={grant:0,drop:0,race:0};
    if(!root.hidden)open(mode);
  }
  function track(entry){
    pending=entry;submitted.set(entry.hash.toLowerCase(),entry);
    localStorage.setItem(txKey,JSON.stringify(entry));
    feedback(entry.title+' submitted. Check Activity for confirmation.');
    render(busy);showHistory();checkReceipts();
  }
  function finish(entry){
    pending=null;localStorage.removeItem(txKey);
    feedback(entry.title+' · '+entry.status+(entry.title==='Approve MBYT'&&entry.status==='Confirmed'?'. Repeat your action to complete it.':''));
    render(busy);refresh();
  }
  async function relay(body,title,from){
    const {hash}=await api('relay',body);
    if(!/^0x[0-9a-f]{64}$/i.test(hash))throw Error('Check Activity for the relay result.');
    track({hash,title,from,to:net.hub,time:new Date().toISOString(),kind:'suite',status:'Pending'});
  }
  async function automate(){
    if(!sponsored||automating||pending||busy||document.hidden||root.hidden||document.querySelector('dialog').open)return;
    automating=true;
    try{
      const i=s.auctions.findIndex(a=>a.end&&a.end<=s.nowTime);
      if(i>=0)await relay({action:'settle',id:i+1,round:Number(s.auctions[i].round)},'Settle auction #'+(i+1),net.sponsor);
      else if(mode==='pilot'&&signed()&&s.plan.remaining&&s.plan.next<=s.nowTime&&s.plan.until>=s.nowTime&&prediction?.sell)
        await relay({action:'pilot',account:owner},'Pilot sale',owner);
    }catch(error){feedback(error.message)}
    finally{automating=false}
  }
  function address(raw){
    if(!eth.isAddress(raw)||[zero,net.hub].some(a=>same(a,raw)))throw Error('Enter a valid recipient address.');
    return eth.getAddress(raw);
  }
  function positive(key){
    const raw=value(key);
    if(!/^\d{1,19}(\.\d{1,18})?$/.test(raw)||eth.parseEther(raw)<=0n)throw Error('Enter a positive amount with up to 18 decimal places.');
    return eth.parseEther(raw);
  }
  const encode=(signature,args)=>new eth.Interface(['function '+signature]).encodeFunctionData(signature.split('(')[0],args);
  function review(title,details,to,data,qty=0n){
    const from=owner;
    dialog(title,details+'\n\nBase Sepolia · '+to,'Continue to wallet',async()=>{
      if(pending||!same(from,account()))throw Error('Refresh your account and try again.');
      const entry=await submitTransaction({from,to,data,value:'0x0',chainId:'0x14a34'},{kind:'suite',title,amount:amount(qty)});
      track(entry);
    });
  }
  function approval(qty){
    review(qty?'Approve MBYT':'Revoke approval',(qty?'Allow MoonSuite to spend exactly '+mb(qty)+'. Repeat your action after confirmation.':'Remove MoonSuite’s current allowance.')+'\nSpender '+net.hub,
      net.token,encode('approve(address,uint256)',[net.hub,qty]),qty);
  }
  function send(title,method,args,spend=0n,detail=''){
    if(spend>s.balance)throw Error('Insufficient available MBYT.');
    if(spend&&s.allowance!==spend)return approval(s.allowance?0n:spend);
    review(title,(spend?mb(spend)+' from your wallet\n':'')+detail,net.hub,abi.encodeFunctionData(method,args),spend);
  }
  async function signin(){
    const user=owner;
    await switchNetwork();
    const {message}=await api('session',{action:'challenge',account:user});
    const signature=await wallet('personal_sign',[eth.hexlify(eth.toUtf8Bytes(message)),user]);
    await api('session',{action:'login',signature});
    feedback('Signed in for one hour.');await refresh();
  }
  function payment(){
    if(!signed())throw Error('Sign in with your wallet first.');
    const recipient=address(value('recipient')),qty=positive('payment'),user=owner;
    if(qty>s.funds)throw Error('Insufficient Pocket funds.');
    const deadline=now()+300;
    const domain={name:'Moon Pocket',version:'1',chainId:84532,verifyingContract:s.wallet};
    const types={Payment:['address recipient','uint256 amount','uint256 nonce','uint256 deadline'].map(x=>{const [type,name]=x.split(' ');return {type,name}})};
    const payload=eth.TypedDataEncoder.getPayload(domain,types,{recipient,amount:qty,nonce:s.nonce,deadline});
    dialog('Pocket payment','Send '+mb(qty)+' to '+recipient+' on Base Sepolia. This signature authorizes payment for five minutes.','Sign payment',async()=>{
      await switchNetwork();
      if(!same(user,account()))throw Error('Account changed.');
      const signature=await wallet('eth_signTypedData_v4',[user,JSON.stringify(payload)]);
      await relay({action:'payment',recipient,amount:amount(qty),deadline,signature},'Pocket payment',user);
    });
  }
  async function checkBridge(){
    const el=root.querySelector('#bridge-status');
    if(!el)return;
    el.textContent='Check L1 on Etherscan';
    try{
      if(!account()||await wallet('eth_chainId')!=='0xaa36a7')return;
      const receipt=await wallet('eth_getTransactionReceipt',[localStorage.getItem('bridge:'+owner)]);
      el.textContent=!receipt?'L1 pending':receipt.status==='0x1'?'L1 confirmed · check Base balance':'L1 failed';
    }catch{}
  }
  function depositETH(){
    const from=owner,qty=positive('eth'),chainId='0xaa36a7';
    const data=encode('bridgeETHTo(address,uint32,bytes)',[from,200000,'0x']);
    dialog('Bridge Sepolia ETH','Switch to Ethereum Sepolia and deposit '+amount(qty)+' test ETH plus gas.\n\nBridge '+bridge+'\n\nReceive on Base Sepolia at '+from,'Switch & review',async()=>{
      if(await wallet('eth_chainId')!==chainId)await wallet('wallet_switchEthereumChain',[{chainId}]);
      if(await wallet('eth_chainId')!==chainId||!same(from,(await wallet('eth_accounts'))[0])||!same(account(),from))throw Error('Check your Ethereum Sepolia account.');
      if(await wallet('eth_getCode',[bridge,'latest'])==='0x')throw Error('Bridge unavailable.');
      const hash=await wallet('eth_sendTransaction',[{from,to:bridge,chainId,data,value:eth.toQuantity(qty)}]);
      if(!/^0x[0-9a-f]{64}$/i.test(hash))throw Error('Check the transfer in your wallet.');
      localStorage.setItem('bridge:'+from,hash);
      feedback('Deposit submitted on Ethereum Sepolia. Check the receipt before retrying.');
      await refresh(false);
    });
  }

  async function act(key){
    if(key==='refresh'){feedback('');return refresh()}
    if(key.startsWith('planet')){planet=Number(key.slice(6));return draw(false)}
    const page=/^(grant|drop|race)(Prev|Next)$/.exec(key);
    if(page){
      ids[page[1]]=id(page[1])+(page[2]==='Prev'?-1:1);
      return refresh(false);
    }
    if(!mine(account()))return connect();
    const a=s.auctions[planet-1],grant=id('grant'),raceId=id('race');
    if(key==='signin')return signin();
    if(key==='logout'||key==='save'){
      const name=key==='save'?value('nickname'):null;
      const result=await api('session',name===null?{action:'logout'}:{action:'profile',name});
      if(name!==null)localStorage.setItem('nickname:'+result.account,name);
      feedback(name===null?'Signed out.':'Name saved.');return refresh(false);
    }
    if(key==='revoke')return approval(0n);
    if(key==='stake'){
      const q=positive('stake');
      if(q<10n**18n||q/100n>s.freeRewards)throw Error('Stake at least 1 MBYT within the reward pool’s capacity.');
      return send('Stake','stake',[q],q,'Earn for up to one hour.');
    }
    if(key==='claimRewards'||key==='exit')return send(key==='exit'?'Unstake':'Claim rewards','harvest',[key==='exit'],0n,'Collect accrued rewards'+(key==='exit'?' and '+mb(s.position.amount)+' principal.':'.'));
    if(key==='reserve'||key==='donate'){
      const q=positive(key);
      return send(key==='reserve'?'Fund rewards':'Fund treasury','fund',[q,key==='donate'],q,'Permanent donation');
    }
    if(key==='auction'){
      const q=positive('price'),duration=Number(value('duration'));
      const data=eth.AbiCoder.defaultAbiCoder().encode(['uint256','uint256'],[q,duration]);
      return review('Auction Orbital #'+planet,'Transfer the NFT to '+net.hub+' for '+duration/60+' minutes. Reserve '+mb(q)+'. Bids are binding.',net.nft,
        encode('safeTransferFrom(address,address,uint256,bytes)',[owner,net.hub,planet,data]));
    }
    if(key==='bid'){
      const q=positive('bid');
      if(q<a.price||(a.bidder!==zero&&q===a.price))throw Error('Meet the reserve or exceed the current bid.');
      return send('Bid on #'+planet,'bid',[planet,a.round,q],q,'Seller '+a.seller);
    }
    if(key==='refund')return send('Recover bids','refund',[],0n,mb(s.credit));
    if(key==='settle')return send('Settle #'+planet,'settle',[planet,a.round],0n,a.bidder===zero?'Return NFT to seller.':'Send NFT to the winning bidder and pay the seller.');
    if(key==='propose'){
      const q=positive('request'),to=address(value('recipient'));
      if(q>s.treasury||s.balance<10n**18n)throw Error('Check treasury funds and the 1 MBYT proposal requirement.');
      ids.grant=0;
      return send('Propose grant','propose',[to,q],0n,mb(q)+' to '+to);
    }
    if(key==='yes'||key==='no'){
      const q=positive('weight');
      return send((key==='yes'?'Support':'Oppose')+' grant #'+grant,'vote',[grant,key==='yes',q],q,'Locked until close. '+mb(s.grant.amount)+' to '+s.grant.recipient);
    }
    if(key==='reclaim')return send('Recover vote','reclaim',[grant],0n,mb(s.locked));
    if(key==='execute')return send('Pay grant #'+grant,'execute',[grant],0n,mb(s.grant.amount)+' to '+s.grant.recipient);
    if(key==='claim')return send('Claim drop','claim',[id('drop')],0n,mb(s.gift));
    if(key==='distribute'){
      const list=value('recipients').split(/[\s,]+/).map(address),each=positive('each');
      if(new Set(list).size!==list.length||list.length>50)throw Error('Use up to 50 distinct addresses.');
      ids.drop=0;
      return send('Create drop','distribute',[list,each],each*BigInt(list.length),mb(each)+' each\n'+list.join('\n'));
    }
    if(key==='deposit'){
      const q=positive('deposit');
      return send('Fund Pocket','deposit',[q],q,'Deposit into your smart wallet.');
    }
    if(key==='withdraw')return review('Withdraw Pocket',mb(s.funds)+' back to '+owner,s.wallet,encode('withdraw()',[]),s.funds);
    if(key==='payment')return payment();
    if(key==='start'){
      const slice=positive('slice'),count=Number(value('count')),floor=positive('floor');
      if(!Number.isInteger(count)||count<1||count>10)throw Error('Choose 1 to 10 whole sales.');
      return send('Start Pilot','start',[slice,count,floor],slice*BigInt(count),count+' sales of '+mb(slice)+' at a minimum of '+amount(floor)+' ETH each. Authorize the sponsor for one hour. ETH goes to '+owner);
    }
    if(key==='stop')return send('Stop Pilot','stop',[],0n,'Recover '+mb(s.plan.remaining));
    if(key==='bridge')return depositETH();
    if(key==='host'){
      const q=positive('prize');ids.race=0;
      return send('Host race','host',[planet,q],q,'Prize for the winner. You play with #'+planet);
    }
    if(key==='join')return send('Join race #'+raceId,'join',[raceId,planet],0n,'Play with #'+planet);
    if(key.startsWith('step'))return send(key==='step0'?'Resolve race':'Advance '+key.slice(4),'move',[raceId,Number(key.slice(4)),s.race.left],0n,'Race #'+raceId);
  }
  root.onclick=event=>{
    const button=event.target.closest('[data-act]');
    if(!button||button.disabled||automating)return;
    run(async()=>{
      try{await act(button.dataset.act)}
      catch(error){feedback(error.message);throw error}
    });
  };
  setInterval(tick,1000);
  setInterval(()=>{
    if(root.hidden||document.hidden||busy||automating||pending||document.querySelector('dialog').open)return;
    if(!root.querySelector('input:focus,textarea:focus,select:focus'))refresh();
  },15000);
  return {open,changed,render,finish,get pending(){return pending}};
}
