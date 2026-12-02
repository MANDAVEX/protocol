export async function checkWallet(wallet, intent) {
  if (!Number.isFinite(Date.parse(intent.expiresAtUtc)) || Date.now() >= Date.parse(intent.expiresAtUtc)) {
    throw new Error('Quote expired. Restart the deployment command for a fresh preview.');
  }
  const { from, chainId, nonce } = intent.walletRequest;
  const [activeChain, accounts, pendingNonce] = await Promise.all([
    wallet.request({ method: 'eth_chainId' }),
    wallet.request({ method: 'eth_accounts' }),
    wallet.request({ method: 'eth_getTransactionCount', params: [from, 'pending'] }),
  ]);
  if (BigInt(activeChain) !== BigInt(chainId)) throw new Error('Select BNB Smart Chain mainnet in your wallet.');
  if (accounts[0]?.toLowerCase() !== from.toLowerCase()) throw new Error('Select the designated deployment account.');
  if (BigInt(pendingNonce) !== BigInt(nonce)) throw new Error('Account nonce changed. Restart the deployment command.');
}

async function mount() {
  const connect = document.getElementById('connect');
  const approved = document.getElementById('approved');
  const send = document.getElementById('send');
  const status = document.getElementById('status');
  try {
    const response = await fetch('/preview.json');
    if (!response.ok) throw new Error('The local preview is unavailable.');
    const intent = await response.json();
    document.getElementById('preview').textContent = [
      'Chain: BNB Smart Chain Mainnet (56)',
      `From: ${intent.deployer}`,
      `Expected contract: ${intent.expectedContractAddress}`,
      `Registry argument: ${intent.registry}`,
      `Value: 0 BNB · nonce ${intent.nonce}`,
      `Gas limit: ${intent.gasLimit} · gas price ${intent.gasPriceWei} wei`,
      `Maximum fee: ${intent.maxFeeBnb} BNB (~$${intent.maxFeeUsdAtQuote})`,
      `Checkpoint: ${intent.sourceCommit}`,
      `Init code SHA-256: ${intent.hashes.initCodeHash}`,
      ...(intent.assurance ? [intent.assurance] : []),
      `Expires: ${intent.expiresAtUtc}`,
    ].join('\n');
    const wallet = window.ethereum;
    if (!wallet?.request) throw new Error('Open this page in your deployment wallet’s browser.');
    connect.disabled = false;
    connect.addEventListener('click', async () => {
      connect.disabled = true;
      approved.disabled = true;
      approved.checked = false;
      send.disabled = true;
      try {
        await wallet.request({ method: 'eth_requestAccounts' });
        await checkWallet(wallet, intent);
        status.textContent = 'Account, chain and pending nonce match. Inspect the request before proceeding.';
        approved.disabled = false;
      } catch (error) {
        status.textContent = error.message;
      } finally {
        connect.disabled = false;
      }
    });
    approved.addEventListener('change', () => { send.disabled = !approved.checked; });
    send.addEventListener('click', async () => {
      if (!approved.checked) return;
      connect.disabled = true;
      send.disabled = true;
      approved.disabled = true;
      approved.checked = false;
      let requested = false;
      try {
        await checkWallet(wallet, intent);
        status.textContent = 'Confirm or reject the exact contract creation in your wallet.';
        requested = true;
        const tx = await wallet.request({ method: 'eth_sendTransaction', params: [intent.walletRequest] });
        status.textContent = /^0x[0-9a-f]{64}$/i.test(tx)
          ? `Wallet returned ${tx}. Verify the receipt and runtime before activating the site.`
          : 'Wallet returned an unexpected result. Check wallet activity before retrying.';
      } catch (error) {
        status.textContent = requested ? `${error.message} Check wallet activity before retrying.` : error.message;
        if (!requested) connect.disabled = false;
      }
    });
  } catch (error) {
    status.textContent = error.message;
  }
}

if (typeof document !== 'undefined') await mount();
