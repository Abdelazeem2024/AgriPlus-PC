// هيلبر: يبني بوابة الحفظ من المصدر الحقيقي (esbuild) عشان الحارس يقيس نفس اللي الشاشة بتنادي عليه.
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `gate-harness-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/invoiceSaveGate.ts'))}; export { shopCurrency } from ${JSON.stringify(path.join(ROOT, 'src/lib/utils.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
export const { invoiceSaveGate, isLargeInvoiceTotal, largeInvoiceWarningMessage, LARGE_INVOICE_WARNING_THRESHOLD, shopCurrency } = await import(out);
