// Adapt Privy's embedded Ethereum wallet to the same request API as an injected wallet.
// Privy requires a fresh provider instance after each chain switch.
const supported = new Set([84532,11155111]);
export async function embeddedProvider(session) {
  const {wallet}=session;
  const owner=wallet.address;
  if(!/^0x[a-f0-9]{40}$/i.test(owner))throw Error('Privy returned an invalid wallet address.');
  let provider;
  async function select(chainId) {
    if(!supported.has(chainId))throw Error('This app only supports the two Sepolia test networks.');
    await wallet.switchChain(chainId);
    provider=await wallet.getEthereumProvider();
    if(Number(await provider.request({method:'eth_chainId'}))!==chainId)
      throw Error('Privy did not switch networks. Please reconnect.');
  }
  await select(84532);
  return {
    async request({method,params}){
      if(method==='eth_accounts'||method==='eth_requestAccounts')return [owner];
      if(method==='wallet_switchEthereumChain'){
        await select(Number(params?.[0]?.chainId));
        return null;
      }
      if(method==='eth_chainId')return '0x'+Number(await provider.request({method})).toString(16);
      if(!['eth_sendTransaction','eth_getCode','eth_getTransactionReceipt','personal_sign','eth_signTypedData_v4'].includes(method))
        throw Error('Unsupported embedded wallet request.');
      const chain=Number(await provider.request({method:'eth_chainId'}));
      const tx=method==='eth_sendTransaction'?params?.[0]:null;
      const signer=tx?.from??(method==='personal_sign'?params?.[1]:method==='eth_signTypedData_v4'?params?.[0]:owner);
      if(!supported.has(chain)||signer?.toLowerCase()!==owner.toLowerCase()||
         (method==='eth_sendTransaction'&&(!tx?.from||Number(tx.chainId)!==chain))||
         (['personal_sign','eth_signTypedData_v4'].includes(method)&&chain!==84532))
        throw Error('Review your Privy wallet address and network, then try again.');
      return provider.request({method,params});
    }
  };
}
