# بيئة تشغيل الحراس — مقيسة بالسلوك

**القاعدة:** البيئة بتتحدد بالسلوك مش بتخمين من نص الملف: **شغّل بالاتنين وسجّل اللي بينجح.**
اللي بينجح بـ`node` ⇒ `node`. اللي بينجح بإلكترون بس ⇒ `electron`.

**الدرس (١١ ديسمبر):** أربعة حراس قروا «بند» وهم **فشل بيئة**
(`Module did not self-register: better_sqlite3.node`): `item36-old-fingerprint` ·
`item36-license-row-from-record` · `item36-license-row-real` · `item36-restore-license-merge`.
والهيدجستيك القديم (أي ذكر لـ`electron/`) حوّل ~٦٢ حارساً لإلكترون غلط.

## أوامر التشغيل
**node:** `cd <tree> && node tests/<file>`
**electron:** `cd <tree> && AGRI_SRC=<tree> ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/<file>`

## الجدول (مولَّد من نتائج تشغيل فعلية)
| الحارس | البيئة | الحالة |
|---|---|---|
| `tests/accounting-test.mjs` | node | مقيس |
| `tests/ai-assistant-test.mjs` | ? | غير مقيس |
| `tests/backup-restore-test.mjs` | node | مقيس |
| `tests/comprehensive-verification-test.mjs` | ? | غير مقيس |
| `tests/hardening-stages-test.mjs` | node | مقيس |
| `tests/integrity-policy-test.mjs` | node | مقيس |
| `tests/item36-activation-expiry.test.mjs` | node | مقيس |
| `tests/item36-all-types-expiry.test.mjs` | node | مقيس |
| `tests/item36-closing-test.mjs` | node | مقيس |
| `tests/item36-code-entry-always.test.mjs` | node | مقيس |
| `tests/item36-device-trial-clock.test.mjs` | node | مقيس |
| `tests/item36-i6-evidence-test.mjs` | node | مقيس |
| `tests/item36-integrity-watched.test.mjs` | node | مقيس |
| `tests/item36-license-permanent-type.test.mjs` | node | مقيس |
| `tests/item36-license-row-from-record-real.test.mjs` | electron | مقيس |
| `tests/item36-license-row-real.test.mjs` | electron | مقيس |
| `tests/item36-license-validate-handler.test.cjs` | node | مقيس |
| `tests/item36-old-fingerprint-mock.test.mjs` | electron | مقيس |
| `tests/item36-old-fingerprint-real.test.mjs` | electron | مقيس |
| `tests/item36-read-no-write.test.mjs` | node | مقيس |
| `tests/item36-reject-message.test.mjs` | node | مقيس |
| `tests/item36-restore-license-merge.test.mjs` | electron | مقيس |
| `tests/item36-trial-clock-high-water.test.mjs` | node | مقيس |
| `tests/license-signature-test.mjs` | node | مقيس |
| `tests/opening-inventory-test.mjs` | node | مقيس |
| `tests/phase1-guard-no-limit-on-replaceable-tables.test.mjs` | node | مقيس |
| `tests/phase1-item-15-discount.test.mjs` | node | مقيس |
| `tests/phase1-item-15-x18-app-save-shape.test.mjs` | node | مقيس |
| `tests/phase1-item-M09-clear-all-safety-copy.test.mjs` | node | مقيس |
| `tests/phase1-item-invoice-number-sequencing.test.mjs` | node | مقيس |
| `tests/phase1-item-notice-startup.test.mjs` | node | مقيس |
| `tests/phase1-item-refusal-wording.test.mjs` | node | مقيس |
| `tests/phase1-item-s1-restore-atomic.test.mjs` | node | مقيس |
| `tests/phase1-item-s10-clock.test.mjs` | node | مقيس |
| `tests/phase1-item-s10-trial-rewind.test.mjs` | node | مقيس |
| `tests/phase1-item-s11-disk-full.test.mjs` | node | مقيس |
| `tests/phase1-item-s12-export-fsync.test.mjs` | node | مقيس |
| `tests/phase1-item-s13-second-profile.test.mjs` | node | مقيس |
| `tests/phase1-item-s17-localstorage-mirror.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-archive-512mb-cap.test.mjs` | ? | غير مقيس |
| `tests/phase1-item-s2-archive-ceiling.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-archive-disk-cap.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-create-disk-full.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-create-ledger-and-cap.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-decrypt-stream.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-destructive-save-gate.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-empty-payload-guard.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-inflate-from-file.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-open-guard.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-open-lazy-items.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-open-reports-numbers.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-open-safe-mode.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-open-wall-warning.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-recovery-entry.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-restore-encrypted-stream.test.mjs` | ? | غير مقيس |
| `tests/phase1-item-s2-restore-memory-precheck.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-restore-streamed-rss.test.mjs` | ? | غير مقيس |
| `tests/phase1-item-s2-rss-instrument.test.mjs` | ? | غير مقيس |
| `tests/phase1-item-s2-safe-mode-write-lock.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-save-during-restore.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-staging-cleanup.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-streamed-inflate.test.mjs` | ? | غير مقيس |
| `tests/phase1-item-s2-streamed-shop-message.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-verify-streaming.test.mjs` | ? | غير مقيس |
| `tests/phase1-item-s2-wide-delete-confirm.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-zip64-shop-message.test.mjs` | node | مقيس |
| `tests/phase1-item-s2-zipdir-from-file.test.mjs` | node | مقيس |
| `tests/phase1-item-s3-lone-db-copy.test.mjs` | node | مقيس |
| `tests/phase1-item-s8-backup-unavailable.test.mjs` | node | مقيس |
| `tests/phase1-item-s8b-autobackup-no-silent-folder.test.mjs` | node | مقيس |
| `tests/phase1-item-screen-agpbackup-row.test.mjs` | node | مقيس |
| `tests/phase1-item11-a2-restore-comparison.test.mjs` | node | مقيس |
| `tests/phase1-item11-json-import-absent-tables-test.mjs` | node | مقيس |
| `tests/phase1-item12-arabic-count-phrase.test.mjs` | node | مقيس |
| `tests/phase1-item12-delta-path-test.mjs` | node | مقيس |
| `tests/phase1-item12-duplicate-number-standing-marker.test.mjs` | node | مقيس |
| `tests/phase1-item12-refusal-test.mjs` | node | مقيس |
| `tests/phase1-item12h-lockout-and-damaged-row.test.mjs` | node | مقيس |
| `tests/phase1-item12h-number-collision.test.mjs` | node | مقيس |
| `tests/phase1-item13-forms-wait-for-save.test.mjs` | node | مقيس |
| `tests/phase1-item13-rollback-and-audit-test.mjs` | node | مقيس |
| `tests/phase1-item13-save-awaits-db-test.mjs` | node | مقيس |
| `tests/phase1-item13b-phantom-cache-test.mjs` | node | مقيس |
| `tests/phase1-item15-damaged-json-cell-test.mjs` | node | مقيس |
| `tests/phase1-item15-notice-sentences.test.mjs` | node | مقيس |
| `tests/phase1-item15-total-and-refusal-naming.test.mjs` | node | مقيس |
| `tests/phase1-item15-unchanged-invoice-keeps-total.test.mjs` | node | مقيس |
| `tests/phase1-item18-wal-fold-before-restore.test.mjs` | ? | غير مقيس |
| `tests/phase1-item2-audit-line-from-stored.test.mjs` | node | مقيس |
| `tests/phase1-item3-stored-total-warning.test.mjs` | node | مقيس |
| `tests/phase1-item38-movements-export-complete.test.mjs` | node | مقيس |
| `tests/phase1-restore-disclosure.test.mjs` | node | مقيس |
| `tests/phase2-02-cleanup-tool.test.mjs` | node | مقيس |
| `tests/phase2-02-empty-field-not-zero.test.mjs` | node | مقيس |
| `tests/phase2-06-deleted-receipt-price.test.mjs` | node | مقيس |
| `tests/phase2-A-stock-receipt-guard.test.mjs` | node | مقيس |
| `tests/phase2-B-arabic-decimal-import.test.mjs` | node | مقيس |
| `tests/phase2-C-damaged-items-preserved.test.mjs` | node | مقيس |
| `tests/phase2-D-discount-share.test.mjs` | node | مقيس |
| `tests/phase2-D-return-discount-app.test.mjs` | node | مقيس |
| `tests/phase2-D3c-dashboard-mark.test.mjs` | node | مقيس |
| `tests/phase2-D3c-rate-not-rounded.test.mjs` | node | مقيس |
| `tests/phase2-E-money-mark-stored.test.mjs` | node | مقيس |
| `tests/phase2-E-text-price-paths.test.mjs` | node | مقيس |
| `tests/phase2-F-audit-and-delete-lines.test.mjs` | node | مقيس |
| `tests/phase2-F-why-balance.test.mjs` | node | مقيس |
| `tests/phase2-M4-unknown-cost-profit.test.mjs` | node | مقيس |
| `tests/phase2-M88-product-customer-profit-rule.test.mjs` | node | مقيس |
| `tests/phase2-N1-M19-save-writes.test.mjs` | node | مقيس |
| `tests/phase2-N1-close-flush-keeps-last-change.test.mjs` | node | مقيس |
| `tests/phase2-N2-unsaved-marker.test.mjs` | node | مقيس |
| `tests/phase2-cost-sheet.test.mjs` | node | مقيس |
| `tests/phase2-customer-delete-balance.test.mjs` | node | مقيس |
| `tests/phase2-d3-rounding-boundary.test.mjs` | node | مقيس |
| `tests/phase2-d3b-opening-inventory-money.test.mjs` | node | مقيس |
| `tests/phase2-d3b-save-never-vetoes.test.mjs` | node | مقيس |
| `tests/phase2-item4-db-boundary.test.mjs` | node | مقيس |
| `tests/phase2-item4-text-amounts.test.mjs` | node | مقيس |
| `tests/phase2-layer-cost-unknown.test.mjs` | node | مقيس |
| `tests/phase2-reassign-opening-lines.test.mjs` | node | مقيس |
| `tests/phase2-restore-representative.test.mjs` | node | مقيس |
| `tests/phase2-unreadable-load-keeps-text.test.mjs` | node | مقيس |
| `tests/phase2-unreadable-write-keeps-text.test.mjs` | node | مقيس |
| `tests/phase3-silent-money-reader.test.mjs` | node | مقيس |
| `tests/phase3-silent-money-writers.test.mjs` | node | مقيس |
| `tests/phase4-arrow-policy.test.mjs` | node | مقيس |
| `tests/phase4-customer-delete-counts.test.mjs` | node | مقيس |
| `tests/phase4-damaged-returns-named.test.mjs` | node | مقيس |
| `tests/phase4-field-names-itself.test.mjs` | node | مقيس |
| `tests/phase4-field-raw-coverage.test.mjs` | node | مقيس |
| `tests/phase4-field-wired-returns.test.mjs` | node | مقيس |
| `tests/phase4-import-quantity-comma.test.mjs` | node | مقيس |
| `tests/phase5-readRate-no-silent-zero.test.mjs` | node | مقيس |
| `tests/invoice-unlinked-display.test.mjs` | node | مقيس |
| `tests/phase4-item-14-invoice-sheet.test-2384603f.mjs` | node | مقيس |
| `tests/phase4-minstock-negative-page.test.mjs` | node | مقيس |
| `tests/phase4-negative-sign.test.cjs` | node | مقيس |
| `tests/phase4-no-silent-floor.test.mjs` | node | مقيس |
| `tests/phase4-number-fields-money-screens.test.mjs` | node | مقيس |
| `tests/phase4-number-fields-opening.test.mjs` | node | مقيس |
| `tests/phase4-number-fields-products.test.mjs` | node | مقيس |
| `tests/phase4-number-fields-review.test.mjs` | node | مقيس |
| `tests/phase4-number-fields-stockreceipts.test.mjs` | node | مقيس |
| `tests/phase4-opening-totals-not-green.test.mjs` | node | مقيس |
| `tests/phase4-price-sign-refused-a1-sale-negative.test.mjs` | ? | غير مقيس |
| `tests/phase4-price-sign-refused-a2-purchase-negative.test.mjs` | ? | غير مقيس |
| `tests/phase4-price-sign-refused-a3-minstock-negative.test.mjs` | ? | غير مقيس |
| `tests/phase4-price-sign-refused-b-allowed.test.mjs` | ? | غير مقيس |
| `tests/phase4-print-truth.test.mjs` | node | مقيس |
| `tests/phase4-preserved-line-no-stock-move.test.mjs` | node | مقيس |
| `tests/phase4-format-money-null-unknown.test.mjs` | node | مقيس |
| `tests/phase4-difference-phrase-unknown.test.mjs` | node | مقيس |
| `tests/phase4-profit-cards-unknown.test.mjs` | node | مقيس |
| `tests/phase4-restore-backup-notice.test.mjs` | node | مقيس |
| `tests/phase4-return-zero-cost.test-de01805b.mjs` | node | مقيس |
| `tests/phase4-statement-direction.mjs` | node | مقيس |
| `tests/phase4-trial-expiry-midwork.test.mjs` | ? | غير مقيس |
| `tests/phase5-M100-invoice-number-exact.test.mjs` | node | مقيس |
| `tests/phase5-M102-M101-date-words.test.mjs` | node | مقيس |
| `tests/phase5-M103-threshold-single-bound.test.mjs` | node | مقيس |
| `tests/phase5-M104-exception-split.test.mjs` | node | مقيس |
| `tests/phase5-M95-query-error-visible.test.mjs` | node | مقيس |
| `tests/phase5-M98-rolling-window-days.test.mjs` | node | مقيس |
| `tests/phase5-S4-assistant-truncated-window.test.mjs` | node | مقيس |
| `tests/phase5-assistant-transfer.mjs` | node | مقيس |
| `tests/phase5-customer-duplicate-check.test.mjs` | node | مقيس |
| `tests/phase5-debt-plural-threshold-routing.test.mjs` | node | مقيس |
| `tests/phase5-invoice-currency-follows-settings.test.mjs` | node | مقيس |
| `tests/phase5-invoice-line-duplicate.test.mjs` | node | مقيس |
| `tests/phase5-item43-currency-formatter-reuse.test.mjs` | node | مقيس |
| `tests/phase5-item43-no-intl-per-call.test.mjs` | node | مقيس |
| `tests/phase5-newinvoice-keyboard.test.mjs` | node | مقيس |
| `tests/phase5-newinvoice-tab-order.test.mjs` | node | مقيس |
| `tests/phase5-no-silent-pass.test.mjs` | node | مقيس |
| `tests/phase5-plural-subject-decides-intent.test.mjs` | node | مقيس |
| `tests/phase5-profit-password-default-and-lock.test.mjs` | node | مقيس |
| `tests/phase5-shop-question-routing.test.mjs` | node | مقيس |
| `tests/phase5-stale-index-detection.test.mjs` | node | مقيس |
| `tests/phase5-stock-questions-stay-stock.test.mjs` | node | مقيس |
| `tests/tip-comma-field-invoice.test.mjs` | node | مقيس |
| `tests/tip-m8-cost-reader.test.mjs` | node | مقيس |
| `tests/tip24-money-totals-one-reader.test.mjs` | node | مقيس |
| `tests/tip25-adjustment-door-zero-cost.test.mjs` | node | مقيس |
| `tests/tip25-ai-profit-consumes-known.test.mjs` | node | مقيس |
| `tests/tip25-backup-create-broken-rep-link.test.mjs` | node | مقيس |
| `tests/tip25-backup-note-in-list.test.mjs` | node | مقيس |
| `tests/tip25-consume-known-only-if-all-known.test.mjs` | node | مقيس |
| `tests/tip25-damaged-document-unknown-cost.test.mjs` | node | مقيس |
| `tests/tip25-damaged-return-from-loader.test.mjs` | node | مقيس |
| `tests/tip25-damaged-return-unknown-cost.test.mjs` | node | مقيس |
| `tests/tip25-delete-guard.test.mjs` | node | مقيس |
| `tests/tip25-json-import-links.test.mjs` | node | مقيس |
| `tests/tip25-migration-document-values-from-lines.test.mjs` | node | مقيس |
| `tests/tip25-opening-cost-button.test.mjs` | node | مقيس |
| `tests/tip25-opening-cost-six-forms.test.mjs` | node | مقيس |
| `tests/tip25-opening-note.test.mjs` | node | مقيس |
| `tests/tip25-opening-print-reader.test.mjs` | node | مقيس |
| `tests/tip25-opening-summary-and-valuation-one-reader.test.mjs` | node | مقيس |
| `tests/tip25-opening-total-label.test.mjs` | node | مقيس |
| `tests/tip25-opening-unknown-cost-policy.test.mjs` | node | مقيس |
| `tests/tip25-opening-zero-flag-negative.test.mjs` | node | مقيس |
| `tests/tip25-profits-suggestion-known.test.mjs` | node | مقيس |
| `tests/tip25-read-rate.test.mjs` | node | مقيس |
| `tests/tip25-readers-unknown-stays-unknown.test.mjs` | node | مقيس |
| `tests/tip25-receipt-value-one-definition.test.mjs` | node | مقيس |
| `tests/tip25-rep-return-value-one-definition.test.mjs` | node | مقيس |
| `tests/tip25-restore-honesty.test.mjs` | node | مقيس |
| `tests/tip25-restore-legacy-duplicate-numbers.test.mjs` | node | مقيس |
| `tests/tip25-restore-old-backup-rep-links.test.mjs` | node | مقيس |
| `tests/tip25-restore-older-schema-schema-columns.test.mjs` | node | مقيس |
| `tests/tip25-restore-refusal-names-field.test.mjs` | node | مقيس |
| `tests/tip25-restore-unassigned-receipts-named.test.mjs` | node | مقيس |
| `tests/tip25-return-cost-from-consumed-lines.test.mjs` | node | مقيس |
| `tests/tip25-return-marker-agrees-with-reader.test.mjs` | node | مقيس |
| `tests/tip25-sale-cost-at-sale-time.test.mjs` | node | مقيس |
| `tests/tip25-stock-vs-layers-divergence.test.mjs` | node | مقيس |
| `tests/tip25-stock-vs-layers-render.test.mjs` | node | مقيس |
| `tests/tip25-write-rule-one-reader.test.mjs` | node | مقيس |
| `tests/tip26-damaged-document-payload.mjs` | node | مقيس |
| `tests/tip26-receipt-unknown-surface.mjs` | node | مقيس |
| `tests/tip27-tint-dark-color.mjs` | node | مقيس |
| `tests/tip28-license-write-guard.mjs` | node | مقيس |
| `tests/tip28c-saving-stopped-entries.test.mjs` | node | مقيس |
| `tests/tip28d-saving-gate-contrast.test.mjs` | node | مقيس |
| `tests/tip29-build-id-pinned.test.mjs` | node | مقيس |
| `tests/tip30-ai-valuation-unknown-cost.test.mjs` | node | مقيس |
| `tests/tip30-auto-backup-state.test.mjs` | node | مقيس |
| `tests/tip30-build-chain-can-fail.test.mjs` | node | مقيس |
| `tests/tip30-csp-and-local-fonts.test.mjs` | node | مقيس |
| `tests/tip30-customer-rows-match-card.test.mjs` | node | مقيس |
| `tests/tip30-damaged-cost-out-of-known-profit.test.mjs` | node | مقيس |
| `tests/tip30-dark-follows-class.test.mjs` | node | مقيس |
| `tests/tip30-delete-dialog-safe-default.test.mjs` | node | مقيس |
| `tests/tip30-delete-guard-money-text.test.mjs` | node | مقيس |
| `tests/tip30-dist-freshness-gate.test.mjs` | ? | غير مقيس |
| `tests/tip30-edit-invoice-above-availability.test.mjs` | node | مقيس |
| `tests/tip30-font-fallback-warning.test.mjs` | node | مقيس |
| `tests/tip30-import-cannot-change-profit-password.test.mjs` | node | مقيس |
| `tests/tip30-items-json-unreadable-is-unknown.test.mjs` | node | مقيس |
| `tests/tip30-m-a-edit-invoice-call-site.test.mjs` | node | مقيس |
| `tests/tip30-m-b-sale-without-layers.test.mjs` | node | مقيس |
| `tests/tip30-m11-referenced-delete.test.mjs` | node | مقيس |
| `tests/tip30-m6a-edit-invoice-explained.test.mjs` | node | مقيس |
| `tests/tip30-money-one-formatter.test.mjs` | node | مقيس |
| `tests/tip30-paper-prints-period-only.test.mjs` | node | مقيس |
| `tests/tip30-pdf-filename-sanitized.test.mjs` | node | مقيس |
| `tests/tip30-period-equation-closes.test.mjs` | node | مقيس |
| `tests/tip30-print-header-escapes.test.mjs` | node | مقيس |
| `tests/tip30-print-sheet-layout.test.mjs` | node | مقيس |
| `tests/tip30-profits-linked-unknown-return.test.mjs` | node | مقيس |
| `tests/tip30-purchases-line-and-four-way.test.mjs` | node | مقيس |
| `tests/tip30-relations-unreadable-named.test.mjs` | node | مقيس |
| `tests/tip30-report-logo-not-html.test.mjs` | node | مقيس |
| `tests/tip30-return-cost-never-known-zero.test.mjs` | node | مقيس |
| `tests/tip30-return-cost-reads-the-flag.test.mjs` | node | مقيس |
| `tests/tip30-return-damaged-is-unknown.test.mjs` | node | مقيس |
| `tests/tip30-return-legacy-mark-path.test.mjs` | node | مقيس |
| `tests/tip30-return-total-null-named.test.mjs` | node | مقيس |
| `tests/tip30-returns-cost-unknown.test.mjs` | node | مقيس |
| `tests/tip30-sale-fields-accept-arabic.test.mjs` | node | مقيس |
| `tests/tip30-silent-writers-named.test.mjs` | node | مقيس |
| `tests/tip30-trial-expiry-blocks-write.test.mjs` | node | مقيس |
| `tests/tip30-unsaved-marker-cleared-on-save.test.mjs` | node | مقيس |
| `tests/tip31-add-invoice-without-items.test.mjs` | node | مقيس |
| `tests/tip31-appcontext-rollback-and-lock.test.mjs` | node | مقيس |
| `tests/tip31-audio-recorder-guard.test.mjs` | node | مقيس |
| `tests/tip31-backup-failure-visible.test.mjs` | node | مقيس |
| `tests/tip31-build-manifest-fails-on-missing.test.mjs` | node | مقيس |
| `tests/tip31-close-with-unsaved-work.test.mjs` | node | مقيس |
| `tests/tip31-corrupt-live-restore.test.mjs` | node | مقيس |
| `tests/tip31-difference-phrase-money.test.mjs` | node | مقيس |
| `tests/tip31-import-settings-bounds.test.mjs` | node | مقيس |
| `tests/tip31-invoice-large-amount-gate.test.mjs` | node | مقيس |
| `tests/tip31-invoice-paper-shows-unlinked-payments.test.mjs` | node | مقيس |
| `tests/tip31-invoice-row-unknown-return-total.test.mjs` | node | مقيس |
| `tests/tip31-invoice-without-items.test.mjs` | ? | غير مقيس |
| `tests/tip31-json-restore-rollback.test.mjs` | node | مقيس |
| `tests/tip31-layer-cost-unknown-readers.test.mjs` | node | مقيس |
| `tests/tip31-license-full-valid-opens.test.mjs` | node | مقيس |
| `tests/tip31-license-signature-guard.test.mjs` | node | مقيس |
| `tests/tip31-money-after-guard-named-refusal.test.mjs` | node | مقيس |
| `tests/tip31-opening-atomicity.test.mjs` | node | مقيس |
| `tests/tip31-opening-import-no-zero-price.test.mjs` | node | مقيس |
| `tests/tip31-oversell-negative-stock.test.mjs` | node | مقيس |
| `tests/tip31-profit-password-default.test.mjs` | node | مقيس |
| `tests/tip31-recovery-channels.test.mjs` | node | مقيس |
| `tests/tip31-recovery-page-dom.test.mjs` | node | مقيس |
| `tests/tip31-rep-statement-unknown-payment.test.mjs` | node | مقيس |
| `tests/tip31-restore-failure-arabic.test.mjs` | node | مقيس |
| `tests/tip31-restore-in-place-atomic.test.mjs` | node | مقيس |
| `tests/tip31-invoice-printed-marker.test.mjs` | node | مقيس |
| `tests/tip31-invoice-page-size-alias.test.mjs` | node | مقيس |
| `tests/sqlite-atomic-rollback.test.mjs` | node | مقيس |
| `tests/flush-rollback.test.mjs` | node | مقيس |
| `tests/phase5-null-money-reads.test.mjs` | node | مقيس |
| `tests/phase5-representative-delete-counts.test.mjs` | node | مقيس |
| `tests/phase5-restore-message-short-warnings-on-screen.test.mjs` | node | مقيس |
| `tests/phase5-logo-path-no-broken-image.test.mjs` | node | مقيس |
| `tests/phase5-rep-statement-paper-matches-screen.test.mjs` | node | مقيس (رسم حقيقي) |
| `tests/tip32-return-unreadable-named.test.mjs` | node | مقيس (رسم حقيقي) |
| `tests/phase5-outside-writers-same-guard.test.mjs` | node | مقيس |
| `tests/phase5-outside-writer-audit-line.test.mjs` | node | مقيس |
| `tests/tip31-customer-statement-pdf-real.test.mjs` | node | مقيس ١٠/١٠ (PDF فعلي + main.cjs الحقيقي) · محتاج `puppeteer` + متصفح |
| `tests/tip31-returns-cost-card-rendered.test.mjs` | node | مقيس (رسم حقيقي) |
| `tests/item18-lock-settings-export.test.mjs` | electron | مقيس — بيستورد `./helpers/item36-test-license-signer.mjs` (في الشجرة) |
| `tests/item19-temp-from-activation.test.mjs` | electron | مقيس — نفس الاعتمادية |
| `tests/item23-record-expiry-matches-row.test.mjs` | electron | مقيس — نفس الاعتمادية |
| `tests/item36-activation-survives-update.test.mjs` | electron | مقيس — نفس الاعتمادية |
| `tests/item22-seven-day-code-shapes.test.mjs` | electron | مقيس ١٧/٠ — نفس الاعتمادية |
| `tests/phase5-document-date-local-day.test.mjs` | node | مقيس ٧/٠ (أربع توقيتات) |
| `tests/phase5-invoice-date-readable.test.mjs` | node | مقيس ٣/٠ (صفحة مرسومة، LANG مختلف) |
| `tests/tip34-cost-sheet-unreadable.test.mjs` | node | **أحمر بالقصد — عيب حي لسه (ورقة التكلفة)** · مقاس ١٥ ديسمبر ١١:٢٢: `0/2` |
| `tests/tip35-opening-print-quantity.test.mjs` | node | **بقى أخضر** — مقاس ١٥ ديسمبر ١١:٢٢: `2/0` (التوثيق كان بيوصف حالة مش موجودة) |
| `tests/tip36-excel-cells.test.mjs` | node | مقيس (ملف xlsx حقيقي، الحالتين) |
| `tests/phase5-pdf-page-size-inches.test.mjs` | node | مقيس ٤/٠ (PDF حقيقي + pdfinfo + كروم) |
| `tests/phase5-logo-on-real-pdf.test.mjs` | node | مقيس ٤/٠ (PDF حقيقي) |
| `tests/phase5-invoice-paper-date-tz.test.mjs` | node | مقيس ٤/٠ (ورق الفاتورة في ٤ توقيتات) |
| `tests/phase5-unreadable-document-named.test.mjs` | node | مقيس ٥/٠ |
| `tests/phase5-version-bump-per-delivery.test.mjs` | node | مقيس ٥/٠ |
| `tests/phase5-save-failure-visible-and-safe.test.mjs` | node | مقيس ٣/٠ (JSDOM + المخزن الحقيقي) |
| `tests/phase5-restore-asks-about-unsaved-work.test.mjs` | node | **نص مصدر — ضعيف، بيستبدله الحارس السلوكي** |
| `tests/phase5-restore-unsaved-work-behaviour.test.mjs` | node | **بقى أخضر** — مقاس ١٥ ديسمبر ١١:٢٢: `3/0` (الهارنس بقى بيوصل لخطوة التأكيد) |
| `tests/phase5-invoice-date-at-save.test.mjs` | node | مقيس ٥/٠ (تاريخ الحفظ مش الفتح) |
| `tests/phase5-invoice-date-end-to-end-cairo.test.mjs` | node | مقيس ٢/٠ (حمولة ⇒ قاعدة ⇒ عرض، توقيتين) |
| `tests/phase5-restore-preview-names-unknown-doc.test.mjs` | node | مقيس ٤/٠ (التحذير في المعاينة قبل الاستعادة) |
| `tests/helpers/appcontext-harness.mjs` | — | هارنس: `mountApp({data,page,electronAPI})` بـJSDOM |
| `tests/tip31-stock-movements-pdf-real.test.mjs` | node | مقيس ٧/٠ (PDF حقيقي) — محتاج متصفح |
| `tests/helpers/main-ipc-harness.mjs` | — | هارنس: بيحمّل `main.cjs` الحقيقي بستَب electron |
| `tests/tip31-rep-statement-pdf-real.test.mjs` | node | مقيس ١٠/١٠ (PDF فعلي) — محتاج متصفح |
| `tests/phase5-customer-statement-paper-matches-screen.test.mjs` | node | مقيس (رسم حقيقي) |
| `tests/tip33-profits-definitive-number.test.mjs` | node | مقيس (رسم حقيقي) |
| `tests/tip31-statement-paper-verdict.test.mjs` | node | **نص مش رسم** — بيقارن خيارات مكتوبة بإيد + regex، مش صفحة مرسومة |
| `tests/tip31-rep-statement-paper-unknown-header.test.mjs` | node | مقيس |
| `tests/phase5-profits-exclusion-counter.test.mjs` | node | مقيس |
| `tests/phase5-profits-paper-matches-screen.test.mjs` | node | مقيس |
| `tests/tip31-commit-full-rollback.test.mjs` | node | مقيس |
| `tests/tip31-restore-keeps-device-trial-start.test.mjs` | node | مقيس |
| `tests/tip31-return-cost-unreadable-text.test.mjs` | node | مقيس |
| `tests/tip31-statement-paper-verdict.test.mjs` | node | مقيس |
| `tests/tip31-statement-unknown-verdict.test.mjs` | node | مقيس |
| `tests/tip31-stockreceipt-edit-no-zero-cost.test.mjs` | node | مقيس |
| `tests/tip31-xlsx-safe-version.test.mjs` | node | مقيس |

**340 ملف · node 314 · electron 10 · غير مقيس 16.**
