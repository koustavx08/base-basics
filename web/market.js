const valid = address => /^0x[0-9a-f]{40}$/i.test(address);
const short = address => address.slice(0,6) + '…' + address.slice(-4);
const key = 'base-basics:84532:market';
const titles = {
  deploy:'Deploy market', list:'List planet', cancel:'Cancel listing',
  approve:'Approve MBYT', buy:'Buy planet', revoke:'Revoke MBYT approval'
};
const outcomes = {
  deploy:'Market deployed', list:'Planet listed', cancel:'Listing canceled',
  approve:'Approved. Review the purchase again.', buy:'Purchase confirmed', revoke:'Approval revoked'
};

export function marketplace({api, explorer, account, run, connect, dialog, notice, token, nft,
                             submitTransaction, submitted, checkReceipts, showHistory}) {
  const $ = id => document.getElementById(id);
  let address = localStorage.getItem(key);
  let pending = JSON.parse(localStorage.getItem(key + ':pending') || 'null');
  if (pending) submitted.set(pending.hash.toLowerCase(),pending);
  let state, gallery, busy = false, reading = false, revision = 0, selected = pending?.id;
  const name = id => gallery[id-1].attributes[0].value;

  function status(text,hash) {
    $('market-result').querySelector('span').textContent = text;
    const link = $('market-result').querySelector('a');
    link.hidden = !hash;
    if (hash) link.href = explorer + '/tx/' + hash;
  }

  function action() {
    const item = state.planets[selected-1];
    const owner = account()?.toLowerCase();
    if (item.seller) return owner === item.seller ? 'cancel' : 'buy';
    if (owner && owner === item.owner) return 'list';
  }

  function render(locked = busy) {
    busy = locked;
    const frozen = busy || reading || !!pending;
    for (const el of $('market').querySelectorAll('button,input')) el.disabled = frozen;
    $('market-start').hidden = !!state;
    $('market-live').hidden = !state;
    $('market-deploy').textContent = pending ? 'Waiting for confirmation…' : account() ? 'Deploy market' : 'Connect wallet';
    $('market-token').required = $('market-collection').required = !!account();
    $('back-orbitals').href = state ? '#orbitals/' + state.collection : '#orbitals';
    if (!state) return;
    $('market-link').textContent = short(address);
    $('market-link').title = address;
    $('market-link').href = explorer + '/address/' + address;
    $('market-currency').href = '#moonbyte/' + state.token;
    $('market-currency').title = state.token;
    $('market-revoke').hidden = !account() || !state.approved;
    const wallet = account()?.toLowerCase();
    for (const [i,button] of [...$('listings').children].entries()) {
      const item = state.planets[i];
      button.setAttribute('aria-pressed', i + 1 === selected);
      button.toggleAttribute('data-listed', !!item.seller);
      button.querySelector('small').textContent = item.seller ? item.price + ' MBYT' :
        !item.owner ? 'Unminted' : wallet === item.owner ? 'Yours' : 'Not listed';
    }
    const item = state.planets[selected-1];
    const holder = item.seller || item.owner;
    $('item-name').textContent = '#' + selected + ' ' + name(selected);
    $('item-owner').hidden = !holder;
    if (holder) {
      $('item-owner').textContent = (item.seller ? 'Seller ' : 'Owner ') + short(holder);
      $('item-owner').title = holder;
      $('item-owner').href = explorer + '/address/' + holder;
    }
    const mode = action();
    $('item-info').textContent = item.seller ? 'Listed for ' + item.price + ' MBYT. ' +
      (mode === 'cancel' ? 'Cancel to return this NFT to your wallet.' : wallet ? 'Your balance is ' + state.balance + ' MBYT.' : 'Connect to buy.') :
      !holder ? 'Mint this planet in Collection before listing it.' :
      mode === 'list' ? 'The market will hold this NFT until you cancel or someone buys it.' : 'Only the owner can list this planet.';
    $('market-ask').hidden = mode !== 'list';
    $('market-price').required = mode === 'list';
    $('market-action').hidden = !!wallet && !mode;
    $('market-action').textContent = pending ? 'Waiting for confirmation…' : !wallet ? 'Connect wallet' :
      mode === 'list' ? 'Review listing' : mode === 'buy' ? 'Review purchase' : 'Cancel listing';
  }

  async function refresh(target = address, focus = selected) {
    if (target && !valid(target)) throw new Error('Enter a valid market address.');
    const request = ++revision;
    reading = true;
    render();
    try {
      if (!gallery) {
        const previews = await api('previews');
        if (request !== revision) return;
        gallery = previews;
        gallery.forEach((planet,i) => {
          const img = document.createElement('img');
          img.src = planet.image;
          img.alt = '';
          $('market-art').append(img.cloneNode());
          const button = document.createElement('button');
          const title = document.createElement('span');
          title.textContent = name(i+1);
          button.append(img,title,document.createElement('small'));
          button.onclick = () => {
            selected = i+1;
            $('market-price').value = '';
            render();
          };
          $('listings').append(button);
        });
      }
      if (!target) return;
      const next = await api('market/' + target + '/state/' + (account() || '0x' + '0'.repeat(40)));
      if (request !== revision) return;
      const mine = next.planets.findIndex(p => (p.seller || p.owner) === account()?.toLowerCase());
      const listed = next.planets.findIndex(p => p.seller);
      const minted = next.planets.findIndex(p => p.owner);
      selected = focus || (mine+1) || (listed+1) || (minted+1) || 1;
      state = next;
      address = target;
      localStorage.setItem(key,address);
      if (!$('market').hidden) history.replaceState(null,'','#market/' + address);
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
    if (!pending) status('');
    $('market-price').value = '';
    render();
    if (!$('market').hidden) refresh().catch(error => notice(error.message));
  }

  async function review(intent) {
    if (pending) return;
    if (!account()) return connect();
    if (!intent) return;
    const from = account();
    const id = selected;
    const body = {action:intent,from};
    if (intent === 'deploy') {
      body.collection = $('market-collection').value.trim();
      body.token = $('market-token').value.trim();
    } else {
      body.market = address;
      if (intent !== 'revoke') body.id = id;
      if (intent === 'list') body.price = $('market-price').value.trim();
      if (intent === 'buy') {
        const item = state.planets[id-1];
        body.price = item.price;
        body.seller = item.seller;
      }
    }
    const plan = await api('market',body);
    if (account() !== from || (body.market && body.market !== address)) return;
    const op = plan.action;
    const item = body.id ? name(id) + ' #' + id : '';
    const text = {
      deploy:'Create a fixed-price market for this collection and currency. Deployment lists no NFTs.',
      list:'Transfer ' + item + ' into market escrow. Anyone can buy it for ' + plan.price + ' MBYT until you cancel.',
      cancel:'Remove ' + item + ' from sale and return it to your wallet.',
      buy:'Pay ' + plan.price + ' MBYT for ' + item + '. Seller ' + plan.seller,
      approve:'Allow this market to spend exactly ' + plan.price + ' MBYT for ' + item + '. Review the purchase separately after confirmation.',
      revoke:'Reset this market’s MBYT allowance to zero. Review a purchase again to grant a new allowance.'
    }[op];
    const details = text + '\n\nBase Sepolia · Gas only in test ETH\nOrbitals ' + plan.collection +
      '\nMBYT ' + plan.token + (body.market ? '\nMarket ' + body.market : '');
    dialog(titles[op],details,'Continue to wallet',async () => {
      const kind = 'market' + op[0].toUpperCase() + op.slice(1);
      pending = await submitTransaction(plan.tx,{kind,op,id:body.id,price:op === 'revoke' ? null : plan.price,
        market:body.market, ...(op === 'buy' ? {to:plan.seller} : {})});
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
        status('Check the market address on BaseScan.',tx.hash);
        return render();
      }
      address = tx.to = receipt.contract;
      localStorage.setItem(key,address);
    }
    status(outcomes[tx.op],tx.hash);
    $('market-price').value = '';
    try { await refresh(tx.market || address,tx.id); } catch (error) { notice(error.message); }
  }

  $('market-create').onsubmit = e => { e.preventDefault(); run(() => review('deploy')); };
  $('market-open').onsubmit = e => { e.preventDefault(); run(() => refresh($('market-address').value.trim(),0)); };
  $('market-order').onsubmit = e => { e.preventDefault(); run(() => review(action())); };
  $('market-revoke').onclick = () => run(() => review('revoke'));
  $('market-refresh').onclick = () => run(() => refresh());
  $('market-share').onclick = () => run(async () => {
    await navigator.clipboard.writeText(location.origin + '/#market/' + address);
    notice('Copied the market link for another local Base Basics user.',true);
  });
  $('market-change').onclick = () => {
    $('market-address').value = address;
    $('market-collection').value = nft.address || state.collection;
    $('market-token').value = token.address || state.token;
    address = selected = null;
    localStorage.removeItem(key);
    history.replaceState(null,'','#market');
    status('');
    changed();
  };
  if (pending) status('Submitted',pending.hash);
  return {
    get address() { return address; },
    get pending() { return pending; },
    open(target,pair) {
      if (!pending && target && target !== address) {
        state = null;
        status('');
        $('market-address').value = target;
        $('market-price').value = '';
      }
      if (pair && !pending) {
        address = state = selected = null;
        status('');
        history.replaceState(null,'','#market/new/' + pair.collection + '/' + pair.token);
      }
      $('market-collection').value = pair?.collection || nft.address || '';
      $('market-token').value = pair?.token || token.address || '';
      render();
      refresh(pending ? pending.market : target || address, target && target !== address ? 0 : selected)
        .catch(error => notice(error.message));
    },
    render, changed, finish
  };
}
