import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sign } from 'node:crypto';

const credentialsFile = join(process.cwd(), '.dashboard-data', 'google-credentials.json');
export const getCredentialsPath = () => process.env.GOOGLE_APPLICATION_CREDENTIALS || (existsSync(credentialsFile) ? credentialsFile : null);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
export async function getGoogleAccessToken(scope = 'https://www.googleapis.com/auth/spreadsheets.readonly') {
  const credentialsPath = getCredentialsPath();
  if (!credentialsPath) {
    // Cloud Run supplies short lived tokens for its runtime service account.
    const metadata = await fetch(`http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token?scopes=${encodeURIComponent(scope)}`, {
      headers: { 'Metadata-Flavor': 'Google' },
    });
    if (!metadata.ok) throw new Error('Google 서비스 계정 인증을 확인해 주세요.');
    const result = await metadata.json();
    if (!result.access_token) throw new Error('Google 서비스 계정 토큰을 받지 못했습니다.');
    return result.access_token;
  }

  const credentials = JSON.parse(readFileSync(credentialsPath, 'utf8'));
  const issuedAt = Math.floor(Date.now() / 1000);
  const unsignedToken = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: credentials.client_email,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    iat: issuedAt,
    exp: issuedAt + 3600,
  })}`;
  const signature = sign('RSA-SHA256', Buffer.from(unsignedToken), credentials.private_key).toString('base64url');
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsignedToken}.${signature}`,
    }),
  });
  const tokenResult = await tokenResponse.json();
  if (!tokenResponse.ok) throw new Error(`Google OAuth 인증 실패 (${tokenResponse.status})`);
  return tokenResult.access_token;
}
