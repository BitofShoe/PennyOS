'use strict';

// Lists folders on this PC so the user can click their way to one instead of
// pasting a path. Names only: no files, no contents.

const nodeFs = require('node:fs');
const nodeOs = require('node:os');
const nodePath = require('node:path');

const MOST_FOLDERS = 400;

function createFolderRoutes({ sendJson, fs = nodeFs, os = nodeOs, path = nodePath, platform = process.platform }) {
  const isFolder = async (target) => {
    try { return (await fs.promises.stat(target)).isDirectory(); } catch { return false; }
  };

  async function startingPlaces() {
    const home = os.homedir();
    const places = [
      ...['Documents', 'Desktop', 'Downloads'].flatMap((name) => [
        { name, path: path.join(home, name) },
        { name: `${name} (OneDrive)`, path: path.join(home, 'OneDrive', name) },
      ]),
      { name: 'Home', path: home },
      ...(platform === 'win32' ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => ({ name: `${letter}: drive`, path: `${letter}:\\` })) : [{ name: 'Computer', path: '/' }]),
    ];
    const found = await Promise.all(places.map((place) => isFolder(place.path)));
    return places.filter((_, index) => found[index]);
  }

  async function list(folder) {
    const names = [];
    for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) {
      if (/^[.$]/.test(entry.name) || entry.name === 'node_modules' || entry.name === 'System Volume Information') continue;
      if (entry.isDirectory() || (entry.isSymbolicLink() && await isFolder(path.join(folder, entry.name)))) names.push(entry.name);
    }
    names.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base', numeric: true }));
    return names;
  }

  return async function handleFolderRoute({ req, res, url }) {
    if (url.pathname !== '/api/penny/folders' || req.method !== 'GET') return false;
    const asked = String(url.searchParams.get('path') || '').trim().replace(/^"|"$/g, '');
    try {
      if (!asked) {
        sendJson(res, 200, { ok: true, path: '', parent: null, folders: await startingPlaces() });
        return true;
      }
      // Network addresses are refused: opening one can send Windows sign-in details to it.
      if (!path.isAbsolute(asked) || /^[\\/]{2}/.test(asked)) {
        sendJson(res, 400, { ok: false, error: 'Use a full folder path on this PC, like C:\\Projects.' });
        return true;
      }
      const folder = path.resolve(asked);
      const names = await list(folder);
      const parent = path.dirname(folder);
      sendJson(res, 200, {
        ok: true, path: folder, parent: parent === folder ? '' : parent,
        folders: names.slice(0, MOST_FOLDERS).map((name) => ({ name, path: path.join(folder, name) })),
        more: Math.max(0, names.length - MOST_FOLDERS),
      });
    } catch (error) {
      const message = error?.code === 'ENOENT' ? 'That folder is not there.'
        : error?.code === 'ENOTDIR' ? 'That is a file, not a folder.'
          : ['EPERM', 'EACCES'].includes(error?.code) ? 'Windows does not allow opening that folder.' : 'That folder could not be opened.';
      sendJson(res, 400, { ok: false, error: message });
    }
    return true;
  };
}

module.exports = { createFolderRoutes };
