// These integer estimates only drive the live preview. The Rust server reads
// a fresh contract quote and encodes the minimum output shown at review.
function units(text) {
  if (!/^\d{0,21}(?:\.\d{0,18})?$/.test(text)) return 0n;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole + fraction.padEnd(18, '0'));
}

function decimal(value) {
  const raw = value.toString().padStart(19, '0');
  return (raw.slice(0,-18) + '.' + raw.slice(-18)).replace(/0+$/, '').replace(/\.$/, '');
}

const titles = {
  deploy:'Deploy Moonpool', approve:'Approve MBYT', revoke:'Revoke MBYT approval',
  fund:'Fund pool', buy:'Swap ETH for MBYT', sell:'Swap MBYT for ETH', withdraw:'Withdraw all'
};

export function moonpool({api, explorer, account, run, connect, dialog, notice, token,
                           submitTransaction, submitted, checkReceipts, showHistory}) {
  const $ = id => document.getElementById(id);
  const key = 'base-basics:84532:pool';
  const valid = value => /^0x[0-9a-f]{40}$/i.test(value);
  const zero = '0x' + '0'.repeat(40);
  let address = localStorage.getItem(key);
  let pending = JSON.parse(localStorage.getItem(key + ':pending') || 'null');
  if (pending) submitted.set(pending.hash.toLowerCase(),pending);
  let state, busy = false, reading = false, revision = 0, buy = true;

  function status(text, hash) {
    $('pool-result').querySelector('span').textContent = text;
    const link = $('pool-result').querySelector('a');
    link.hidden = !hash;
    if (hash) link.href = explorer + '/tx/' + hash;
  }

  function preview() {
    $('swap-in').textContent = buy ? 'ETH' : 'MBYT';
    $('swap-out').textContent = buy ? 'MBYT' : 'ETH';
    const input = units($('swap-input').value.trim());
    let out = 0n;
    if (state && input) {
      const x = units(buy ? state.eth : state.tokens);
      const y = units(buy ? state.tokens : state.eth);
      out = input * 997n * y / (x * 1000n + input * 997n);
    }
    $('swap-output').textContent = out ? decimal(out) : '—';
  }

  function render(locked = busy) {
    busy = locked;
    const disabled = busy || reading || !!pending;
    for (const el of $('swap').querySelectorAll('button,input')) el.disabled = disabled;
    $('pool-start').hidden = !!state;
    $('pool-live').hidden = !state;
    $('pool-deploy').textContent = account() ? 'Deploy Moonpool' : 'Connect wallet';
    $('pool-token').required = !!account();
    if (!state) return;

    const provider = account()?.toLowerCase() === state.provider;
    const empty = state.eth === '0';
    $('pool-link').href = explorer + '/address/' + address;
    $('pool-link').title = address;
    $('pool-link').textContent = address.slice(0,6) + '…' + address.slice(-4);
    $('pool-asset').href = explorer + '/address/' + state.token;
    $('pool-asset').title = state.token;
    $('reserve-eth').textContent = state.eth;
    $('reserve-tokens').textContent = state.tokens;
    $('pool-holder').textContent = (account() ? 'Your balance: ' + state.balance + ' MBYT. ' : '') +
      (empty ? (provider ? 'Fund both sides to enable swaps.' : 'Waiting for the provider to fund this pool.') :
        'Only the provider can withdraw liquidity.');
    $('pool-connect').hidden = !!account();
    $('pool-fund').hidden = !provider || !empty;
    $('pool-trade').hidden = empty;
    $('review-swap').hidden = !account();
    $('pool-revoke').hidden = !account() || !state.approved;
    $('pool-withdraw').hidden = !provider || empty;
    preview();
  }

  async function refresh(target = address) {
    if (!target) return render();
    if (!valid(target)) throw new Error('Enter a valid pool address.');
    const request = ++revision;
    reading = true;
    render();
    try {
      const next = await api('pool/' + target + '/state/' + (account() || zero));
      if (request !== revision) return;
      state = next;
      address = target;
      localStorage.setItem(key,address);
      if (!$('swap').hidden) history.replaceState(null,'','#swap/' + address);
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
    $('swap-input').value = '';
    render();
    if (!$('swap').hidden) refresh().catch(error => notice(error.message));
  }

  function description(plan) {
    switch (plan.action) {
      case 'deploy': return 'Create a test pool. You will be its only liquidity provider.';
      case 'approve': return 'Allow this pool to spend exactly ' + plan.tokens + ' MBYT. Review the deposit or swap separately after confirmation.';
      case 'revoke': return 'Set this pool’s MBYT allowance to zero. A different amount needs a fresh approval.';
      case 'fund': return 'Deposit ' + plan.eth + ' test ETH and ' + plan.tokens + ' MBYT. This opens trading to everyone. Your reserve balances can change.';
      case 'withdraw': return 'Return ' + plan.eth + ' test ETH and ' + plan.tokens + ' MBYT to your wallet and stop trading. A change in reserves will cancel this withdrawal.';
      default: {
        const [input,output] = plan.action === 'buy' ? ['ETH','MBYT'] : ['MBYT','ETH'];
        return 'Pay ' + plan.input + ' ' + input + '\nQuote: ' + plan.output + ' ' + output +
          '\nMinimum: ' + plan.minimum + ' ' + output + '\nExpires ' + new Date(plan.deadline*1000).toLocaleTimeString() + ' · Fee 0.30%';
      }
    }
  }

  async function review(action) {
    if (pending) return;
    if (!account()) return connect();
    const from = account();
    const body = action === 'deploy' ? {action,from,token:$('pool-token').value.trim()} : {action,from,pool:address};
    if (action === 'fund') {
      body.eth = $('seed-eth').value.trim();
      body.tokens = $('seed-tokens').value.trim();
    }
    if (action === 'buy' || action === 'sell') body.amount = $('swap-input').value.trim();
    const plan = await api('pool',body);
    if (account() !== from || (body.pool && body.pool !== address)) return;
    const details = description(plan) + '\n\nBase Sepolia · MBYT ' + plan.token +
      (body.pool ? '\nPool ' + body.pool : '');
    dialog(titles[plan.action], details, 'Continue to wallet', async () => {
      if (plan.deadline && Date.now() >= plan.deadline*1000) throw new Error('Quote expired. Review the swap again.');
      const kind = plan.action === 'deploy' ? 'poolDeploy' : plan.action;
      pending = await submitTransaction(plan.tx, {kind, pool:body.pool, input:plan.input, eth:plan.eth, tokens:plan.tokens});
      localStorage.setItem(key + ':pending',JSON.stringify(pending));
      status('Submitted',pending.hash);
      render();
      showHistory();
      checkReceipts();
    });
  }

  async function finish(tx,receipt) {
    pending = null;
    localStorage.removeItem(key + ':pending');
    if (receipt.status === 'Failed') {
      status('Transaction failed. Refresh and check the pool.',tx.hash);
      return render();
    }
    if (tx.kind === 'poolDeploy') {
      if (!valid(receipt.contract)) {
        status('Check the pool address on BaseScan.',tx.hash);
        return render();
      }
      address = tx.to = receipt.contract;
      localStorage.setItem(key,address);
    }
    const event = receipt.trade;
    if (event && event.kind === tx.kind && event.to.toLowerCase() === tx.pool.toLowerCase() &&
        event.from.toLowerCase() === tx.from.toLowerCase()) {
      tx.eth = event.eth;
      tx.tokens = event.tokens;
    }
    if (['buy','sell'].includes(tx.kind)) $('swap-input').value = '';
    const messages = {
      poolDeploy:'Pool deployed', fund:'Pool funded', withdraw:'Liquidity withdrawn',
      buy:'Swap confirmed', sell:'Swap confirmed', revoke:'Approval revoked',
      approve:'Approved. Review the action again to continue.'
    };
    status(messages[tx.kind], tx.hash);
    try { await refresh(); } catch (error) { notice(error.message); }
  }

  $('pool-create').onsubmit = event => { event.preventDefault(); run(() => review('deploy')); };
  $('pool-open').onsubmit = event => { event.preventDefault(); run(() => refresh($('pool-address').value.trim())); };
  $('pool-fund').onsubmit = event => { event.preventDefault(); run(() => review('fund')); };
  $('pool-trade').onsubmit = event => { event.preventDefault(); run(() => review(buy ? 'buy' : 'sell')); };
  $('pool-withdraw').onclick = () => run(() => review('withdraw'));
  $('pool-revoke').onclick = () => run(() => review('revoke'));
  $('pool-refresh').onclick = () => run(() => refresh());
  $('pool-connect').onclick = () => run(connect);
  $('swap-input').oninput = preview;
  $('swap-direction').onclick = () => {
    buy = !buy;
    $('swap-input').value = '';
    preview();
    $('swap-input').focus();
  };
  $('pool-change').onclick = () => {
    $('pool-address').value = address;
    $('pool-token').value = token.address || state.token;
    address = null;
    localStorage.removeItem(key);
    history.replaceState(null,'','#swap');
    status('');
    changed();
  };
  if (pending) status('Submitted',pending.hash);
  return {
    get address() { return address; },
    get pending() { return pending; },
    open(target,asset) {
      if (asset && !pending) {
        address = state = null;
        status('');
        history.replaceState(null,'','#swap/new/' + asset);
      }
      if (!$('pool-token').value || asset) $('pool-token').value = asset || token.address || '';
      render();
      if (!pending) run(() => refresh(target || address));
    },
    render, changed, finish
  };
}
