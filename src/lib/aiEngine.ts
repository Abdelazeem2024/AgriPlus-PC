/**
 * الواجهة الموحّدة لمحرك المساعد الذكي المحلي — Agri Plus AI Engine
 * ================================================================
 * - متوافقة تماماً مع الدالة السابقة `understandAndExecute(rawText, data)`
 * - توفر الواجهة المتقدمة `understandAndExecuteWithContext` و`understandAndExecuteAsync`
 * - تحفظ كلمة مرور الأرباح وتمنع اختلاق أي رقم أو معلومة غير مسجلة.
 */
import type { AppData } from '../db/storage';
import { normalizeArabic } from './utils';
import { deepNormalizeArabic } from './ai/arabicNormalizer';
import { createEmptyConversationState } from './ai/contextManager';
import {
  runAssistantQueryAsync,
  runAssistantQuerySync,
  type AIExecutionOptions
} from './ai/queryExecutor';
import type {
  AIActionLink,
  AIQuickReply,
  AIResult,
  AISubResult,
  ConversationState,
  DateRange,
  IntentType
} from './ai/types';

export {
  normalizeArabic,
  deepNormalizeArabic,
  createEmptyConversationState
};

export type {
  AIActionLink,
  AIExecutionOptions,
  AIQuickReply,
  AIResult,
  AISubResult,
  ConversationState,
  DateRange,
  IntentType
};

export function understandAndExecute(
  rawText: string,
  data: AppData,
  options: AIExecutionOptions = {}
): AIResult {
  return runAssistantQuerySync(rawText, data, options).result;
}

export function understandAndExecuteWithContext(
  rawText: string,
  data: AppData,
  state: ConversationState,
  options: Omit<AIExecutionOptions, 'state'> = {}
): { result: AIResult; nextState: ConversationState } {
  return runAssistantQuerySync(rawText, data, { ...options, state });
}

export async function understandAndExecuteAsync(
  rawText: string,
  data: AppData,
  state: ConversationState,
  options: Omit<AIExecutionOptions, 'state'> = {}
): Promise<{ result: AIResult; nextState: ConversationState }> {
  return runAssistantQueryAsync(rawText, data, { ...options, state });
}
