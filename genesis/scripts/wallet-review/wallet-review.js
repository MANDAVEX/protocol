const el = (name) => document.getElementById(name);
let shown, connected, busy = false;
const status = (message) => { el('status').textContent = message; };
const wallet = () => {
  if (!window.ethereum?.isMetaMask) throw new Error('Open this page in the deployment Chrome profile with MetaMask.');
  return window.ethereum;
};
async function getPreview() {
  const response = await fetch('/preview.json', { cache:'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
function details(report) {
  const values = [
    ['Network', 'BNB Smart Chain · 56'], ['Deployer', report.transaction.from], ['Expected contract', report.expectedAddress],
    ['Pending nonce', BigInt(report.transaction.nonce).toString()], ['Value', '0 BNB'],
    ['Gas limit', BigInt(report.transaction.gas).toString()], ['Gas price', BigInt(report.transaction.gasPrice).toString() + ' wei'],
    ['Maximum fee', report.maxCostBnb + ' BNB · approx. USD ' + report.conservativeUsd.toFixed(3)],
    ['Creation hash', report.verification.initCodeHash], ['Runtime hash', report.verification.runtimeCodeHash],
    ['Expires', new Date(report.expiresAt).toLocaleString()],
  ];
  for (const [label, value] of values) {
    const term = document.createElement('dt');
    const item = document.createElement('dd');
    term.textContent = label;
    item.textContent = value;
    el('details').append(term,item);
  }
  el('data').textContent = report.transaction.data;
  el('data-box').hidden = false;
}
async function validateWallet(account) {
  if (account?.toLowerCase() !== shown.transaction.from.toLowerCase()) throw new Error('Select the exact dedicated deployment account.');
  const provider = wallet();
  const [chain, nonce, balance, gasPrice] = await Promise.all([
    provider.request({method:'eth_chainId'}),
    provider.request({method:'eth_getTransactionCount',params:[account,'pending']}),
    provider.request({method:'eth_getBalance',params:[account,'pending']}),
    provider.request({method:'eth_gasPrice'}),
  ]);
  if (BigInt(chain) !== 56n) throw new Error('Select BNB Smart Chain Mainnet in MetaMask.');
  if (BigInt(nonce) !== BigInt(shown.transaction.nonce)) {
    throw new Error('MetaMask reports pending nonce ' + BigInt(nonce) + '. The reviewed nonce is ' + BigInt(shown.transaction.nonce) + '.');
  }
  if (BigInt(balance) < BigInt(shown.transaction.gas) * BigInt(shown.transaction.gasPrice)) {
    throw new Error('MetaMask reports insufficient BNB to cover the maximum fee.');
  }
  if (BigInt(gasPrice) > BigInt(shown.transaction.gasPrice)) {
    throw new Error('MetaMask quotes ' + BigInt(gasPrice) + ' wei per gas. The reviewed limit is ' + BigInt(shown.transaction.gasPrice) + ' wei per gas.');
  }
}
el('connect').addEventListener('click', async () => {
  el('present').disabled = true;
  try {
    const [account] = await wallet().request({method:'eth_requestAccounts'});
    await validateWallet(account);
    connected = account;
    status('Dedicated account, chain and pending nonce checked. Review before opening MetaMask.');
    el('present').disabled = false;
  } catch (error) { status(error.message); }
});
el('present').addEventListener('click', async () => {
  if (busy) return;
  busy = true; el('present').disabled = true;
  try {
    const fresh = await getPreview();
    if (JSON.stringify(fresh) !== JSON.stringify(shown)) throw new Error('The unsigned request changed. Reload to review the new transaction.');
    const [account] = await wallet().request({method:'eth_accounts'});
    if (account !== connected) throw new Error('The selected wallet changed.');
    await validateWallet(account);
    const { chainId, ...transaction } = fresh.transaction;
    status('Confirm the contract creation and fee in MetaMask.');
    const tx = await wallet().request({method:'eth_sendTransaction',params:[transaction]});
    status('Wallet returned transaction ' + tx + '. Verify finality before activation.');
  } catch (error) { status(error.message); el('present').disabled = false; }
  finally { busy = false; }
});
getPreview().then((report) => {
  shown = report;
  details(report);
  status('Unsigned deployment. Connect the dedicated account to refresh its nonce.');
  el('connect').disabled = false;
}).catch((error) => status(error.message));