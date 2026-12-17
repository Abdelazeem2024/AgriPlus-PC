/**
 * بديل مصغّر لـ React يُستخدم فقط داخل الاختبارات (Node) لتركيب AppProvider
 * وتشغيل منطق الحفظ والتراجع الحقيقي دون متصفح. لا يُحزَّم في التطبيق.
 */
'use strict';

let hooks = [];
let scopeHooks = new Map();
let currentScope = 'default';
let cursor = 0;
let pendingEffects = [];
let scheduler = null;

function createContext(defaultValue) {
  const ctx = { _default: defaultValue, _value: defaultValue };
  ctx.Provider = { __isProvider: true, __ctx: ctx };
  ctx.Consumer = { __isConsumer: true, __ctx: ctx };
  return ctx;
}

function useContext(ctx) {
  return ctx._value;
}

function useState(initial) {
  const i = cursor++;
  // AG-P2-D3c: حالة المكوّن تخصّه هو، لا المكوّن الذي يُرسم الآن. كانت `hooks` تُقرأ وقت النداء،
  // فنداء `set` من داخل متابعة غير متزامنة (بعد رسم شاشة أخرى) كان يكتب في مصفوفة تلك الشاشة —
  // فيبقى المزوّد على بياناته القديمة وتُفسد حالة الشاشة. مثل React: كل حالة تعود لمصفوفتها.
  const arr = hooks;
  if (!(i in arr)) arr[i] = typeof initial === 'function' ? initial() : initial;
  const set = (v) => {
    const next = typeof v === 'function' ? v(arr[i]) : v;
    if (Object.is(next, arr[i])) return;
    arr[i] = next;
    if (scheduler) scheduler();
  };
  return [arr[i], set];
}

function useRef(initial) {
  const i = cursor++;
  const arr = hooks;
  if (!(i in arr)) arr[i] = { current: initial };
  return arr[i];
}

function useCallback(fn) {
  cursor++;
  return fn;
}

function useMemo(fn) {
  const i = cursor++;
  const arr = hooks;
  if (!(i in arr)) arr[i] = fn();
  return arr[i];
}

function useEffect(fn) {
  const i = cursor++;
  if (!(i in hooks)) {
    hooks[i] = true;
    pendingEffects.push(fn);
  }
}

function useLayoutEffect(fn) {
  useEffect(fn);
}

let lastProviderValue = null;

function createElement(type, props, ...children) {
  if (type && type.__isProvider) {
    type.__ctx._value = props ? props.value : undefined;
    lastProviderValue = props ? props.value : undefined;
    return { __provider: true, children };
  }
  return { type, props, children };
}

const Fragment = Symbol('Fragment');

/**
 * ٤٤ (١٢ ديسمبر): الصفحات اللي بتستدعي مكوّناً `lazy` (زي `StockReceipts` ⇒ `OpeningInventoryModal`)
 * كانت بتوقع الهارنس عند التحميل — البديل مكانش فيه `lazy`. المكوّن الكسول ما بيترسمش في الحارس
 * (الشاشة المنبثقة مش موضوع القياس)، والحاوية بترسم أبناءها زي ما هي.
 */
const lazy = () => () => null;
const Suspense = ({ children }) => children;

module.exports = {
  lazy,
  Suspense,
  createContext,
  useContext,
  useState,
  useRef,
  useCallback,
  useMemo,
  useEffect,
  useLayoutEffect,
  createElement,
  Fragment,
  // أدوات الحزمة الاختبارية
  // نطاق لكل مكوّن: حالة الشاشة وحالة المزوّد لا تتشاركان نفس مصفوفة الـ hooks
  __beginRender(scope) {
    const name = scope || 'default';
    if (name !== currentScope) {
      currentScope = name;
      hooks = scopeHooks.get(name) || [];
      scopeHooks.set(name, hooks);
    }
    cursor = 0;
    pendingEffects = [];
  },
  __scopes() {
    return scopeHooks;
  },
  __takeEffects() {
    const e = pendingEffects;
    pendingEffects = [];
    return e;
  },
  __resetHooks() {
    hooks = [];
    scopeHooks = new Map([['default', hooks]]);
    currentScope = 'default';
    cursor = 0;
    pendingEffects = [];
  },
  __setScheduler(fn) {
    scheduler = fn;
  },
  __lastProviderValue() {
    return lastProviderValue;
  },
  // تُستخدم من محوّل jsx التلقائي في الاختبارات: نفس ما يفعله createElement للمزوّد
  __noteProviderValue(v) {
    lastProviderValue = v;
  }
};
module.exports.default = module.exports;
