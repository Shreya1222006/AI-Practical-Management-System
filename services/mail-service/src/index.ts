import dotenv from 'dotenv';
import { createServer } from 'http';
import path from 'path';
import { startMailConsumer } from './consumer';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const port = Number(process.env.PORT_MAIL_SERVICE || process.env.PORT || 5001);
let consumerStarted = false;

createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(consumerStarted ? 200 : 503, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ status: consumerStarted ? 'ok' : 'starting' }));
    return;
  }
  response.writeHead(404);
  response.end();
}).listen(port, () => console.log(`mail-service health endpoint listening on ${port}`));

startMailConsumer((ready) => { consumerStarted = ready; })
  .catch((error) => {
    console.error('Mail service failed to start:', error);
    process.exit(1);
  });