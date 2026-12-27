import { moonbyte } from './moonbyte.js';
import { studio } from './studio.js';
import { governance } from './dao.js';
import { marketplace } from './market.js';
import { moonpool } from './pool.js';
import { orbitals } from './orbitals.js';
const $ = selector => document.querySelector(selector);
const chainId = '0x14a34';
const explorer = 'https://sepolia.basescan.org';
const same = (a, b) => !!a && a.toLowerCase() === b?.toLowerCase();
const providers = new Map();
let provider;
const {privyApp,privyClient} = document.documentElement.dataset;
const loginKey = 'base-basics:privy:login';
const oauth = new URLSearchParams(location.search);
const resumePrivy = privyApp && oauth.has('privy_oauth_state') &&
  Date.now() - Number(sessionStorage.getItem(loginKey)) < 600000;
let embedded;
window.addEventListener('eip6963:announceProvider', ({ detail }) => {
  if (detail?.provider?.request && detail.info?.name) providers.set(detail.provider, detail.info.name);
});
// Ask extensions to announce themselves only after the user chooses Connect.

async function wallet(method, params) {
  try {
    return await provider.request(params ? { method, params } : { method });
  } catch (error) {
    if (Number(error.code) === 4100 || /not been authorized/i.test(error.message)) {
      // Retain public history while dropping signing access. Never retry a send.
      if (account) setAccount(null, account);
      if (method === 'eth_sendTransaction') {
        $('#renew-access').hidden = false;
        throw new Error('Wallet permission denied (eth_sendTransaction, 4100). Renew account access on Base Sepolia, then check Activity before retrying.');
      }
      throw new Error(`Wallet permission denied (${method}, 4100). Unlock your wallet and reconnect ${location.origin} with Base Sepolia selected.`);
    }
    throw error;
  }
}
const short = address => address.slice(0, 6) + '…' + address.slice(-4);
function notice(message, success = false) {
  $('#notice').classList.toggle('success', success);
  $('#notice').textContent = message;
}
let account, busy = false;
let watched, indexed = [], loading = false, historyError = '';
const viewed = () => account || watched;
const submitted = new Map();
const counterKey = 'base-basics:84532:counter';
let contract = localStorage.getItem(counterKey);
let pending = JSON.parse(localStorage.getItem(counterKey + ':pending') || 'null');
if (pending) submitted.set(pending.hash.toLowerCase(), pending);

async function api(path, body) {
  const response = await fetch('/api/' + path, {
    cache: 'no-store',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

function updateControls() {
  $('main').setAttribute('aria-busy', busy);
  $('#connect').disabled = busy;
  token.render(busy);
  nft.render(busy);
  pool.render(busy);
  market.render(busy);
  dao.render(busy);
  suite.render(busy);
  $('#renew-access').disabled = busy;
  updateCounter();
  $('#submit').disabled = busy || !account || !$('#recipient').value.trim() || !$('#value').value.trim();
}

async function run(action) {
  if (busy) return;
  busy = true;
  updateControls();
  notice('');
  try {
    await action();
  } catch (error) {
    notice(error.code === 4001 ? 'Request canceled in your wallet.' : error.message || 'Wallet request failed.');
  } finally {
    busy = false;
    updateControls();
  }
}

function dialog(title, details, label, action, copy = false) {
  $('#providers').hidden = true;
  $('#browser-login').hidden = true;
  $('#dialog-title').textContent = title;
  $('#details').textContent = details;
  $('#copy-address').hidden = !copy;
  $('#renew-account').hidden = !copy || !!embedded;
  $('#action').textContent = label;
  $('#action').onclick = () => {
    $('dialog').close();
    run(action);
  };
  $('dialog').showModal();
}
$('#dismiss').onclick = () => $('dialog').close();

async function refreshBalance() {
  const owner = viewed();
  if (!owner) return;
  try {
    const { eth } = await api('balance/' + owner);
    if (viewed() !== owner) return;
    // Round only for display. The wallet dialog retains the full decimal balance.
    const display = Number(eth).toLocaleString('en-US', { maximumFractionDigits: 6, maximumSignificantDigits: 7, roundingPriority: 'lessPrecision' });
    $('#amount').textContent = display === '0' && eth !== '0' ? '<0.000001' : display;
    $('#amount').classList.toggle('long', $('#amount').textContent.length >= 6);
    $('#amount').title = eth + ' ETH';
  } catch (error) {
    if (viewed() === owner) notice(error.message);
  }
}

function setAccount(next, watch) {
  $('dialog').close();
  if (account && next !== account) $('#transfer').reset();
  account = next;
  $('#renew-access').hidden = true;
  watched = next ? null : watch;
  token.changed();
  pool.changed();
  market.changed();
  dao.changed();
  suite.changed();
  indexed = [];
  historyError = '';
  loading = false;
  $('#balance-title').textContent = watched ? 'Read-only balance' : 'Wallet balance';
  $('#connect span').textContent = account ? short(account) : 'Connect wallet';
  $('#refresh-balance').hidden = !viewed();
  $('#self').hidden = !account;
  $('#amount').textContent = '—';
  $('#amount').classList.remove('long');
  $('#amount').title = '';
  notice('');
  updateControls();
  if (!$('#activity').hidden) openTab('activity');
  else showHistory();
  refreshBalance();
}

async function switchNetwork() {
  if (await wallet('eth_chainId') === chainId) return;
  try {
    await wallet('wallet_switchEthereumChain', [{ chainId }]);
  } catch (error) {
    if (error.code !== 4902) throw error;
    await wallet('wallet_addEthereumChain', [{
      chainId, chainName: 'Base Sepolia', rpcUrls: ['https://sepolia.base.org'],
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      blockExplorerUrls: [explorer]
    }]);
  }
  if (await wallet('eth_chainId') !== chainId) throw new Error('Switch your wallet to Base Sepolia and try again.');
}

function accountsChanged([owner]) {
  if (account && !same(account, owner)) setAccount(owner);
}
function disconnected() {
  if (account) setAccount(null, account);
}

async function authorize(selected) {
  $('#renew-access').hidden = true;
  if (provider !== selected) {
    provider?.removeListener?.('accountsChanged', accountsChanged);
    provider?.removeListener?.('disconnect', disconnected);
    provider = selected;
    provider.on?.('accountsChanged', accountsChanged);
    provider.on?.('disconnect', disconnected);
  }
  notice('Approve the connection in your wallet.');
  const [owner] = await wallet('eth_requestAccounts');
  if (!owner) throw new Error('Select a wallet account and try again.');
  // Reading the testnet does not need permission to switch networks.
  setAccount(owner);
}

// A wallet can expose an account via eth_accounts but have no grant for
// that account on a newly added network. Renew only on an explicit click.
async function renewAccess() {
  await switchNetwork();
  notice('Choose the account to authorize on Base Sepolia in your wallet.');
  try {
    await wallet('wallet_requestPermissions', [{ eth_accounts: {} }]);
  } catch (error) {
    if ([-32601, 4200].includes(Number(error.code))) {
      throw new Error(`Select Base Sepolia in your wallet, disconnect ${location.origin} in its site settings, then reconnect here.`);
    }
    throw error;
  }
  const [owner] = await wallet('eth_accounts');
  if (!owner || await wallet('eth_chainId') !== chainId) {
    throw new Error('Select an account on Base Sepolia and renew wallet access again.');
  }
  setAccount(owner);
  notice(`Connected ${short(owner)} on Base Sepolia. Review your transaction again when ready.`, true);
}

$('#renew-access').onclick = () => run(renewAccess);
$('#renew-account').onclick = () => {
  $('dialog').close();
  run(renewAccess);
};

function connectBrowser() {
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const wallets = [...providers.keys()];
  if (!wallets.length && window.ethereum?.request) wallets.push(window.ethereum);
  if (!wallets.length) {
    dialog('Browser wallet needed', 'Open this page in a browser with an Ethereum wallet such as MetaMask or Rabby. Enable the extension, then try again.', 'Try again', connectBrowser);
    return;
  }
  if (wallets.length === 1) return authorize(wallets[0]);
  const choices = $('#providers');
  choices.replaceChildren(...wallets.map(p => new Option(providers.get(p))));
  dialog('Choose wallet', 'Select the extension that holds your account.', 'Connect', () => authorize(wallets[choices.selectedIndex]));
  choices.hidden = false;
  choices.focus();
}

async function connectPrivy(resume=false) {
  notice('Opening Privy…');
  if (!resume) sessionStorage.setItem(loginKey,String(Date.now()));
  let session;
  try {
    const [{openPrivy},{embeddedProvider}]=await Promise.all([import('/privy.js'), import('/embedded.js')]);
    session=await openPrivy({
      appId:privyApp, clientId:privyClient, resume,
      onDisconnect(){
        if (!session || embedded!==session) return;
        embedded=null;
        disconnected();
        notice('Your Privy session ended. Connect again to continue.');
      }
    });
    const selected=await embeddedProvider(session);
    embedded=session;
    await authorize(selected);
  } catch(error) {
    if (session) {
      embedded=null;
      await session.logout().catch(()=>{});
    }
    if (error instanceof TypeError) throw Error('Could not load Privy. Try again or choose a browser wallet.');
    throw error;
  } finally {
    sessionStorage.removeItem(loginKey);
  }
}

function connect() {
  if (!privyApp) return connectBrowser();
  dialog('Connect wallet',
    'Choose your browser wallet for existing MBYT and NFTs. Email or Google opens a separate test wallet with Privy.',
    'Continue with email or Google',()=>connectPrivy());
  $('#browser-login').hidden=false;
  $('#browser-login').focus();
}

$('#browser-login').onclick = () => {
  $('dialog').close();
  run(connectBrowser);
};
async function disconnectWallet(){
  const session=embedded;
  embedded=null;
  provider?.removeListener?.('accountsChanged',accountsChanged);
  provider?.removeListener?.('disconnect',disconnected);
  provider=undefined;
  setAccount();
  await Promise.all([api('session',{action:'logout'}),session?.logout()]);
}

$('#connect').onclick = () => {
  if (!account) return run(connect);
  dialog(embedded?'Privy wallet':'Connected wallet', account + '\n\nBalance on Base Sepolia: ' + ($('#amount').title || 'Unavailable'), embedded?'Sign out of Privy':'Disconnect from app', disconnectWallet, true);
};
$('#refresh-balance').onclick = () => run(refreshBalance);
$('#copy-address').onclick = async () => {
  try {
    await navigator.clipboard.writeText(account);
    $('dialog').close();
  } catch {
    $('#details').textContent = 'Select the address to copy it manually:\n' + account;
  }
};
$('#self').onclick = () => {
  $('#recipient').value = account;
  $('#value').focus();
  updateControls();
};
$('#clipboard').onclick = async () => {
  $('#recipient').focus();
  try {
    $('#recipient').value = (await navigator.clipboard.readText()).trim();
    notice('');
    updateControls();
  } catch {
    notice('Clipboard access unavailable. Paste the address into the field directly.');
  }
};

async function submitTransaction(tx, details) {
  await switchNetwork();
  const [owner] = await wallet('eth_accounts');
  const currentChain = await wallet('eth_chainId');
  if (!same(tx.from, account) || !same(owner, account) || tx.chainId !== chainId || currentChain !== chainId) {
    throw new Error('Wallet changed. Check your account and network, then try again.');
  }
  notice('Review and approve the transaction in your wallet.');
  const hash = await wallet('eth_sendTransaction', [tx]);
  notice('');
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error('Check your wallet for the transaction status.');
  const entry = { from: tx.from, to: tx.to, hash, status: 'Pending', time: new Date().toISOString(), ...details };
  submitted.set(hash.toLowerCase(), entry);
  return entry;
}

$('#transfer').oninput = updateControls;
$('#transfer').onsubmit = event => {
  event.preventDefault();
  if ($('#submit').disabled) return;
  run(async () => {
    const amount = $('#value').value.trim();
    const tx = await api('prepare', { from: account, to: $('#recipient').value.trim(), amount });
    if (!same(tx.from, account)) return;
    dialog('Review transfer', amount + ' test ETH on Base Sepolia\n\nTo ' + tx.to + '\n\nYour wallet will show the network fee before you approve.', 'Continue to wallet', async () => {
      await submitTransaction(tx, { amount });
      $('#transfer').reset();
      $('#history').click();
      checkReceipts();
    });
  });
};

const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function transactionRow(tx, owner) {
  const row = document.createElement('div');
  row.className = 'row';
  const incoming = same(owner, tx.to);
  const self = incoming && same(owner, tx.from);
  const summary = document.createElement('span');
  const direction = tx.status === 'Confirmed' ? (incoming ? 'Received' : 'Sent') : (incoming ? 'Incoming' : 'Outgoing');
  const daoAction = {
    daoDeploy:'MoonDAO deployment', daoPropose:tx.id ? 'Proposal #' + tx.id : 'Publish proposal',
    daoFor:'Vote for #' + tx.id, daoAgainst:'Vote against #' + tx.id, daoReclaim:'Reclaim from #' + tx.id,
    daoApprove:'Approve MoonDAO', daoRevoke:'Revoke MoonDAO approval'
  }[tx.kind];
  const marketAction = {
    marketDeploy:'Orbital Market deployment', marketList:'List Orbitals #' + tx.id,
    marketCancel:'Cancel listing #' + tx.id, marketBuy:(incoming ? 'Sell' : 'Buy') + ' Orbitals #' + tx.id,
    marketApprove:'Approve market spending', marketRevoke:'Revoke market approval'
  }[tx.kind];
  const poolAction = {
    poolDeploy:'Moonpool deployment', approve:'Approve MBYT', revoke:'Revoke MBYT',
    fund:'Fund Moonpool', buy:'ETH → MBYT', sell:'MBYT → ETH', withdraw:'Withdraw liquidity'
  }[tx.kind];
  const flow = tx.eth && tx.tokens ? tx.eth + ' ETH · ' + tx.tokens + ' MBYT' :
    tx.input ? tx.input + (tx.kind === 'buy' ? ' ETH' : ' MBYT') :
    tx.tokens ? tx.tokens + ' MBYT' : '';
  const action = tx.kind === 'suite' ? tx.title : daoAction || marketAction || poolAction || (tx.count ? 'Count increased to ' + tx.count :
    tx.kind === 'nftDeploy' ? 'Orbitals deployment' :
    tx.kind === 'tokenDeploy' ? 'Moonbyte deployment' :
    tx.kind === 'deploy' ? 'Counter deployment' : tx.kind === 'increment' ? 'increment()' : '');
  const label = tx.kind === 'mint' ? (tx.status === 'Confirmed' ? 'Minted' : 'Mint') :
    self ? 'Self transfer' : direction;
  const value = tx.nft ? 'Orbitals #' + tx.amount : tx.amount + (tx.token ? ' MBYT' : ' ETH');
  summary.textContent = action || label + ' · ' + value;
  const detail = document.createElement('small');
  const target = tx.kind === 'suite' && tx.amount && tx.amount !== '0' ? tx.amount + ' MBYT' :
    daoAction && tx.weight && tx.weight !== '0' ? tx.weight + ' MBYT' :
    marketAction && tx.price ? tx.price + ' MBYT' : poolAction && flow ? flow : tx.kind === 'mint' ? (tx.nft ? 'Collection ' : 'Moonbyte ') + short(tx.token) :
    tx.count ? (owner ? 'Contract ' + short(tx.to) : 'By ' + short(tx.from)) :
    action ? (tx.to ? 'Contract ' + short(tx.to) : 'Base Sepolia') :
    self ? 'Your account' : incoming ? 'From ' + short(tx.from) : 'To ' + short(tx.to);
  if (tx.count) detail.title = 'Caller ' + tx.from + ' · Block ' + tx.block;
  detail.textContent = target + (tx.time ? ' · ' + date.format(new Date(tx.time)) : '');
  summary.append(detail);
  const link = document.createElement('a');
  link.href = explorer + '/tx/' + tx.hash;
  link.target = '_blank';
  link.rel = 'noopener';
  link.title = 'View transaction on BaseScan';
  link.textContent = tx.status;
  link.append($('footer svg').cloneNode(true));
  row.append(summary, link);
  return row;
}

function showHistory() {
  const owner = viewed();
  $('#lookup').hidden = !!owner;
  $('#history-head').hidden = !owner;
  $('#rows').replaceChildren();
  $('#history-status').textContent = '';
  if (!owner) return;
  $('#address-link').textContent = short(owner);
  $('#address-link').href = explorer + '/address/' + owner;
  $('#address-link').title = owner;
  $('#change').hidden = !!account;
  $('#reload').disabled = loading;

  // Show a submission immediately, even while the explorer is still indexing it.
  const recent = [...submitted.values()].filter(tx => same(owner, tx.from) || same(owner, tx.to)).reverse();
  const transactions = [...recent, ...indexed];
  $('#rows').replaceChildren(...transactions.map(tx => transactionRow(tx, owner)));
  $('#history-status').textContent = historyError || (transactions.length ? '' :
    loading ? 'Loading activity…' : 'No recent activity found on Base Sepolia.');
}

async function withEvents(direct, owner) {
  // Look up the open counter and recent deployments even after a fresh load.
  const sources = [['counter',contract,'deploy'], ['moonbyte',token.address,'tokenDeploy'], ['orbitals',nft.address,'nftDeploy'], ['pool',pool.address,'poolDeploy'], ['market',market.address,'marketDeploy'], ['dao',dao.address,'daoDeploy']];
  const pages = await Promise.allSettled([api('suite/events'), ...sources.flatMap(([route,current,kind]) => {
    const deployed = direct.filter(tx => tx.kind === kind).map(tx => tx.to);
    const addresses = [current, ...deployed].filter(Boolean).map(address => address.toLowerCase());
    return [...new Set(addresses)].slice(0,3).map(address => api(route + '/' + address + '/events'));
  })]);
  const logs = pages.flatMap(page => page.status === 'fulfilled' ? page.value : [])
    .filter(event => same(owner, event.from) || same(owner, event.to));
  const hashes = new Set(logs.map(event => event.hash.toLowerCase()));
  const trades = new Set(logs.filter(tx => tx.kind === 'suite' || (tx.eth && tx.tokens) || tx.price || tx.weight).map(tx => tx.hash.toLowerCase()));
  const distinct = logs.filter(tx => !tx.token || !trades.has(tx.hash.toLowerCase()));
  const other = direct.filter(tx => !trades.has(tx.hash.toLowerCase()) &&
    (tx.kind !== 'increment' || !hashes.has(tx.hash.toLowerCase())));
  return [...distinct, ...other].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

async function loadHistory() {
  const owner = viewed();
  if (!owner || loading) return;
  loading = true;
  historyError = '';
  showHistory();
  try {
    const direct = await api('history/' + owner);
    if (owner !== viewed()) return;
    const result = await withEvents(direct, owner);
    if (owner !== viewed()) return;
    for (const tx of result) {
      if (tx.status !== 'Pending' && ![pending,token.pending,nft.pending,pool.pending,market.pending,dao.pending,suite.pending].some(item => same(tx.hash,item?.hash))) {
        submitted.delete(tx.hash.toLowerCase());
      }
    }
    indexed = result.filter(tx => !submitted.has(tx.hash.toLowerCase()));
  } catch (error) {
    if (owner === viewed()) historyError = error.message;
  } finally {
    if (owner === viewed()) {
      loading = false;
      showHistory();
    }
  }
}

function updateCounter() {
  $('#counter-state').hidden = !contract;
  $('#events').hidden = !contract;
  $('#load-contract').hidden = !!contract || !!pending;
  $('#counter-action').disabled = busy || !!pending;
  $('#new-counter').disabled = busy || !!pending;
  $('#read-count').disabled = busy;
  $('#load-contract button').disabled = busy;
  $('#counter-action').textContent = pending ? 'Waiting for confirmation…' :
    !account ? 'Connect wallet' : contract ? 'Increment by 1' : 'Deploy counter';
  if (contract) {
    $('#contract-link').href = explorer + '/address/' + contract;
    $('#contract-link').textContent = short(contract);
    $('#contract-link').title = contract;
  }
}

function counterResult(message, hash) {
  $('#counter-message').textContent = message;
  $('#counter-tx').hidden = !hash;
  if (hash) $('#counter-tx').href = explorer + '/tx/' + hash;
}

async function showEvents(address, count) {
  const list = $('#event-list');
  list.replaceChildren();
  const status = document.createElement('p');
  status.textContent = 'Loading increments…';
  list.append(status);
  try {
    const events = await api('counter/' + address + '/events');
    if (contract !== address || !status.isConnected) return;
    if (!events.length) {
      status.textContent = count === '0' ? 'No increments yet.' : 'Waiting for the explorer to index the events.';
      return;
    }
    list.replaceChildren(...events.slice(0, 5).map(event => transactionRow(event)));
  } catch {
    status.textContent = 'Event history is unavailable. Refresh the count to retry.';
  }
}

function counterPath(address) {
  return location.pathname + '#counter' + (address ? '/' + address : '');
}

$('#share').onclick = async () => {
  const url = location.origin + counterPath(contract);
  try {
    await navigator.clipboard.writeText(url);
    notice('Counter link copied.', true);
  } catch {
    dialog('Copy counter link', url, 'Done', () => {});
  }
};

async function readCounter(address) {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('Enter a valid contract address.');
  const { count } = await api('counter/' + address);
  contract = address;
  localStorage.setItem(counterKey, address);
  $('#count').textContent = count;
  updateCounter();
  if (!$('#counter').hidden) window.history.replaceState(null, '', counterPath(address));
  showEvents(address, count);
}

$('#load-contract').onsubmit = event => {
  event.preventDefault();
  if (pending) return;
  run(async () => {
    await readCounter($('#contract-address').value.trim());
    counterResult('');
  });
};
$('#new-counter').onclick = () => {
  $('#contract-address').value = contract;
  contract = null;
  localStorage.removeItem(counterKey);
  window.history.replaceState(null, '', counterPath(null));
  $('#count').textContent = '—';
  counterResult('');
  updateCounter();
  notice('');
};
$('#read-count').onclick = () => run(() => readCounter(contract));
$('#counter-action').onclick = () => run(async () => {
  if (pending) return;
  if (!account) return connect();
  const tx = await api('counter', { from: account, contract });
  if (!same(account, tx.from)) return;
  const kind = tx.to ? 'increment' : 'deploy';
  const description = tx.to ? 'Add one to the counter at ' + tx.to : 'Create a new public counter starting at zero.';
  dialog(tx.to ? 'Increment counter' : 'Deploy counter',
    description + '\n\nBase Sepolia · 0 ETH sent. Review the gas fee in your wallet.',
    'Continue to wallet', async () => {
      pending = await submitTransaction(tx, { kind });
      localStorage.setItem(counterKey + ':pending', JSON.stringify(pending));
      counterResult('Submitted', pending.hash);
      updateCounter();
      showHistory();
      checkReceipts();
    });
});

async function finishCounter(tx, receipt) {
  pending = null;
  localStorage.removeItem(counterKey + ':pending');
  if (receipt.status === 'Failed') {
    counterResult('Transaction failed', tx.hash);
    updateCounter();
    return;
  }
  const address = tx.to || receipt.contract;
  if (!/^0x[0-9a-f]{40}$/i.test(address)) {
    counterResult('Check the contract address on BaseScan.', tx.hash);
    updateCounter();
    return;
  }
  tx.to = address;
  contract = address;
  localStorage.setItem(counterKey, address);
  counterResult(tx.kind === 'deploy' ? 'Counter deployed' : 'Increment confirmed', tx.hash);
  updateCounter();
  try { await readCounter(address); } catch (error) { notice(error.message); }
}

const walletUI = {
  api, explorer, account: () => account, viewed, run, connect, dialog, notice,
  submitTransaction, submitted, checkReceipts, showHistory
};
const token = moonbyte(walletUI);
const nft = orbitals(walletUI);
const pool = moonpool({...walletUI, token});
const dao = governance({...walletUI,token});
const market = marketplace({...walletUI, token, nft});
const suite = studio({...walletUI, wallet, switchNetwork, same});
let checking = false;
async function checkReceipts() {
  if (checking) return;
  checking = true;
  try {
    for (const tx of submitted.values()) {
      if (tx.status !== 'Pending') continue;
      try {
        const receipt = await api('receipt/' + tx.hash);
        if (receipt.status === 'Pending') continue;
        tx.status = receipt.status;
        if (tx === pending) await finishCounter(tx, receipt);
        if (tx === token.pending) await token.finish(tx, receipt);
        if (tx === nft.pending) await nft.finish(tx, receipt);
        if (tx === dao.pending) await dao.finish(tx, receipt);
        if (tx === market.pending) await market.finish(tx, receipt);
        if (tx === pool.pending) await pool.finish(tx, receipt);
        if (tx === suite.pending) suite.finish(tx);
        showHistory();
        refreshBalance();
      } catch (error) {
        if (tx === pending) counterResult('Checking receipt again shortly…', tx.hash);
      }
    }
  } finally {
    checking = false;
  }
}
setInterval(checkReceipts, 4000);
if (pending || token.pending || nft.pending || pool.pending || market.pending || dao.pending) {
  if (pending) counterResult('Submitted', pending.hash);
  checkReceipts();
}

function openTab(tab, sharedAddress, asset) {
  const dashboard = tab === 'studio';
  $('.workspace').classList.toggle('overview', dashboard && !sharedAddress);
  $('#dashboard').setAttribute('aria-current', dashboard ? 'page' : 'false');
  for (const link of document.querySelectorAll('.shortcuts > a')) {
    if (dashboard && link.hash === '#studio/' + sharedAddress) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  $('#studio').hidden = tab !== 'studio';
  $('#dao').hidden = tab !== 'dao';
  $('#market').hidden = tab !== 'market';
  for (const button of document.querySelectorAll('.tools button')) {
    const id = button.getAttribute('aria-controls');
    $('#' + id).hidden = id !== tab;
    button.setAttribute('aria-pressed', id === tab || (tab === 'dao' && id === 'moonbyte') || (tab === 'market' && id === 'orbitals'));
  }
  const fragment = tab === 'activity' ? '#activity' + (viewed() ? '/' + viewed() : '') :
    tab === 'transfer' ? '' : tab === 'studio' && sharedAddress ? '#studio/' + sharedAddress : '#' + tab;
  window.history.replaceState(null, '', location.pathname + fragment);
  if (tab === 'dao') dao.open(sharedAddress,asset?.id,asset?.token);
  if (tab === 'studio') suite.open(sharedAddress);
  if (tab === 'market') market.open(sharedAddress,asset);
  if (tab === 'swap') pool.open(sharedAddress, asset);
  if (tab === 'moonbyte') token.open(sharedAddress);
  if (tab === 'orbitals') nft.open(sharedAddress);
  if (tab === 'activity') {
    showHistory();
    loadHistory();
  }
  if (tab === 'counter') {
    updateCounter();
    const selected = sharedAddress || contract;
    if (selected && !pending) run(async () => {
      await readCounter(selected);
      if (sharedAddress) counterResult('');
    });
  }
}
for (const button of document.querySelectorAll('.tools button')) {
  button.onclick = () => openTab(button.getAttribute('aria-controls'));
}
$('#reload').onclick = () => { loadHistory(); refreshBalance(); };
$('#change').onclick = () => { setAccount(); $('#watch').focus(); };
$('#lookup').onsubmit = event => {
  event.preventDefault();
  const address = $('#watch').value.trim();
  if (!/^0x[0-9a-f]{40}$/i.test(address)) return notice('Enter a 42-character wallet address starting with 0x.');
  setAccount(null, address);
};
function followLink() {
  const dashboard = /^#studio(?:\/([a-z]+))?$/.exec(location.hash);
  if (dashboard) return openTab('studio',dashboard[1]);
  const newDao = /^#dao\/new\/(0x[0-9a-f]{40})$/i.exec(location.hash);
  if (newDao) return openTab('dao', null, {token:newDao[1]});
  const daoLink = /^#dao(?:\/(0x[0-9a-f]{40})(?:\/(\d{1,12}))?)?$/i.exec(location.hash);
  if (daoLink) return openTab('dao',daoLink[1],{id:Number(daoLink[2] || 0)});
  const pair = /^#market\/new\/(0x[0-9a-f]{40})\/(0x[0-9a-f]{40})$/i.exec(location.hash);
  if (pair) return openTab('market', null, {collection:pair[1],token:pair[2]});
  const marketLink = /^#market(?:\/(0x[0-9a-f]{40}))?$/i.exec(location.hash);
  if (marketLink) return openTab('market',marketLink[1]);
  if (location.hash === '#swap') return openTab('swap');
  const poolLink = /^#swap\/(new\/)?(0x[0-9a-f]{40})$/i.exec(location.hash);
  if (poolLink) return poolLink[1] ? openTab('swap', null, poolLink[2]) : openTab('swap', poolLink[2]);
  const nftLink = /^#orbitals(?:\/(0x[0-9a-f]{40}))?$/i.exec(location.hash);
  if (nftLink) return openTab('orbitals', nftLink[1]);
  const tokenLink = /^#moonbyte(?:\/(0x[0-9a-f]{40}))?$/i.exec(location.hash);
  if (tokenLink) return openTab('moonbyte', tokenLink[1]);
  const counterLink = /^#counter(?:\/(0x[0-9a-f]{40}))?$/i.exec(location.hash);
  if (counterLink) return openTab('counter', counterLink[1]);
  const match = /^#activity(?:\/(0x[0-9a-f]{40}))?$/i.exec(location.hash);
  if (!match) return;
  if (!account && match[1]) setAccount(null, match[1]);
  openTab('activity');
}
window.addEventListener('hashchange', followLink);
// Keep the selected tool in view when the shortcut list moves below the form.
document.querySelector('.shortcuts').addEventListener('click', event => {
  if (!event.target.closest('a') || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const panel = $('.panel');
  panel.focus({preventScroll:true});
  if (panel.getBoundingClientRect().top < 0 || matchMedia('(max-width: 960px)').matches) {
    panel.scrollIntoView({block:'start'});
  }
});
if (resumePrivy) {
  run(()=>connectPrivy(true)).finally(()=>{
    window.history.replaceState(null,'',location.pathname+location.hash);
    followLink();
  });
} else followLink();
setInterval(() => {
  if (!document.hidden && !$('#activity').hidden && viewed()) {
    loadHistory();
    refreshBalance();
  }
}, 30000);

async function refreshBlock() {
  try {
    const block = await api('block');
    $('#block span').textContent = 'Block #' + block.number.toLocaleString('en-US');
    $('#block').classList.add('live');
  } catch {
    $('#block span').textContent = 'Network unavailable';
    $('#block').classList.remove('live');
  }
}
refreshBlock();
setInterval(refreshBlock, 12000);

function theme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  $('#theme').setAttribute('aria-pressed', dark);
  $('#theme use').setAttribute('href', dark ? '#sun' : '#moon');
}
theme(localStorage.theme === 'dark');
$('#theme').onclick = () => {
  const dark = !document.documentElement.classList.contains('dark');
  theme(dark);
  localStorage.theme = dark ? 'dark' : 'light';
};
