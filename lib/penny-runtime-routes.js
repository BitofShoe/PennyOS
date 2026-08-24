const path = require('node:path');

const { getProtocolRequestContext, withProtocolMetadata } = require('./penny-client-protocol');
const { readRuntimeLog } = require('./penny-runtime-host');

function createPennyRuntimeRoutes({ runtimeLifecycle, runtimeLogPath = '', sendJson } = {}) {
  if (!runtimeLifecycle || typeof runtimeLifecycle.getManifest !== 'function') throw new TypeError('createPennyRuntimeRoutes requires runtimeLifecycle');
  async function handleRuntimeRoutes({ req, res, url } = {}) {
    const pathname = String(url?.pathname || '');
    if (String(req?.method || 'GET').toUpperCase() !== 'GET') return false;
    if (pathname === '/api/penny/runtime/manifest') {
      const manifest = runtimeLifecycle.getManifest();
      sendJson(res, 200, withProtocolMetadata({
        ok: true,
        runtime: manifest ? {
          schema: manifest.schema,
          protocolVersion: manifest.protocolVersion,
          productVersion: manifest.productVersion,
          bootId: manifest.bootId,
          pid: manifest.pid,
          host: manifest.host,
          port: manifest.port,
          endpoint: manifest.endpoint,
          startedAt: manifest.startedAt,
          managed: manifest.managed,
        } : null,
      }, getProtocolRequestContext(req)));
      return true;
    }
    if (pathname === '/api/penny/runtime/logs') {
      const text = runtimeLogPath ? readRuntimeLog(path.resolve(runtimeLogPath)) : '';
      sendJson(res, 200, withProtocolMetadata({
        ok: true,
        logs: {
          schema: 'penny.runtime.logs.v1',
          text,
          redacted: true,
          truncated: Buffer.byteLength(text, 'utf8') >= 64 * 1024,
        },
      }, getProtocolRequestContext(req)));
      return true;
    }
    return false;
  }
  return { handleRuntimeRoutes };
}

module.exports = { createPennyRuntimeRoutes };
