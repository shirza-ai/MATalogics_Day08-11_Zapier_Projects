/**
 * ClientFlow AI | Project 05 | 03 Qualified Lead Reminder
 * Sanitized source from the published Next Gen Zap.
 * Trigger (configure separately): Schedule by Zapier: Every Day at 04:00 UTC (09:00 Pakistan time), including weekends.
 * Replace the table ID placeholders with your own table IDs and bind the
 * gmail_connection alias to your own authorized Gmail connection in Zapier.
 * Field IDs must match the recreated table schema. No connection IDs or
 * customer records are included. This is source code, not a one-click import.
 * Customers: f1 Client Name; f2 Company; f3 Email; f4 Service; f5 Project Budget (USD); f6 Start Date; f7 Account Manager; f8 Account Manager Email; f9 Requirements; f10 Stage; f11 Last Stage; f12 Due Date; f13 Qualified At; f14 Reminder Sent.
 * Proposal Tasks: f1 Task; f2 Customer; f3 Owner; f4 Due Date; f5 Status.
 * Reminder search stops if a further page is detected; pagination is not implemented.
 */

import { defineDurable } from "@zapier/zapier-durable";
import { createZapierSdk } from "@zapier/zapier-sdk";
import { z } from "zod";

const sdk = createZapierSdk();
const CUSTOMERS = "YOUR_CUSTOMERS_TABLE_ID";
const TASKS = "YOUR_PROPOSAL_TASKS_TABLE_ID";
const DAY = 86400000;
const STAGES = [
  "New Lead",
  "Qualified",
  "Proposal",
  "Won",
  "Onboarding",
  "In Progress",
  "Completed",
];
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const label = (v: unknown): string =>
  typeof v === "string"
    ? v.trim()
    : v && typeof v === "object" && "label" in v
      ? text(v.label)
      : "";
const email = (v: unknown): string => {
  const e = text(v);
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e) ? e : "";
};
const short = (v: string) => v.slice(0, 255);
const Row = z
  .object({
    f1: z.unknown().nullable().optional(),
    f2: z.unknown().nullable().optional(),
    f3: z.unknown().nullable().optional(),
    f4: z.unknown().nullable().optional(),
    f5: z.unknown().nullable().optional(),
    f6: z.unknown().nullable().optional(),
    f7: z.unknown().nullable().optional(),
    f8: z.unknown().nullable().optional(),
    f9: z.unknown().nullable().optional(),
    f10: z.unknown().nullable().optional(),
    f11: z.unknown().nullable().optional(),
    f12: z.unknown().nullable().optional(),
    f13: z.unknown().nullable().optional(),
    f14: z.unknown().nullable().optional(),
  })
  .loose();
const Event = z
  .object({
    record_id: z.string().nullable().optional(),
    table_id: z.string().nullable().optional(),
    new: z
      .object({
        id: z.string().nullable().optional(),
        data: Row.nullable().optional(),
      })
      .loose()
      .nullable()
      .optional(),
    old: z
      .object({ data: Row.nullable().optional() })
      .loose()
      .nullable()
      .optional(),
  })
  .loose();

type Reminder = {
  id: string;
  to: string;
  subject: string;
  body: string;
};

const workflow = defineDurable({
  name: "clientflow-qualified-lead-reminder",
  inputSchema: z.looseObject({}),
  run: async (ctx) => {
    const now = await ctx.step("capture-reminder-check-time", async () =>
      new Date().toISOString(),
    );
    const page = await ctx.step("find-qualified-customers", async () =>
      sdk.runAction({
        appKey: "TableCLIAPI",
        actionType: "search",
        actionKey: "find_record",
        inputs: {
          table_id: CUSTOMERS,
          filter_count: "1",
          field_data_key: "data__f10",
          operator: "exact",
          lookup_value: "Qualified",
        },
      }),
    );
    // Search action returns the SDK data array. Verify the actual item shape and
    // multi-match behavior during testing before enabling the daily schedule.
    if (page.nextCursor)
      throw new Error(
        "Qualified search has additional results; verify pagination before sending reminders.",
      );
    const candidates = page.data;
    const skipped: { id: string; reason: string }[] = [];
    const reminders: Reminder[] = [];
    const seen = new Set<string>();
    for (const item of candidates) {
      const entry = z
        .object({
          id: z.string().nullable().optional(),
          record_id: z.string().nullable().optional(),
          data: Row.nullable().optional(),
          new: z
            .object({
              id: z.string().nullable().optional(),
              data: Row.nullable().optional(),
            })
            .loose()
            .nullable()
            .optional(),
          old: z
            .object({
              id: z.string().nullable().optional(),
              data: Row.nullable().optional(),
            })
            .loose()
            .nullable()
            .optional(),
        })
        .loose()
        .safeParse(item);
      if (!entry.success)
        throw new Error(
          "Unexpected Find Records result shape; inspect the test run.",
        );
      const record = entry.data;
      const id = text(
        record.record_id ?? record.id ?? record.new?.id ?? record.old?.id,
      );
      const row = record.data ?? record.new?.data ?? record.old?.data;
      if (!id || !row)
        throw new Error(
          "Find Records did not return the expected record ID and data; inspect the test run.",
        );
      if (seen.has(id)) continue;
      seen.add(id);
      if (label(row.f10) !== "Qualified") {
        skipped.push({ id, reason: "not-qualified" });
        continue;
      }
      const qualifiedAt = text(row.f13);
      const age = Date.parse(now) - Date.parse(qualifiedAt);
      if (!Number.isFinite(age) || age <= 3 * DAY) {
        skipped.push({ id, reason: "not-more-than-three-days" });
        continue;
      }
      const managerEmail = email(row.f8);
      if (!managerEmail) {
        skipped.push({ id, reason: "invalid-manager-email" });
        continue;
      }
      const client = text(row.f1) || "Client",
        company = text(row.f2) || "Not provided";
      const manager = text(row.f7) || "Account Manager";
      reminders.push({
        id,
        to: managerEmail,
        subject:
          "[REMINDER] Qualified lead overdue – " + client + " / " + company,
        body:
          "Dear " +
          manager +
          ",\n\n" +
          client +
          " at " +
          company +
          " has remained Qualified for " +
          Math.floor(age / DAY) +
          " days. Please follow up and move the card when the next stage is reached.\nQualified at: " +
          qualifiedAt +
          "\nRecord ID: " +
          id +
          "\n\nClientFlow AI",
      });
    }

    // One fixed-ID step sends a separate email for every overdue customer.
    // Failures are captured per customer. Re-running an entire send step may duplicate delivered emails.
    const delivery = await ctx.step("send-overdue-reminder", async () => {
      const sent: string[] = [];
      const failed: { id: string; error: string }[] = [];
      for (const reminder of reminders) {
        try {
          await sdk.runAction({
            appKey: "GoogleMailV2CLIAPI",
            actionType: "write",
            actionKey: "message",
            connection: "gmail_connection",
            inputs: {
              to: [reminder.to],
              from_name: "ClientFlow AI",
              subject: reminder.subject,
              body_type: "plain",
              body: reminder.body,
            },
          });
          sent.push(reminder.id);
        } catch (err) {
          failed.push({
            id: reminder.id,
            error: short(err instanceof Error ? err.message : String(err)),
          });
        }
      }
      return { sent, failed };
    });
    // Deliberately no permanent Reminder Sent filter: send daily while eligible.
    return {
      checkedAt: now,
      matched: candidates.length,
      remindersSent: delivery.sent.length,
      sent: delivery.sent,
      failed: delivery.failed,
      skipped,
    };
  },
});
export default workflow;
