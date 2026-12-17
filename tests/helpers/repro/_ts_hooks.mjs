import fs from 'node:fs'; import { fileURLToPath, pathToFileURL } from 'node:url';
export async function resolve(spec, ctx, next) {
  if (spec === 'clsx' || spec === 'tailwind-merge') return { url: 'data:text/javascript,export const clsx=(...a)=>a.join(" ");export const twMerge=(s)=>s;', shortCircuit: true };
  if (spec.startsWith('.') && !/\.[a-z]+$/.test(spec) && ctx.parentURL) {
    const base = new URL(spec, ctx.parentURL);
    for (const ext of ['.ts', '.tsx']) if (fs.existsSync(fileURLToPath(base) + ext)) return { url: base.href + ext, shortCircuit: true };
  }
  return next(spec, ctx);
}
