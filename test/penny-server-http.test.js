const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const {
  beginEventStream,
  safeReadBody,
  sendEventStream,
  sendJson,
} = require('../lib/penny-server-http');

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

test('sendJson writes json response headers and body', () => {
  const res = {
    statusCode: 0,
    headers: null,
    body: null,
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };

  sendJson(res, 201, { ok: true });

  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.headers, { 'Content-Type': 'application/json; charset=utf-8' });
  assert.match(res.body, /"ok": true/);
});

test('safeReadBody resolves a bounded request body', async () => {
  const req = new EventEmitter();
  req.destroy = () => {};

  const promise = safeReadBody(req, {
    maxBytes: 32,
    createHttpError,
    formatBytes: (value) => `${value} B`,
  });

  req.emit('data', 'hello ');
  req.emit('data', 'penny');
  req.emit('end');

  await assert.doesNotReject(promise);
  await assert.strictEqual(await promise, 'hello penny');
});

test('safeReadBody rejects once the request body exceeds the cap', async () => {
  const req = new EventEmitter();
  req.destroy = () => {};

  const promise = safeReadBody(req, {
    maxBytes: 4,
    createHttpError,
    formatBytes: (value) => `${value} B`,
  });

  req.emit('data', 'hello');

  await assert.rejects(promise, /Request body too large/);
});

test('SSE helpers write a proper event stream frame', () => {
  const res = {
    statusCode: 0,
    headers: null,
    flushed: false,
    writes: [],
    writableEnded: false,
    destroyed: false,
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    flushHeaders() {
      this.flushed = true;
    },
    write(chunk) {
      this.writes.push(chunk);
    },
  };

  beginEventStream(res);
  sendEventStream(res, 'done', { ok: true });

  assert.equal(res.statusCode, 200);
  assert.equal(res.flushed, true);
  assert.equal(res.headers['Content-Type'], 'text/event-stream; charset=utf-8');
  assert.match(res.writes.join(''), /event: done/);
  assert.match(res.writes.join(''), /data: {"ok":true}/);
});

test('an error while reading the stream is reported even when the end arrives in the same packet', async () => {
  const frames = 'event: message.delta\ndata: {"content":"a"}\n\nevent: stream.reset\ndata: {}\n\nevent: done\ndata: {}\n\n';
  const server = require('node:net').createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', () => socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: ${frames.length}\r\nConnection: close\r\n\r\n${frames}`));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const seen = [];
  try {
    await assert.rejects(require('../lib/penny-server-http').postJsonSse(`http://127.0.0.1:${server.address().port}/`, {
      body: {},
      onEvent({ event }) {
        seen.push(event);
        if (event === 'stream.reset') throw new Error('cannot be shown');
      },
    }), /cannot be shown/);
    assert.deepEqual(seen, ['message.delta', 'stream.reset'], 'nothing is handed on after the error');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
