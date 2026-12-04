import { demandRoute, inputText, parameter, refuse } from './demand-sources.mjs';

const approvedOrigins = new Map([
  ['api.weather.gov', 'https://api.weather.gov/'],
  ['www.ecb.europa.eu', 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'],
  ['commons.wikimedia.org', 'https://commons.wikimedia.org/w/api.php?action=query&meta=siteinfo&format=json']
]);

async function checkCertificate({ host }, { answer, beginSource, signal, now, fetchImpl }) {
  const hostname = inputText(host, 'certificate hostname').toLowerCase();
  const url = approvedOrigins.get(hostname);
  if (!url) refuse('UNSUPPORTED_TLS_HOST', 'Use api.weather.gov, www.ecb.europa.eu or commons.wikimedia.org.');
  beginSource();
  const response = await fetchImpl(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) }).catch(() => null);
  if (!response || response.status !== 200 || response.redirected) {
    refuse('TLS_PROBE_UNAVAILABLE', 'The approved HTTPS endpoint did not confirm a trusted direct connection.', 503);
  }
  return answer({ certificate_valid: true }, { scope: 'The approved origin completed an HTTPS request with the runtime’s TLS validation enabled.' },
    [{ source_url: url, fetched_at: new Date(now()).toISOString() }], { server_name: hostname, verification: 'validated_https_head' });
}

export const tlsEvidenceEndpoints = [
  demandRoute('SSL_VERIFICATION_CERT', 'verify-approved-service-certificate', [4, 1], 'Verify a trusted HTTPS connection to an approved public service.',
    [parameter('host', 'api.weather.gov, www.ecb.europa.eu or commons.wikimedia.org.')], { certificate_valid: null }, checkCertificate)
];
