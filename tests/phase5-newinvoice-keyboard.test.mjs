import assert from "node:assert/strict";
import { mountAppProvider } from "./helpers/app-context-harness.mjs";
import { buildPagesBundle, collect, textOf } from "./helpers/page-harness.mjs";
let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); console.log("  ✓", name); passed++; } catch (e) { console.log("  ✗", name); console.log("     ", e && e.message ? e.message : e); failed++; } }
const PRODUCT = { id: "p1", name: "صنف ألف", tradeName: "", activeIngredient: "", concentration: "", company: "", unit: "عبوة", purchasePrice: 100, salePrice: 160, minStock: 5, currentStock: 40, category: "insecticide", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
const CUSTOMER = { id: "c1", name: "أحمد", phone: "01000000000", address: "", region: "", notes: "", status: "active", openingBalance: 0, createdAt: "2026-01-01", updatedAt: "2026-01-01" };
const bundlePath = await buildPagesBundle(["NewInvoice"]);
const mounted = await mountAppProvider({ bundlePath, dbSave: async () => ({ success: true }), initialData: { customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: { name: "المحل", phone: "", address: "", currency: "ج.م", profitPassword: "" }, license: { activated: true, type: "permanent", machineId: "AAAA" }, auditLogs: [], trialStart: "2026-01-01" } });
const { mod, stub } = mounted;
const render = () => { stub.__beginRender("page:NewInvoice"); return mod.NewInvoicePage({}); };
function qtyField(tree) { return collect(tree).find(n => n.props && n.props.placeholder === "عدد العبوات"); }
function search(tree) { return collect(tree).find(n => n.props && n.props.placeholder === "ابحث عن اسم الصنف..."); }
async function pickAndType(qtyText) {
  stub.__resetHooks();
  let tree = render();
  search(tree).props.onPick("p1", "صنف ألف");
  tree = render();
  const q = qtyField(tree);
  q.props.onRawText(qtyText); q.props.onChange(Number(qtyText));
  return render();
}
await test("خانة العدد بتقبل Enter وتضيف السطر", async () => {
  const tree = await pickAndType("3");
  const q = qtyField(tree);
  assert.equal(typeof q.props.onKeyDown, "function", "خانة العدد مالهاش onKeyDown — مفيش كيبورد");
  let prevented = false;
  q.props.onKeyDown({ key: "Enter", preventDefault() { prevented = true; } });
  assert.ok(prevented, "Enter ما اتمنعش");
  await mounted.settle(30);
  const after = render();
  const rows = collect(after).filter(n => n.type === "tr");
  assert.ok(rows.some(r => textOf(r).includes("صنف ألف")), "السطر ما اتضافش بـEnter: " + textOf(after).slice(0, 200));
});
await test("Escape بيفرّغ السطر الحالي", async () => {
  const tree = await pickAndType("2");
  qtyField(tree).props.onKeyDown({ key: "Escape", preventDefault() {} });
  await mounted.settle(30);
  assert.equal(search(render()).props.display, "", "البحث ما اتفضّاش بـEscape");
});
await test("ضابط: زرار «إضافة صنف» لسه شغال", async () => {
  const tree = await pickAndType("1");
  const btn = collect(tree).find(n => n.type === "button" && textOf(n).includes("إضافة صنف"));
  assert.ok(btn, "الزرار مش موجود");
  await btn.props.onClick();
  await mounted.settle(30);
  const rows = collect(render()).filter(n => n.type === "tr");
  assert.ok(rows.some(r => textOf(r).includes("صنف ألف")), "الزرار ما ضافش السطر");
});
console.log(`\n${failed === 0 ? "ناجح" : "فاشل"}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
