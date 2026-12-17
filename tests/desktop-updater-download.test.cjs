'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const { downloadInstaller, fetchManifest } = require('../electron/updates/feed.cjs');
const fileUrl = 'https://github.com/Abdelazeem2024/Agri-plus-updates-/releases/download/fixture/AgriPlus-Setup-x64.exe';
const good = 'https://release-assets.githubusercontent.com/fixture';
const original = https.get;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-test-transfer-'));
const out = path.join(temp, 'update.exe');
let routes, connected;
https.get = (url, _options, cb) => {
  connected.push(url.href);
  const [statusCode, headers, content] = routes.shift();
  const stream = Readable.from(content);
  Object.assign(stream, { statusCode, headers, setTimeout() {} });
  queueMicrotask(() => cb(stream));
  return new EventEmitter();
};
(async () => {
  try {
    routes = [[302, { location: good }, []], [200, { 'content-length': '5' }, [Buffer.from('ab'), Buffer.from('cde')]]];
    connected = [];
    const percentages = [];
    await downloadInstaller({ url: fileUrl, size: 5 }, out, percent => percentages.push(percent));
    assert.deepEqual(connected, [fileUrl, good]);
    assert.deepEqual(percentages, [40, 100]);
    assert.equal(fs.readFileSync(out, 'utf8'), 'abcde');
    fs.unlinkSync(out);
    connected = [];
    routes = [[302, { location: 'https://example.invalid/fixture.bin' }, []]];
    await assert.rejects(downloadInstaller({ url: fileUrl, size: 5 }, out, () => {}), /UNTRUSTED_REDIRECT/);
    assert.deepEqual(connected, [fileUrl]);
    assert.equal(fs.existsSync(out), false);
    routes = [[302, { location: 'http://github.com/fixture.bin' }, []]];
    await assert.rejects(fetchManifest(), /UNTRUSTED_REDIRECT/);
    routes = [[200, { 'content-length': '6' }, [Buffer.from('abcdef')]]];
    await assert.rejects(downloadInstaller({ url: fileUrl, size: 5 }, out, () => {}), /INSTALLER_SIZE/);
    assert.equal(fs.existsSync(out), false);
    routes = [[200, {}, [Buffer.from('abc')]]];
    await assert.rejects(downloadInstaller({ url: fileUrl, size: 5 }, out, () => {}), /INSTALLER_SIZE/);
    console.log('PASS: HTTPS redirect allowlist on installer and manifest, byte bounds and progress. HTTP transport mocked.');
  } finally { https.get = original; fs.rmSync(temp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
