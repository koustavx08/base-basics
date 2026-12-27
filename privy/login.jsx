// This React root owns only Privy's UI and lifecycle. The wallet app stays vanilla JS.
import {Component, useEffect, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {PrivyProvider, useLogin, usePrivy, useWallets, getEmbeddedConnectedWallet} from '@privy-io/react-auth';
import {baseSepolia, sepolia} from 'viem/chains';

const config = {
  // Follow the dashboard so a disabled OAuth method never becomes a dead button.
  appearance: {accentColor:'#174ef5', theme:document.documentElement.classList.contains('dark')?'dark':'light'},
  defaultChain: baseSepolia,
  supportedChains: [baseSepolia, sepolia],
  externalWallets: {disableAllExternalWallets:true},
  embeddedWallets: {ethereum:{createOnLogin:'all-users'},showWalletUIs:true}
};

class Boundary extends Component {
  state = {failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  componentDidCatch() { this.props.fail(new Error('Privy could not start. Check your connection or use a browser wallet.')); }
  render() { return this.state.failed ? null : this.props.children; }
}

function Session({attempt}) {
  const {ready, authenticated, logout} = usePrivy();
  const {ready:walletsReady, wallets} = useWallets();
  const started = useRef(false);
  const {login} = useLogin({
    onError: () => attempt.fail(new Error('Privy login was canceled or could not finish. Try again or use a browser wallet.'))
  });
  useEffect(() => {
    if (!ready) return;
    if (attempt.active) {
      if (!authenticated) attempt.expire();
      return;
    }
    if (!authenticated) {
      if (!started.current && !attempt.resume) {
        started.current=true;
        attempt.deadline(300000);
        login();
      }
      return;
    }
    if (!walletsReady || attempt.opening) return;
    const wallet=getEmbeddedConnectedWallet(wallets);
    if (!wallet) return;
    attempt.opening=true;
    attempt.succeed({wallet,logout});
  },[ready,authenticated,walletsReady,wallets,logout,login,attempt]);
  return null;
}

let current;
export function openPrivy({appId,clientId,resume,onDisconnect}){
  if (current) throw Error('A Privy session is already open.');
  return new Promise((resolve,reject)=>{
    const host=document.createElement('div');
    document.body.append(host);
    const root=createRoot(host);
    let timer;
    function cleanup(){
      if(current!==attempt)return;
      current=null;
      clearTimeout(timer);
      queueMicrotask(()=>{root.unmount();host.remove()});
    }
    const attempt={
      resume, active:false, opening:false,
      deadline(ms){
        clearTimeout(timer);
        timer=setTimeout(()=>attempt.fail(Error('Privy did not finish signing in. Check your connection and try again.')),ms);
      },
      expire(){
        if(current!==attempt)return;
        cleanup();
        onDisconnect();
      },
      fail(error){
        if(attempt.active)return attempt.expire();
        cleanup();
        reject(error);
      },
      succeed({wallet,logout}){
        if(current!==attempt)return;
        attempt.active=true;
        clearTimeout(timer);
        resolve({wallet,async logout(){
          try{await logout()}finally{cleanup()}
        }});
      }
    };
    current=attempt;
    attempt.deadline(45000);
    root.render(<Boundary fail={attempt.fail}>
      <PrivyProvider appId={appId} clientId={clientId||undefined} config={config}>
        <Session attempt={attempt}/>
      </PrivyProvider>
    </Boundary>);
  });
}
