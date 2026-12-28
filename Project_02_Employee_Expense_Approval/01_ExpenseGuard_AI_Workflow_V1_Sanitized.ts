/**
 * ExpenseGuard AI — Automated Employee Expense Approval
 * Sanitized reference copy of published V1 (Zapier Next Gen Zap).
 *
 * Setup before deployment:
 * 1. Replace REPLACE_WITH_EXPENSE_TABLE_ID in TABLE_ID and TABLE_URL with your own Zapier Tables ID.
 * 2. Replace finance@example.invalid with an authorized Finance mailbox.
 * 3. Configure a Zapier Tables New Record trigger for that table and bind
 *    the Gmail connection alias "gmail" to your own authorized sending account.
 * 4. Reconcile the field IDs below and corresponding update mappings with your table.
 *    The original MEDIUM status option has a trailing space; match your own
 *    exact dropdown value or remove that space if your table value has none.
 * 5. Test safely with dummy records before enabling the workflow.
 *
 * Original field mapping:
 * f1 Request ID; f2 Employee; f3 Employee Email; f4 Department;
 * f5 Expense Type; f6 Amount (USD); f7 Expense Date; f8 Description;
 * f9 Receipt (Link); f10 Manager (Email); f11 Approval Status;
 * f12 Risk Level; f13 Submitted At.
 *
 * Receipt validation checks URL format only, not authenticity, accessibility,
 * or invoice amount. Manager/Finance decisions are handled manually.
 * This source is not a standalone executable or one-click Zap import;
 * it requires the Zapier workflow runtime, SDK, trigger and app configuration.
 * No account credentials, connection IDs, uploaded file links or live record
 * data are included. The production workflow was not changed.
 */

import { defineDurable } from "@zapier/zapier-durable";
import { createZapierSdk } from "@zapier/zapier-sdk";
import { z } from "zod";

const sdk = createZapierSdk();
const TABLE_ID = "REPLACE_WITH_EXPENSE_TABLE_ID";
const TABLE_URL =
  "https://tables.zapier.com/app/tables/t/REPLACE_WITH_EXPENSE_TABLE_ID";
const FINANCE_EMAIL = "finance@example.invalid";
const InputSchema = z
  .object({
    record_id: z.unknown().nullable().optional(),
    table_id: z.unknown().nullable().optional(),
    new: z.unknown().nullable().optional(),
  })
  .loose();

function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function label(value: unknown): string {
  return str(obj(value).label) || str(value);
}
function email(value: unknown): string {
  const address = str(value);
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address) &&
    !/[\r\n<>]/.test(address)
    ? address
    : "";
}

const workflow = defineDurable({
  name: "expenseguard-ai-expense-approval",
  inputSchema: InputSchema,
  run: async (ctx, rawInput) => {
    const input = InputSchema.parse(rawInput);
    const recordId = str(input.record_id);
    if (!recordId) return { skipped: true, reason: "missing-record-id" };
    if (typeof input.table_id === "string" && input.table_id !== TABLE_ID) {
      return { skipped: true, reason: "unexpected-source-table" };
    }

    const data = obj(obj(input.new).data);
    const rawAmount = data.f6;
    const amount =
      typeof rawAmount === "number"
        ? rawAmount
        : typeof rawAmount === "string" &&
            /^\d+(?:\.\d+)?$/.test(rawAmount.trim())
          ? Number(rawAmount.trim())
          : NaN;
    if (!Number.isFinite(amount) || amount <= 0) {
      return {
        skipped: true,
        recordId,
        reason: "invalid-expense-amount-manual-review",
      };
    }
    const metadata = await ctx.step("generate-expense-metadata", async () => {
      const requestId = `EXP-${recordId}`;
      const submittedAt = str(data.f13) || new Date().toISOString();
      return { requestId, submittedAt };
    });

    const classification = await ctx.step(
      "classify-expense-risk-and-validate-receipt",
      async () => {
        const riskLevel =
          amount < 100 ? "LOW" : amount <= 500 ? "MEDIUM" : "HIGH";
        const receiptUrl = str(obj(data.f9).link) || str(data.f9);
        let hasReceipt = false;
        try {
          const parsed = new URL(receiptUrl);
          hasReceipt =
            (parsed.protocol === "https:" || parsed.protocol === "http:") &&
            !!parsed.hostname;
        } catch {
          /* absent or invalid receipt URL */
        }
        // Retain the actual dropdown value, including its trailing space.
        const approvalStatus = !hasReceipt
          ? "Receipt Required"
          : riskLevel === "LOW"
            ? "Approved"
            : riskLevel === "MEDIUM"
              ? "Pending Manager Approval "
              : "Pending Manager & Finance Approval";
        return { riskLevel, hasReceipt, approvalStatus };
      },
    );

    const updated = await ctx.step("update-expense-record", async () =>
      sdk.runAction({
        appKey: "TableCLIAPI",
        actionType: "write",
        actionKey: "update_record",
        inputs: {
          table_id: TABLE_ID,
          record_id: recordId,
          new__data__f1: metadata.requestId,
          new__data__f13: metadata.submittedAt,
          new__data__f11: classification.approvalStatus,
          new__data__f12: classification.riskLevel,
        },
      }),
    );
    const result = {
      recordId,
      ...metadata,
      ...classification,
      updatedRecord: updated.data[0],
    };
    if (!classification.hasReceipt)
      return { ...result, route: "receipt-required", notification: "not-sent" };
    if (classification.riskLevel === "LOW")
      return { ...result, route: "auto-approved", notification: "not-sent" };

    const manager = email(data.f10);
    if (!manager)
      return {
        ...result,
        route: "manual-review",
        notification: "manager-email-invalid",
      };
    const notificationPlan = await ctx.step(
      "prepare-approval-notification",
      async () => {
        const isHigh = classification.riskLevel === "HIGH";
        const recipients = isHigh
          ? Array.from(new Set([manager, FINANCE_EMAIL]))
          : [manager];
        const subject = `[${classification.riskLevel}] Expense approval request – ${metadata.requestId}`;
        const body = [
          isHigh ? "Dear Manager and Finance Team," : "Dear Manager,",
          "",
          "An employee expense requires your approval.",
          "",
          `Request ID: ${metadata.requestId}`,
          `Employee: ${str(data.f2) || "Not provided"}`,
          `Employee Email: ${str(data.f3) || "Not provided"}`,
          `Department: ${label(data.f4) || "Not provided"}`,
          `Expense Type: ${label(data.f5) || "Not provided"}`,
          `Amount: USD ${amount.toFixed(2)}`,
          `Expense Date: ${str(data.f7) || "Not provided"}`,
          `Description: ${str(data.f8) || "Not provided"}`,
          `Receipt: URL recorded in Expense Requests`,
          `Risk Level: ${classification.riskLevel}`,
          `Approval Status: ${classification.approvalStatus.trim()}`,
          "",
          isHigh
            ? "Manager and Finance must review this request before its status is changed."
            : "Review the receipt and update the approval status after your decision.",
          `Review in Expense Requests: ${TABLE_URL}`,
          "",
          "Regards,",
          "ExpenseGuard AI — Employee Expense Management",
        ].join("\n");
        return { recipients, subject, body, sender: FINANCE_EMAIL };
      },
    );

    // Send one approval request from the finance@example.invalid Gmail connection.
    // Recipients are de-duplicated case-insensitively (Manager, plus Finance for HIGH risk).
    const seen = new Set<string>();
    const recipients = notificationPlan.recipients.filter((address) => {
      const key = address.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const sent = await ctx.step("send-approval-email", async () =>
      sdk.runAction({
        appKey: "GoogleMailV2CLIAPI",
        actionType: "write",
        actionKey: "message",
        connection: "gmail",
        inputs: {
          to: recipients,
          from_name: "ExpenseGuard AI",
          subject: notificationPlan.subject,
          body: notificationPlan.body,
          body_type: "plain",
        },
      }),
    );
    return {
      ...result,
      route:
        classification.riskLevel === "HIGH" ? "manager-and-finance" : "manager",
      notification: "sent",
      notificationPlan: { ...notificationPlan, recipients },
      emailResult: sent.data[0],
    };
  },
});
export default workflow;

