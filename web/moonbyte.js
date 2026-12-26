// The shared wallet layer owns account selection, chain checks and signatures.
export function moonbyte({ api, explorer, account, viewed, run, connect, dialog, notice,
                           submitTransaction, submitted, checkReceipts, showHistory }) {
  const $ = id => document.querySelector('#' + id);
  const key = 'base-basics:84532:moonbyte';
  const zero = '0x' + '0'.repeat(40);
  const valid = address => /^0x[0-9a-f]{40}$/i.test(address);
  let address = localStorage.getItem(key);
  let pending = JSON.parse(localStorage.getItem(key + ':pending') || 'null');
  if (pending) submitted.set(pending.hash.toLowerCase(), pending);
  let state, busy = false, reading = false, revision = 0;

  function render(locked = busy) {
    busy = locked;
    const disabled = busy || !!pending || reading;
    $('token-intro').hidden = !!address;
    $('token-state').hidden = !address;
    $('token-open').hidden = !!address || !!pending;
    $('token-action').hidden = !!account() && !!state?.claimed && !pending;
    $('token-action').textContent = pending ? 'Waiting for confirmation…' :
      !account() ? 'Connect wallet' : !address ? 'Deploy Moonbyte' :
      !state ? 'Refresh token' : 'Mint 100 MBYT';
    $('token-send').hidden = !account() || !state || (!state.claimed && state.balance === '0');
    for (const el of $('moonbyte').querySelectorAll('button, input')) el.disabled = disabled;
    if (!address) return;
    $('token-address').href = explorer + '/address/' + address;
    $('token-address').title = address;
    $('token-address').textContent = address.slice(0, 6) + '…' + address.slice(-4);
    $('holder-label').textContent = account() ? 'Your balance' : 'Read-only balance';
    $('token-balance').textContent = viewed() && state ? state.balance : '—';
    $('token-supply').textContent = state?.supply ?? '—';
    document.querySelector('.token-stats').classList.toggle('wide',
      state?.balance.length > 8 || state?.supply.length > 8);
  }

  function result(text, hash) {
    $('token-result span').textContent = text;
    $('token-result a').hidden = !hash;
    if (hash) $('token-result a').href = explorer + '/tx/' + hash;
  }

  async function refresh(target = address) {
    if (!target) return render();
    if (!valid(target)) throw new Error('Enter a valid Moonbyte contract address.');
    const request = ++revision;
    reading = true;
    render();
    try {
      const data = await api('moonbyte/' + target + '/balance/' + (viewed() || zero));
      if (request !== revision) return;
      if (address !== target) {
        $('token-send').reset();
        result('');
      }
      address = target;
      state = data;
      localStorage.setItem(key, address);
      if (!$('moonbyte').hidden) history.replaceState(null, '', '#moonbyte/' + address);
    } finally {
      if (request === revision) {
        reading = false;
        render();
      }
    }
  }

  function changed() {
    ++revision;
    reading = false;
    state = null;
    $('token-send').reset();
    render();
    if (!$('moonbyte').hidden) refresh().catch(error => notice(error.message));
  }

  function prepare(action) {
    if (pending) return;
    if (!account()) return connect();
    if (address && !state) return refresh();
    return review(action);
  }

  async function review(action) {
    const from = account();
    const body = { action, from };
    const details = { kind: 'tokenDeploy' };
    let title = 'Deploy Moonbyte';
    let description = 'Create an ERC-20 token with zero initial supply. Each wallet can mint 100 MBYT once.';
    if (action !== 'deploy') {
      body.contract = address;
      details.token = address;
      description = 'Token contract: ' + address;
    }
    if (action === 'mint') {
      title = 'Mint 100 MBYT';
      description += '\n\nMint to ' + from;
      Object.assign(details, { kind: 'mint', amount: '100', to: from });
    } else if (action === 'transfer') {
      body.to = $('token-recipient').value.trim();
      body.amount = $('token-amount').value.trim();
      title = 'Send ' + body.amount + ' MBYT';
      description += '\n\nTo ' + body.to;
      Object.assign(details, { kind: 'tokenTransfer', amount: body.amount, to: body.to });
    }
    const tx = await api('moonbyte', body);
    if (account() !== from || (body.contract && address !== body.contract)) return;
    dialog(title, description + '\n\nBase Sepolia · Only gas costs test ETH.', 'Continue to wallet', async () => {
      pending = await submitTransaction(tx, details);
      localStorage.setItem(key + ':pending', JSON.stringify(pending));
      result('Submitted', pending.hash);
      render();
      showHistory();
      checkReceipts();
    });
  }

  async function finish(tx, receipt) {
    pending = null;
    localStorage.removeItem(key + ':pending');
    if (receipt.status === 'Failed') {
      result('Transaction failed', tx.hash);
      return render();
    }
    if (tx.kind === 'tokenDeploy') {
      if (!valid(receipt.contract)) {
        result('Check the contract address on BaseScan.', tx.hash);
        return render();
      }
      address = tx.to = receipt.contract;
      localStorage.setItem(key, address);
    }
    if (tx.kind === 'tokenTransfer') $('token-send').reset();
    const messages = {tokenDeploy:'Moonbyte deployed', mint:'Minted 100 MBYT', tokenTransfer:'Transfer confirmed'};
    result(messages[tx.kind], tx.hash);
    state = null;
    try { await refresh(); } catch (error) { notice(error.message); }
  }

  $('token-action').onclick = () => run(() => prepare(address ? 'mint' : 'deploy'));
  $('token-refresh').onclick = () => run(() => refresh());
  $('token-open').onsubmit = event => {
    event.preventDefault();
    run(() => refresh($('token-input').value.trim()));
  };
  $('token-change').onclick = () => {
    $('token-input').value = address;
    localStorage.removeItem(key);
    address = null;
    history.replaceState(null, '', '#moonbyte');
    result('');
    changed();
  };
  $('token-send').onsubmit = event => {
    event.preventDefault();
    run(() => prepare('transfer'));
  };
  if (pending) result('Submitted', pending.hash);
  return {
    get address() { return address; },
    get pending() { return pending; },
    render, changed, finish,
    open(target) {
      render();
      if (!pending) run(() => refresh(target || address));
    }
  };
}
