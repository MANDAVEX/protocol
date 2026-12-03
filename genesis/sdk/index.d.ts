export type Address = `0x${string}`;
export type Hex = `0x${string}`;
export type U256 = string | bigint | number;
export interface Authorization {
  principal: Address; executor: Address; taskId: Hex; scope: Hex; artifact: Hex; policyId: Hex;
  nonce: U256; epoch: U256; validAfter: U256; validUntil: U256; revision: U256; maxUses: U256;
  policyVersion: U256; profile: U256; operation: U256; suite: U256;
}
export const authorizationTypes: { Authorization: Array<{ name: keyof Authorization; type: string }> };
export function authorization(input: { chainId: number; verifyingContract: Address; message: Authorization }): {
  digest: Hex; typedData: object; agenticWalletSignRequest: { method: 'eth_signTypedData_v4'; params: [Address, string] };
};
export function encodeCall(abi: unknown[], method: string, args: unknown[]): Hex;
export function verifyReceipt(transactionHash: Hex, configuration: {
  chainId: number; contractAddress: Address; runtimeCodeHash: Hex; protocolVersion: 2; deploymentBlock: number;
}, endpoints?: string[]): Promise<{
  chainId: number; contractAddress: Address; protocolVersion: 2; transactionHash: Hex;
  blockNumber: number; blockHash: Hex; timestamp: number; evidence: 'CLASSICAL_ONCHAIN_AUTHORITY';
  events: Array<{ event: string; logIndex: number; taskId: Hex; [field: string]: string | number }>;
}>;
export function finalizeBinanceSignature(request: object, response: object): { message: object; signature: Hex };
