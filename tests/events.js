// Two increments, one direct and one relayed. Run in a fresh Playwright session.
async page => {
  const app = 'http://127.0.0.1:3000/';
  const owner = '0x' + '1'.repeat(40);
  const contract = '0x' + '2'.repeat(40);
  const other = '0x' + '3'.repeat(40);
  const tx = (digit, kind, from = owner) => ({
    hash: '0x' + String(digit).repeat(64), from, to: contract, kind, status: 'Confirmed',
    time: '2026-12-01T00:00:0' + digit + 'Z'
  });
  const events = [
    {...tx(4, 'increment', other), count:'3'},
    {...tx(3, 'increment'), count:'2'},
    {...tx(2, 'increment'), count:'1'}
  ];
  const stub = (path, json) => page.route('**/api/' + path, route => route.fulfill({ json }));
  await stub('history/*', [tx(2,'increment'),tx(1,'deploy')]);
  await stub('balance/*', {eth:'0'});
  await stub('counter/' + contract, {count:'3'});
  await stub('counter/' + contract + '/events', events);
  await stub('block', {number:1});

  await page.goto(app + '#activity/' + owner);
  await page.getByText('Count increased to 2').waitFor({timeout:5000});
  const rows = await page.locator('#rows .row').allInnerTexts();
  if (rows.length !== 3 || !rows[0].includes('to 2') || !rows[1].includes('to 1') ||
      !rows[2].includes('deployment')) throw new Error('History order, filtering or deduplication failed');
  await page.goto(app + '#counter/' + contract);
  await page.waitForSelector('#event-list .row', {timeout:5000});
  await page.reload();
  await page.locator('#event-list .row').nth(2).waitFor({timeout:5000});
  if (await page.innerText('#count') !== '3' || await page.innerText('#counter-action') !== 'Connect wallet') {
    throw new Error('Read-only counter link failed');
  }
  const pool = '0x' + '4'.repeat(40);
  const token = '0x' + '5'.repeat(40);
  await stub('history/*', [{...tx(7,'transfer'),to:pool},{...tx(6,'poolDeploy'),to:pool},{...tx(5,'tokenDeploy'),to:token}]);
  await stub('moonbyte/' + token + '/events', [{...tx(7,'tokenTransfer',pool),to:owner,token,amount:'2'}]);
  await stub('pool/' + pool + '/events', [{...tx(7,'buy'),to:pool,eth:'0.00001',tokens:'2'}]);
  await page.goto(app + '#activity/' + owner);
  await page.getByText('ETH → MBYT').waitFor({timeout:5000});
  const trades = await page.locator('#rows .row').allInnerTexts();
  // The selected counter still contributes its two increments.
  if (trades.length !== 5 || !trades[0].includes('0.00001 ETH · 2 MBYT')) throw new Error(trades.join('\n'));
  const market = '0x' + '6'.repeat(40);
  await stub('history/*', [{...tx(7,'marketDeploy'),to:market},{...tx(6,'nftDeploy'),to:contract},{...tx(5,'tokenDeploy'),to:token}]);
  await stub('market/' + market + '/events', [{...tx(8,'marketBuy',other),to:owner,id:6,price:'7.125'}]);
  await stub('orbitals/' + contract + '/events', [{...tx(8,'tokenTransfer',market),to:other,nft:true,token:contract,amount:'6'}]);
  await stub('moonbyte/' + token + '/events', [{...tx(8,'tokenTransfer',other),to:owner,token,amount:'7.125'}]);
  await page.click('#reload');
  await page.getByText('Sell Orbitals #6').waitFor({timeout:5000});
  const sales = await page.locator('#rows .row').allInnerTexts();
  if (sales.length !== 6 || !sales[0].includes('7.125 MBYT')) throw new Error(sales.join('\n'));
  return 'Direct, relayed, swap and marketplace events passed';
}
