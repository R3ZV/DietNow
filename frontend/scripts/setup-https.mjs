import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, chmodSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('../.certs/', import.meta.url));
const extraAddresses = process.argv.slice(2);
if (extraAddresses.some((address) => isIP(address) !== 4)) {
  console.error('Optional arguments must be IPv4 addresses reachable from your phone.');
  process.exit(1);
}
let interfaces = [];
try {
  interfaces = Object.values(networkInterfaces()).flat();
} catch {
  if (!extraAddresses.length) {
    console.error('Cannot detect network interfaces. Rerun with your LAN IPv4: npm run setup:https -- <LAN-IP>');
    process.exit(1);
  }
}
const addresses = [...new Set([
  '127.0.0.1',
  ...interfaces.filter((address) => address?.family === 'IPv4' && !address.internal).map((address) => address.address),
  ...extraAddresses,
])];

try {
  execFileSync('openssl', ['version'], { stdio: 'ignore' });
} catch {
  console.error('OpenSSL is required. Install it, then rerun npm run setup:https.');
  process.exit(1);
}
mkdirSync(directory, { recursive: true, mode: 0o700 });
const openssl = (args) => execFileSync('openssl', args, { cwd: directory, stdio: 'pipe' });

// Reuse the CA so regenerating the server certificate does not require phone trust again.
if (existsSync(`${directory}/rootCA.pem`) !== existsSync(`${directory}/rootCA-key.pem`)) {
  throw new Error('Incomplete local CA. Restore the matching certificate/key before continuing.');
}
if (!existsSync(`${directory}/rootCA.pem`)) {
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650',
    '-keyout', 'rootCA-key.pem', '-out', 'rootCA.pem', '-subj', '/CN=DietNow Local Development CA',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
  chmodSync(`${directory}/rootCA-key.pem`, 0o600);
}

writeFileSync(`${directory}/server.ext`, [
  'basicConstraints=critical,CA:FALSE',
  'keyUsage=critical,digitalSignature,keyEncipherment',
  'extendedKeyUsage=serverAuth',
  `subjectAltName=DNS:localhost,${addresses.map((address) => `IP:${address}`).join(',')}`,
  '',
].join('\n'));
openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server-key.pem',
  '-out', 'server.csr', '-subj', '/CN=localhost']);
chmodSync(`${directory}/server-key.pem`, 0o600);
openssl(['x509', '-req', '-in', 'server.csr', '-CA', 'rootCA.pem', '-CAkey', 'rootCA-key.pem',
  '-CAcreateserial', '-out', 'server.pem', '-days', '365', '-sha256', '-extfile', 'server.ext']);
// DER .crt is suitable for importing on phones. This file contains no private key.
openssl(['x509', '-in', 'rootCA.pem', '-outform', 'DER', '-out', 'dietnow-local-ca.crt']);

console.log(`Certificates ready in ${directory}`);
console.log('Transfer only dietnow-local-ca.crt to your phone and trust it as a CA (see README).');
console.log('Keep both *-key.pem files private; do not transfer them to your phone.');
console.log('Live development: npm run dev:https');
console.log('Install/offline testing: npm run build, then npm run preview:https');
for (const address of addresses.filter((address) => address !== '127.0.0.1')) {
  console.log(`Phone URL: https://${address}:5173 (dev) or https://${address}:4173 (preview)`);
}
