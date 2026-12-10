// Google's token endpoint for the tests: the "code" is the id_token's claims as base64url JSON, 'bad' is refused.
import http from 'node:http';

http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const p = new URLSearchParams(body);
  const ok = p.get('client_secret') === 'test-secret' && p.get('redirect_uri')?.endsWith('/api/auth/google/callback') && p.get('code') !== 'bad';
  res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(ok ? { id_token: `x.${p.get('code')}.x` } : { error: 'invalid_grant' }));
}).listen(Number(process.argv[2]));
