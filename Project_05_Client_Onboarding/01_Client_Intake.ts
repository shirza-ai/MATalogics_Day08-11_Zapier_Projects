/**
 * ClientFlow AI | Project 05 | 01 Client Intake
 * Sanitized source from the published Next Gen Zap.
 * Trigger (configure separately): Zapier Tables: New Record in Customers.
 * Replace the table ID placeholders with your own table IDs and bind the
 * gmail_connection alias to your own authorized Gmail connection in Zapier.
 * Field IDs must match the recreated table schema. No connection IDs or
 * customer records are included. This is source code, not a one-click import.
 * Customers: f1 Client Name; f2 Company; f3 Email; f4 Service; f5 Project Budget (USD); f6 Start Date; f7 Account Manager; f8 Account Manager Email; f9 Requirements; f10 Stage; f11 Last Stage; f12 Due Date; f13 Qualified At; f14 Reminder Sent.
 * Proposal Tasks: f1 Task; f2 Customer; f3 Owner; f4 Due Date; f5 Status.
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

const workflow = defineDurable({
  name: "clientflow-client-intake",
  inputSchema: Event,
  run: async (ctx, rawInput) => {
    const input = Event.parse(rawInput);
    const id = text(input.record_id ?? input.new?.id);
    const row = input.new?.data;
    if (!id || !row || (input.table_id && input.table_id !== CUSTOMERS))
      return { skipped: true, reason: "missing-or-wrong-record" };
    if (text(row.f11) || (label(row.f10) && label(row.f10) !== "New Lead"))
      return { skipped: true, reason: "already-initialized" };
    const client = text(row.f1) || "Client";
    const company = text(row.f2) || "Not provided";
    const clientEmail = email(row.f3);
    const managerEmail = email(row.f8);
    const manager = text(row.f7) || "Account Manager";
    const service = label(row.f4) || "Not specified";
    const dueDate = await ctx.step("calculate-seven-day-due-date", async () =>
      new Date(Date.now() + 7 * DAY).toISOString(),
    );
    await ctx.step("initialize-customer-record", async () =>
      sdk.runAction({
        appKey: "TableCLIAPI",
        actionType: "write",
        actionKey: "update_record",
        inputs: {
          table_id: CUSTOMERS,
          record_id: id,
          new__data__f10: "New Lead",
          new__data__f11: "New Lead",
          new__data__f12: dueDate,
          new__data__f14: false,
        },
      }),
    );
    if (clientEmail) {
      await ctx.step("send-client-confirmation", async () =>
        sdk.runAction({
          appKey: "GoogleMailV2CLIAPI",
          actionType: "write",
          actionKey: "message",
          connection: "gmail_connection",
          inputs: {
            to: [clientEmail],
            from_name: "ClientFlow AI",
            subject: "[ClientFlow AI] Request received – " + company,
            body_type: "plain",
            body:
              "Dear " +
              client +
              ",\n\nThank you for submitting your request for " +
              service +
              ". Your request has been registered and assigned to " +
              manager +
              ". Our team will review your requirements and contact you.\n\nClientFlow AI",
          },
        }),
      );
    }
    if (managerEmail) {
      await ctx.step("notify-account-manager", async () =>
        sdk.runAction({
          appKey: "GoogleMailV2CLIAPI",
          actionType: "write",
          actionKey: "message",
          connection: "gmail_connection",
          inputs: {
            to: [managerEmail],
            from_name: "ClientFlow AI",
            subject: "[NEW LEAD] " + client + " – " + company,
            body_type: "plain",
            body:
              "Dear " +
              manager +
              ",\n\nA new customer has been assigned to you.\nClient: " +
              client +
              "\nCompany: " +
              company +
              "\nService: " +
              service +
              "\nBudget (USD): " +
              String(row.f5 ?? "Not provided") +
              "\nDue date: " +
              dueDate.slice(0, 10) +
              "\nRecord ID: " +
              id +
              "\n\nReview the Customers table.\nClientFlow AI",
          },
        }),
      );
    }
    return {
      record_id: id,
      stage: "New Lead",
      dueDate,
      clientNotified: !!clientEmail,
      managerNotified: !!managerEmail,
    };
  },
});
export default workflow;
