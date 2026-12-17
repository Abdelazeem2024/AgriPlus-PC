import assert from "node:assert/strict";
import { mountAppProvider } from "./helpers/app-context-harness.mjs";
import { buildPagesBundle, collect, textOf } from "./helpers/page-harness.mjs";
let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); console.log("  ✓", name); passed++; } catch (e) { console.log("  ✗", name); console.log("     ", e && e.message ? e.message : e); failed++; } }
const C = { id: "c1", name: "أحمد", phone: "01000000000", address: "", region: "", notes: "", status: "active", openingBalance: 0, createdAt: "2026-01-01", updatedAt: "2026-01-01" };
const bundlePath = await buildPagesBundle(["Customers"]);
const mounted = await mountAppProvider({ bundlePath, dbSave: async () => ({ success: true }), initialData: { customers: [C], representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: { name: "المحل", phone: "", address: "", currency: "ج.م", profitPassword: "" }, license: { activated: true, type: "permanent", machineId: "AAAA" }, auditLogs: [], trialStart: "2026-01-01" } });
const { mod, stub, confirms } = mounted;
const render = () => { stub.__beginRender("page:Customers"); return mod.CustomersPage({}); };
async function add(name, phone) {
  confirms.length = 0;
  if (globalThis.__DIALOGS__) { globalThis.__DIALOGS__.confirms.length = 0; globalThis.__DIALOGS__.alerts.length = 0; }
  stub.__resetHooks();
  let t = render();
  collect(t).find(n => n.type === "button" && textOf(n).includes("إضافة عميل")).props.onClick();
  t = render();
  collect(t).find(n => n.type === "input" && String(n.props.placeholder || "").includes("اسم العميل")).props.onChange({ target: { value: name } });
  t = render();
  const ph = collect(t).find(n => n.type === "input" && String(n.props.placeholder || "").includes("رقم الهاتف"));
  if (ph) { ph.props.onChange({ target: { value: phone } }); t = render(); }
  await collect(t).find(n => n.type === "form").props.onSubmit({ preventDefault() {} });
  await mounted.settle(40);
  if (globalThis.__DIALOGS__ && globalThis.__DIALOGS__.confirms.length) confirms.push(...globalThis.__DIALOGS__.confirms);
}
await test("نفس الاسم ⇒ سؤال قبل الحفظ", async () => {
  await add("أحمد", "01099999999");
  assert.match(confirms.join(" | "), /أحمد/, "مفيش سؤال: «" + confirms.join(" | ") + "»");
});
await test("نفس رقم الهاتف ⇒ سؤال", async () => {
  await add("اسم مختلف", "01000000000");
  assert.match(confirms.join(" | "), /نفس/, "مفيش سؤال على الهاتف: «" + confirms.join(" | ") + "»");
});
await test("ضابط: عميل جديد ⇒ مفيش سؤال", async () => {
  await add("سعيد", "01111111111");
  assert.equal(confirms.length, 0, "بيسأل على عميل جديد: «" + confirms.join(" | ") + "»");
});
console.log(`\n${failed === 0 ? "ناجح" : "فاشل"}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
