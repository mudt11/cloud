const { generateKeyPairSync, randomBytes } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');

const secretsDirectory = '/home/node/.minibank';
const secretsPath = `${secretsDirectory}/local-keys.json`;
mkdirSync(secretsDirectory, { recursive: true, mode: 0o700 });

if (!existsSync(secretsPath)) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const secrets = {
    jwtPrivateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }),
    identityHmacKey: randomBytes(32).toString('hex'),
  };
  writeFileSync(secretsPath, JSON.stringify(secrets), { flag: 'wx', mode: 0o600 });
}

const secrets = JSON.parse(readFileSync(secretsPath, 'utf8'));
process.env.JWT_PRIVATE_KEY ||= secrets.jwtPrivateKey;
process.env.USER_IDENTITY_HMAC_KEY ||= secrets.identityHmacKey;

require('/app/dist/src/main.js');
