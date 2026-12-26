export function orbitals({api, explorer, account, run, connect, dialog, notice,
                          submitTransaction, submitted, checkReceipts, showHistory}) {
  const $ = id => document.getElementById(id);
  const key = 'base-basics:84532:orbitals';
  const valid = address => /^0x[0-9a-f]{40}$/i.test(address);
  const short = address => address.slice(0,6) + '…' + address.slice(-4);
  let address = localStorage.getItem(key);
  let pending = JSON.parse(localStorage.getItem(key + ':pending') || 'null');
  if (pending) submitted.set(pending.hash.toLowerCase(), pending);
  let gallery, owners, selected = pending?.amount || 1, busy = false;
  const planet = id => gallery[id-1].attributes[0].value;

  function status(text, hash) {
    $('orb-status').querySelector('span').textContent = text;
    const link = $('orb-status').querySelector('a');
    link.hidden = !hash;
    if (hash) link.href = explorer + '/tx/' + hash;
  }

  function render(locked = busy) {
    busy = locked;
    const frozen = busy || !!pending;
    for (const el of $('orbitals').querySelectorAll('input,button')) el.disabled = frozen;
    $('orb-tools').hidden = !address;
    $('orb-open').hidden = !!address || !!pending;
    $('orb-intro').hidden = !!address;
    if (address) {
      $('orb-address').textContent = short(address);
      $('orb-address').title = address;
      $('orb-address').href = explorer + '/address/' + address;
    }
    const owner = owners?.[selected-1];
    $('orb-action').hidden = !!owner && !pending;
    $('orb-action').disabled = frozen || !gallery;
    $('orb-action').textContent = pending ? 'Waiting for confirmation…' : !account() ? 'Connect wallet' :
      !address ? 'Deploy Orbitals' : !owners ? 'Refresh collection' : 'Mint ' + planet(selected);
    $('orb-info').hidden = !owner;
    if (!gallery) return;
    const minted = owners?.filter(Boolean).length;
    $('orb-caption').textContent = '#' + selected + ' ' + planet(selected) + ' · ' +
      gallery[selected-1].attributes[1].value + ' tilt' + (owners ? ' · ' + minted + ' of 6 minted' : ' · Preview');
    if (owner) {
      $('orb-owner').textContent = 'Owner ' + short(owner);
      $('orb-owner').href = explorer + '/address/' + owner;
      $('orb-owner').title = owner;
    }
    for (const [index,button] of [...$('planets').children].entries()) {
      const holder = owners?.[index];
      button.setAttribute('aria-pressed', selected === index+1);
      const badge = button.querySelector('small');
      badge.hidden = !holder;
      badge.textContent = holder === account()?.toLowerCase() ? 'Yours' : 'Minted';
    }
  }

  async function select(id) {
    selected = id;
    $('orb-json').hidden = $('orb-svg').hidden = true;
    render();
    if (!owners?.[id-1]) return;
    const collection = address;
    try {
      // Download the actual ERC-721 tokenURI, not the pre-mint preview.
      const uri = await api('orbitals/' + collection + '/' + id);
      if (collection !== address || selected !== id) return;
      const metadata = JSON.parse(atob(uri.split(',')[1]));
      if (metadata.image !== gallery[id-1].image) throw new Error('Unexpected token artwork.');
      for (const [format, data] of [['json',uri],['svg',metadata.image]]) {
        const link = $('orb-' + format);
        link.href = data;
        link.download = 'orbitals-' + id + '.' + format;
        link.hidden = false;
      }
    } catch (error) {
      if (collection === address && selected === id) notice(error.message);
    }
  }

  async function refresh(target = address) {
    if (!gallery) {
      gallery = await api('previews');
      gallery.forEach((item,index) => {
        const button = document.createElement('button');
        const image = document.createElement('img');
        image.src = item.image;
        image.alt = '';
        const label = document.createElement('span');
        label.textContent = planet(index+1);
        const badge = document.createElement('small');
        badge.className = 'owned';
        button.append(image,label,badge);
        button.onclick = () => select(index+1);
        $('planets').append(button);
      });
    }
    if (target) {
      if (!valid(target)) throw new Error('Enter a valid Orbitals address.');
      const result = await api('orbitals/' + target);
      if (target !== address) {
        selected = 1;
        status('');
      }
      owners = result;
      address = target;
      localStorage.setItem(key, address);
      if (!$('orbitals').hidden) history.replaceState(null, '', '#orbitals/' + address);
    }
    await select(selected);
  }

  $('orb-open').onsubmit = event => {
    event.preventDefault();
    run(() => refresh($('orb-input').value.trim()));
  };
  $('orb-refresh').onclick = () => run(() => refresh());
  $('orb-change').onclick = () => {
    $('orb-input').value = address;
    owners = address = null;
    localStorage.removeItem(key);
    history.replaceState(null, '', '#orbitals');
    status('');
    render();
  };

  $('orb-action').onclick = () => run(async () => {
    if (pending) return;
    if (!account()) return connect();
    if (address && !owners) return refresh();
    const from = account();
    const id = selected;
    const mint = !!address;
    const body = mint ? {action:'mint', from, contract:address, id} : {action:'deploy',from};
    const tx = await api('orbitals',body);
    if (account() !== from) return;
    const title = mint ? 'Mint ' + planet(id) : 'Deploy Orbitals';
    const text = mint ? 'Mint #' + id + ' to ' + from + '\n\nCollection: ' + address :
      'Create six unique planets. Anyone can mint an available planet.';
    dialog(title, text + '\n\nBase Sepolia · Only gas costs test ETH.', 'Continue to wallet', async () => {
      pending = await submitTransaction(tx, mint ?
        {kind:'mint', nft:true, token:address, amount:id, to:from} : {kind:'nftDeploy'});
      localStorage.setItem(key + ':pending', JSON.stringify(pending));
      status('Submitted',pending.hash);
      render();
      showHistory();
      checkReceipts();
    });
  });

  async function finish(tx,receipt) {
    pending = null;
    localStorage.removeItem(key + ':pending');
    if (receipt.status === 'Failed') {
      status('Transaction failed. Refresh before retrying.',tx.hash);
      return render();
    }
    if (tx.kind === 'nftDeploy') {
      if (!valid(receipt.contract)) {
        status('Check the collection address on BaseScan.',tx.hash);
        return render();
      }
      tx.to = address = receipt.contract;
      localStorage.setItem(key,address);
    }
    status(tx.nft ? 'Minted Orbitals #' + tx.amount : 'Orbitals deployed',tx.hash);
    owners = null;
    render();
    try { await refresh(); } catch (error) { notice(error.message); }
  }

  if (pending) status('Submitted',pending.hash);
  return {
    get address() { return address; },
    get pending() { return pending; },
    open(target) { run(() => refresh(pending ? address : target || address)); },
    render, finish
  };
}
