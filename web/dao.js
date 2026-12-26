const key = 'base-basics:84532:dao';
const valid = value => /^0x[0-9a-f]{40}$/i.test(value);
const short = address => address.slice(0,6) + '…' + address.slice(-4);
const date = seconds => new Date(seconds * 1000).toLocaleString(undefined,
  {month:'short', day:'numeric', hour:'numeric', minute:'2-digit', second:'2-digit'});
const units = decimal => {
  const [whole, fraction = ''] = decimal.split('.');
  return BigInt(whole + fraction.padEnd(18,'0'));
};
const titles = {
  deploy:'Deploy MoonDAO', propose:'Publish proposal', vote:'Cast vote',
  approve:'Approve MBYT', revoke:'Revoke approval', reclaim:'Reclaim MBYT'
};
const results = {
  deploy:'MoonDAO deployed', propose:'Proposal published', vote:'Vote recorded',
  approve:'Approved. Review your vote again.', revoke:'Approval revoked', reclaim:'MBYT reclaimed'
};

export function governance({api, explorer, account, run, connect, dialog, notice, token,
                            submitTransaction, submitted, checkReceipts, showHistory}) {
  const $ = id => document.getElementById(id);
  let address = localStorage.getItem(key);
  let pending = JSON.parse(localStorage.getItem(key + ':pending') || 'null');
  if (pending) submitted.set(pending.hash.toLowerCase(),pending);
  let state, busy = false, loading = false, version = 0, expiry;
  const url = () => '#dao/' + address + (state?.id ? '/' + state.id : '');

  function status(text,hash) {
    $('dao-result').querySelector('span').textContent = text;
    const link = $('dao-result').querySelector('a');
    link.hidden = !hash;
    if (hash) link.href = explorer + '/tx/' + hash;
  }

  function render(locked = busy) {
    busy = locked;
    const frozen = busy || loading || !!pending;
    for (const el of $('dao').querySelectorAll('button,input,select')) el.disabled = frozen;
    $('dao-start').hidden = !!state;
    $('dao-live').hidden = !state;
    $('dao-token').required = !!account();
    $('dao-deploy').textContent = pending ? 'Waiting for confirmation…' : account() ? titles.deploy : 'Connect wallet';
    $('dao-currency').href = state ? '#moonbyte/' + state.token : '#moonbyte';
    if (!state) return;
    const {id,count,amount,support,claimed,yes,no,end,now,author} = state;
    const active = now < end;
    const voted = amount !== '0';
    $('dao-link').href = explorer + '/address/' + address;
    $('dao-link').textContent = short(address);
    $('dao-link').title = address;
    $('dao-balance').textContent = account() ? 'Available · ' + state.balance + ' MBYT' : 'Read-only · Advisory voting';
    $('dao-connect').hidden = !!account();
    $('dao-compose').hidden = !account();
    $('dao-revoke').hidden = !account() || !state.approved;
    $('dao-vote').hidden = !account() || !active || voted;
    $('dao-reclaim').hidden = !account() || active || !voted || claimed;
    $('proposal').hidden = !id;
    if (!id) {
      $('vote-info').textContent = 'No proposals yet. Start the first vote.';
      return;
    }
    const y = units(yes), n = units(no);
    $('poll-number').textContent = 'Proposal ' + id + ' of ' + count;
    $('poll-state').textContent = active ? 'Voting open' : y > n ? 'Passed' : y < n ? 'Rejected' : y ? 'Tied' : 'No votes';
    $('poll-title').textContent = state.title;
    $('poll-yes').textContent = yes + ' MBYT';
    $('poll-no').textContent = no + ' MBYT';
    $('poll-bar').toggleAttribute('data-empty', y+n === 0n);
    $('poll-bar').firstElementChild.style.width = (y+n ? Number(y*10000n/(y+n))/100 : 0) + '%';
    $('poll-author').href = explorer + '/address/' + author;
    $('poll-author').textContent = 'By ' + short(author);
    $('poll-author').title = author;
    $('poll-time').textContent = (active ? 'Closes ' : 'Closed ') + date(end);
    $('dao-prev').disabled = frozen || id <= 1;
    $('dao-next').disabled = frozen || id >= count;
    $('vote-info').textContent = voted ?
      'You voted ' + (support ? 'for' : 'against') + ' with ' + amount + ' MBYT. ' +
      (claimed ? 'Tokens reclaimed.' : active ? 'Reclaim after voting closes.' : 'Ready to reclaim.') :
      active ? 'One vote per wallet. Tokens stay locked until voting closes.' :
      'Voting is closed. Results are advisory.';
  }

  async function refresh(target = address, id = 0) {
    if (!target) return render();
    if (!valid(target)) throw new Error('Enter a valid MoonDAO address.');
    const request = ++version;
    loading = true;
    render();
    try {
      const next = await api('dao/' + target + '/state/' + (account() || '0x' + '0'.repeat(40)) + '/' + id);
      if (request !== version) return;
      if (!state || next.id !== state.id || address !== target) {
        $('dao-vote').reset();
        $('dao-compose').open = !next.count;
      }
      address = target;
      state = next;
      localStorage.setItem(key,address);
      if (!$('dao').hidden) history.replaceState(null,'',url());
      clearTimeout(expiry);
      if (next.end > next.now) {
        expiry = setTimeout(() => {
          if (!$('dao').hidden && !pending && request === version) {
            refresh(target,next.id).catch(error => notice(error.message));
          }
        }, (next.end - next.now + 1) * 1000);
      }
    } finally {
      if (request === version) {
        loading = false;
        render();
      }
    }
  }

  function changed() {
    const id = state?.id;
    ++version;
    loading = false;
    state = null;
    if (!pending) status('');
    render();
    if (!$('dao').hidden) refresh(address,id).catch(error => notice(error.message));
  }

  async function review(intent) {
    if (pending) return;
    if (!account()) return connect();
    const from = account();
    const body = {action:intent,from};
    if (intent === 'deploy') body.token = $('dao-token').value.trim();
    else body.dao = address;
    if (intent === 'propose') {
      body.title = $('proposal-title').value.trim();
      body.duration = Number($('proposal-duration').value);
    }
    if (intent === 'vote' || intent === 'reclaim') body.id = state.id;
    if (intent === 'vote') {
      body.support = $('vote-side').value === 'yes';
      body.amount = $('vote-amount').value.trim();
    }
    const plan = await api('dao',body);
    if (account() !== from || (body.dao && body.dao !== address)) return;
    const op = plan.action;
    const text = {
      deploy:'Create an advisory voting contract. Deployment moves no MBYT.',
      propose:'Publish this question permanently. Voting lasts ' +
        ({300:'5 minutes',3600:'1 hour',86400:'1 day'})[body.duration] + '.\n' + body.title,
      approve:'Allow MoonDAO to spend exactly ' + plan.amount + ' MBYT. Review the vote separately after confirmation.',
      revoke:'Reset the DAO allowance to zero. Previously locked votes stay in place.',
      vote:'Vote ' + (body.support ? 'FOR' : 'AGAINST') + ' proposal #' + body.id + '. Lock ' +
        plan.amount + ' MBYT until ' + date(plan.end) + '. Your vote is public and final.\n' + plan.title,
      reclaim:'Return ' + plan.amount + ' MBYT from proposal #' + body.id + ' to your wallet.'
    }[op];
    const details = text + '\n\nBase Sepolia · MBYT ' + plan.token + (body.dao ? '\nDAO ' + body.dao : '');
    dialog(titles[op],details,'Continue to wallet',async () => {
      const kind = op === 'vote' ? (body.support ? 'daoFor' : 'daoAgainst') : 'dao' + op[0].toUpperCase() + op.slice(1);
      pending = await submitTransaction(plan.tx,{kind,op,id:body.id,dao:body.dao,weight:plan.amount});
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
      status('Transaction failed. Refresh before retrying.',tx.hash);
      return render();
    }
    if (tx.op === 'deploy') {
      if (!valid(receipt.contract)) {
        status('Check the DAO address on BaseScan.',tx.hash);
        return render();
      }
      address = tx.to = receipt.contract;
      localStorage.setItem(key,address);
    }
    const event = receipt.participation;
    if (event && event.kind === tx.kind && event.from.toLowerCase() === tx.from.toLowerCase() &&
        event.to.toLowerCase() === tx.dao.toLowerCase()) tx.id = event.id;
    if (tx.op === 'propose') {
      $('dao-propose').reset();
      $('dao-compose').open = false;
    }
    status(results[tx.op],tx.hash);
    try { await refresh(tx.dao || address,tx.id || (tx.op === 'revoke' ? state?.id : 0)); }
    catch (error) { notice(error.message); }
  }

  for (const [form,intent] of [['dao-create','deploy'],['dao-propose','propose'],['dao-vote','vote']]) {
    $(form).onsubmit = e => { e.preventDefault(); run(() => review(intent)); };
  }
  $('dao-open').onsubmit = e => { e.preventDefault(); run(() => refresh($('dao-address').value.trim())); };
  $('dao-refresh').onclick = () => run(() => refresh(address,state.id));
  $('dao-connect').onclick = () => run(connect);
  for (const [id,step] of [['dao-prev',-1],['dao-next',1]]) {
    $(id).onclick = () => run(() => {
      status('');
      return refresh(address,state.id + step);
    });
  }
  $('dao-reclaim').onclick = () => run(() => review('reclaim'));
  $('dao-revoke').onclick = () => run(() => review('revoke'));
  $('dao-share').onclick = () => run(async () => {
    await navigator.clipboard.writeText(location.origin + '/' + url());
    notice('Proposal link copied. Open it in another local Base Basics app.',true);
  });
  $('dao-change').onclick = () => {
    $('dao-address').value = address;
    $('dao-token').value = token.address || state.token;
    address = null;
    localStorage.removeItem(key);
    history.replaceState(null,'','#dao');
    changed();
  };
  if (pending) status('Submitted',pending.hash);
  return {
    get address() { return address; },
    get pending() { return pending; },
    open(target, id = 0, asset) {
      if (!pending && (asset || (target && address !== target))) {
        ++version;
        loading = false;
        state = null;
        address = null;
        status('');
        if (asset) history.replaceState(null,'','#dao/new/' + asset);
        if (target) $('dao-address').value = target;
      }
      $('dao-token').value = asset || token.address || '';
      render();
      if (!pending) refresh(target || address,id).catch(error => notice(error.message));
    },
    render,changed,finish
  };
}
