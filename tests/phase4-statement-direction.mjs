import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';

const [{ text }] = buildSync({
  stdin: { contents: 'export { statementDirectionLabel } from "./src/lib/accounting"; export { buildRepresentativeStatement } from "./src/lib/representativeStatement"; ', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' },
}).outputFiles;
const { statementDirectionLabel, buildRepresentativeStatement } = await import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));
const representative = { id: 'r1', name: 'حسن' };
const repOwes = /المستحق للمحل على المندوب/;
const shopOwes = /المستحق للمندوب على المحل/;
const data = (receiptValue, paid, unknown = false) => ({
  products: [{ id: 'p1', name: 'صنف' }],
  stockReceipts: [{ id: 's1', representativeId: 'r1', date: '2026-12-02', totalValue: unknown ? null : receiptValue,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitCost: unknown ? null : receiptValue, costUnknown: unknown }] }],
  payments: [{ id: 'pmt', representativeId: 'r1', date: '2026-12-03', amount: paid }], representativeReturns: [],
});
for (const [receipt, paid, correct, incorrect] of [[1000, 400, shopOwes, repOwes], [400, 1000, repOwes, shopOwes]]) {
  test(`receipt ${receipt}, payment ${paid}: statement and paper agree on creditor`, () => {
    const s = buildRepresentativeStatement(representative, data(receipt, paid), '', '');
    assert.equal(s.balance, receipt - paid);
    for (const label of [s.verdictText, statementDirectionLabel(s.balance, representative.name, s.unknownRows)]) {
      assert.match(label, correct);
      assert.doesNotMatch(label, incorrect);
    }
  });
}
test('zero is settled; unknown data takes precedence over the sign', () => {
  const settled = buildRepresentativeStatement(representative, data(500, 500), '', '');
  assert.match(settled.verdictText, /مسد/);
  assert.equal(settled.balance, 0);
  const unknown = buildRepresentativeStatement(representative, data(500, 300, true), '', '');
  assert.equal(unknown.unknownRows, 1);
  assert.match(unknown.verdictText, /مش محسوم/);
  assert.match(statementDirectionLabel(unknown.balance, representative.name, unknown.unknownRows), /مش محسوم/);
});
