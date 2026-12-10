'use strict';

// The API's HTTP entry point: a plain Node server, so that no framework reads or parses a request
// body before the router applies its byte limit (`api/src/protection/body.js`).
const http = require('node:http');
const log = require('./log');

class ApiRequest extends http.IncomingMessage {
  get path() {
    const url = this.url || '/';
    const query = url.indexOf('?');
    return query < 0 ? url : url.slice(0, query);
  }
}

function writeBody(res, text, type) {
  if (text === '' || res.statusCode === 204 || res.statusCode === 304) {
    res.end();
    return res;
  }
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', Buffer.byteLength(text));
  res.end(text);
  return res;
}

// The small part of the Express response API that the router and handlers use. `json` and `send`
// do not call each other, so a wrapper of either one (the development capture) sees each body once.
class ApiResponse extends http.ServerResponse {
  status(code) {
    this.statusCode = code;
    return this;
  }
  json(value) {
    return writeBody(this, JSON.stringify(value), 'application/json; charset=utf-8');
  }
  send(text = '') {
    return writeBody(this, String(text), 'text/plain; charset=utf-8');
  }
}

function createServer(handler) {
  return http.createServer({ IncomingMessage: ApiRequest, ServerResponse: ApiResponse }, (req, res) => {
    Promise.resolve().then(() => handler(req, res)).catch((error) => {
      // The router answers its own failures; this covers a programming error that escapes it.
      log.error({ event: 'unhandled_error' }, { error });
      if (!res.headersSent && !res.destroyed) {
        res.setHeader('Connection', 'close');
        res.status(500).json({ error: 'Generation could not complete.', code: 'INTERNAL' });
      } else {
        res.destroy();
      }
    });
  });
}

// Cloud Run sends SIGTERM before it stops an instance: stop accepting requests and let those in
// flight, and their settlements, finish within the shutdown grace period.
function start(handler, port = process.env.PORT || 8080) {
  const server = createServer(handler);
  server.listen(Number(port), () => {
    if (process.env.NODE_ENV !== 'production') console.log(`API listening on http://localhost:${server.address().port}/`);
  });
  process.once('SIGTERM', () => server.close());
  return server;
}

module.exports = { createServer, start };

if (require.main === module) start(require('./index').translate);
