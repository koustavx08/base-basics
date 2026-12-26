// One testnet order only. Default is read-only. Pass --buy to execute the fixed order.
const fs = require('node:fs');
const path = require('node:path');
const {Interface, Contract, JsonRpcProvider, parseEther, formatEther, getAddress} =
  require('../target/buyer/node_modules/ethers');
const {buyer,dir} = require('./test-buyer.cjs');
const wallet = buyer();
const from = wallet.address;
const chainId = 84532;
const provider = new JsonRpcProvider('https://sepolia.base.org',chainId,{batchMaxCount:1,cacheTimeout:-1});
const market = '0x0347420044d786670969b3a397878006AC74d79d';
const collection = '0x2e617A8eDA9B9270a63ba73FF407EBe40d9213C6';
const token = '0xA1d247c5c3FbDf0D758BBE1aF3C499a82dfc6e55';
const seller = '0xfAB18cd0c013e6A5F71d817000fB18A2A834F8BC';
const price = '10';
const id = 6;
const amount = parseEther(price);
const order = {action:'buy',market,from,id,price,seller};
const abi = new Interface(['function mint()', 'function approve(address,uint256)',
  'function buy(uint256,address,uint128)', 'event Order(address indexed seller,address indexed buyer,uint8 action,uint256 id,uint128 price)']);
const currency = new Contract(token,['function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)'],provider);
const nft = new Contract(collection,['function ownerOf(uint256) view returns (address)'],provider);
const file = path.join(dir, 'mirage-6-' + market + '.json');
const journal = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : {};
const ensure = (test,message) => { if (!test) throw new Error(message); };
const api = async (route,body) => {
  const response = await fetch('http://127.0.0.1:3000/api/' + route,body && {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  if (!response.ok) throw new Error('Rust API rejected request: ' + (await response.text()).slice(0,160));
  return response.json();
};

async function snapshot() {
  const state = await api('market/' + market + '/state/' + from);
  ensure(getAddress(state.collection) === collection && getAddress(state.token) === token,'Wrong market pair');
  const item = state.planets[id-1];
  const owner = await nft.ownerOf(id);
  const paid = await currency.balanceOf(seller);
  const balance = await currency.balanceOf(from);
  const allowance = await currency.allowance(from,market);
  const gas = await provider.getBalance(from);
  console.log({buyer:from,gasETH:formatEther(gas),sellerMBYT:formatEther(paid),buyerMBYT:formatEther(balance),
    allowance:formatEther(allowance),owner,listing:item.seller,price:item.price});
  return {owner,item,paid,balance,allowance,gas};
}

function checkOrder({owner,item}) {
  ensure(owner === market && getAddress(item.owner) === market && item.seller &&
    getAddress(item.seller) === seller && item.price === price,'Mirage is no longer listed by this seller for 10 MBYT');
}

async function confirmed(hash) {
  const receipt = await provider.waitForTransaction(hash,1,90000);
  ensure(receipt && receipt.status === 1 && receipt.from === from,'Check buyer receipt ' + hash);
  return receipt;
}

async function submit(action,tx,to,args) {
  ensure(!journal[action], 'Already submitted ' + action + '. Check previous receipt.');
  const data = abi.encodeFunctionData(action,args);
  ensure(getAddress(tx.to) === to && getAddress(tx.from) === from && Number(tx.chainId) === chainId &&
    BigInt(tx.value) === 0n && tx.data.toLowerCase() === data.toLowerCase(),'Unexpected transaction');
  const request = {to,from,value:0n,data,chainId};
  const gasLimit = (await provider.estimateGas(request))*13n/10n;
  const fees = await provider.getFeeData();
  ensure(fees.maxFeePerGas && fees.maxPriorityFeePerGas !== null,'Missing network gas quote');
  const maxPriorityFeePerGas = fees.maxPriorityFeePerGas > 2000000n ? 2000000n : fees.maxPriorityFeePerGas;
  const maxFeePerGas = fees.maxFeePerGas - fees.maxPriorityFeePerGas + maxPriorityFeePerGas;
  ensure(gasLimit*maxFeePerGas <= parseEther('0.00001'),'Fee exceeds the test budget');
  const nonce = await provider.getTransactionCount(from,'pending');
  ensure(nonce === await provider.getTransactionCount(from,'latest'),'Wait for pending buyer transaction');
  const signed = await wallet.signTransaction({...request,gasLimit,maxFeePerGas,maxPriorityFeePerGas,nonce,type:2});
  const hash = await provider.send('eth_sendRawTransaction',[signed]);
  journal[action] = hash;
  fs.writeFileSync(file,JSON.stringify(journal,null,2));
  console.log(action,hash);
  return confirmed(hash);
}

async function main(){
  ensure(from === '0xa6312bd0Af6fA16E8c074332Fa972Dc0dBe4Bc47' && Number(await provider.send('eth_chainId',[])) === chainId,'Wrong account or chain');
  if (journal.buy) {
    await confirmed(journal.buy);
    console.log('Purchase already submitted',journal.buy);
    return snapshot();
  }
  let state = await snapshot();
  checkOrder(state);
  if (process.argv[2] !== '--buy') return;
  ensure(state.gas > 0n,'The buyer needs Base Sepolia gas.');
  if (state.balance < amount) {
    const tx = await api('moonbyte',{action:'mint',from,contract:token});
    await submit('mint',tx,token,[]);
    state = await snapshot();
    checkOrder(state);
  }
  ensure(state.balance >= amount,'Insufficient MBYT');
  if (state.allowance === 0n) {
    const approval = await api('market',order);
    ensure(approval.action === 'approve','Expected approval');
    await submit('approve',approval.tx,token,[market,amount]);
    state = await snapshot();
    checkOrder(state);
  }
  ensure(state.allowance === amount,'Unexpected approval');
  const plan = await api('market',order);
  ensure(plan.action === 'buy','Purchase not ready');
  const receipt = await submit('buy',plan.tx,market,[id,seller,amount]);
  const sale = receipt.logs.filter(l => l.address === market).map(l => abi.parseLog(l)).find(e => e?.name === 'Order');
  ensure(sale && sale.args.seller === seller && sale.args.buyer === from && sale.args.action === 2n &&
    sale.args.id === BigInt(id) && sale.args.price === amount,'Sale event mismatch');
  const result = await snapshot();
  ensure(result.owner === from && !result.item.seller && result.item.price === '0' && result.allowance === 0n &&
    result.paid === state.paid + amount && result.balance === state.balance - amount,'Settlement needs verification');
  console.log('Verified sale at block',receipt.blockNumber);
}

main().catch(error => {
  console.error(error.shortMessage || error.message.slice(0,180));
  process.exitCode = 1;
}).finally(() => provider.destroy());
