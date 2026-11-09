import 'dotenv/config';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const lifecycle = process.env.npm_lifecycle_event;
const mode =
  lifecycle === 'dev:http'
    ? 'http'
    : lifecycle === 'dev:web'
      ? 'web'
      : 'all';

if (mode === 'http') {
  delete process.env.WEB_HTTPS_PORT;
  delete process.env.WEB_HTTPS_CERT_FILE;
  delete process.env.WEB_HTTPS_KEY_FILE;
} else {
  const localAppData =
    process.env.LOCALAPPDATA ??
    (process.platform === 'win32'
      ? join(homedir(), 'AppData', 'Local')
      : join(homedir(), '.local', 'share'));
  const certificateDirectory = join(
    localAppData,
    'AgriOpportunity',
    'certs',
  );
  const certificateFile =
    process.env.WEB_HTTPS_CERT_FILE ??
    join(certificateDirectory, 'localhost.pem');
  const keyFile =
    process.env.WEB_HTTPS_KEY_FILE ??
    join(certificateDirectory, 'localhost-key.pem');

  if (!existsSync(certificateFile) || !existsSync(keyFile)) {
    throw new Error(
      `The local HTTPS certificate and key are required for npm run ${mode === 'web' ? 'dev:web' : 'dev'}. Expected files under ${certificateDirectory}.`,
    );
  }

  process.env.PORT ??= '3000';
  process.env.WEB_HTTPS_PORT ??= '3443';
  process.env.WEB_HTTPS_CERT_FILE = certificateFile;
  process.env.WEB_HTTPS_KEY_FILE = keyFile;
  process.env.WEB_ORIGIN ??= 'https://localhost:8082';
  process.env.WEB_ADDITIONAL_ORIGINS ??= 'https://localhost:8085';
  process.env.WEB_COOKIE_SAME_SITE ??= 'lax';
}

if (mode === 'web') {
  await import('./web-server.js');
} else {
  await import('./server.js');
}
