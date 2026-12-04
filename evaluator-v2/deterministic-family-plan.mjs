// Family IDs are our packaging identity, not Telegraph on-chain identifiers.
export const families = Object.freeze([
  {family: 'CRYPTO_PRICE', id: 101, slug: 'crypto-price', intent: 'CRYPTO_PRICE_USD',
    field: 'price_usd', scope: 'Compares an already-scaled USD price to the supplied reference. Does not retrieve prices.',
    cases: [[65000123456n,65000123456n,10000], [65000123456n,65000123457n,0], [65000123456n,65000123n,0], [1n,1n,10000]]},
  {family: 'CURRENCY_EXCHANGE', id: 102, slug: 'currency-exchange', intent: 'CURRENCY_EXCHANGE_CONVERT',
    field: 'converted_amount', scope: 'Compares the already-scaled converted amount to the supplied reference. Does not choose FX rates or validate currencies.',
    cases: [[92500000n,92500000n,10000], [92500000n,925000n,0], [92500000n,108108108n,0], [10000n,10000n,10000]]},
  {family: 'SSL_VERIFICATION', id: 103, slug: 'ssl-verification', intent: 'SSL_VERIFICATION_CERT',
    field: 'certificate_valid', scope: 'Compares a node-encoded certificate-validity result. Does not inspect certificates, hostnames or trust chains. Zero truth is refused under the documented comparator ABI.',
    cases: [[1n,1n,10000], [1n,0n,0], [1n,2n,0], [1n,-1n,0]]},
]);
