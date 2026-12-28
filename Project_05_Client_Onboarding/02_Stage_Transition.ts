/**
 * ClientFlow AI | Project 05 | 02 Stage Transition Automation
 * Sanitized source from the published Next Gen Zap.
 * Trigger (configure separately): Zapier Tables: Updated Record in Customers; watch Stage (data__f10).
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
  name: "clientflow-stage-transition",
  inputSchema: Event,
  run: async (ctx, rawInput) => {
    const input = Event.parse(rawInput);
    const id = text(input.record_id ?? input.new?.id);
    const row = input.new?.data;
    if (!id || !row || (input.table_id && input.table_id !== CUSTOMERS))
      return { skipped: true, reason: "missing-or-wrong-record" };
    const from = text(row.f11),
      to = label(row.f10);
    if (!STAGES.includes(from) || !STAGES.includes(to) || from === to)
      return { skipped: true, reason: "no-initialized-stage-change", from, to };
    const oldStage = label(input.old?.data?.f10);
    if (oldStage && oldStage === to)
      return { skipped: true, reason: "not-a-stage-change" };
    const client = text(row.f1) || "Client",
      company = text(row.f2) || "Not provided",
      service = label(row.f4) || "Not specified";
    const manager = text(row.f7) || "Account Manager",
      managerEmail = email(row.f8),
      clientEmail = email(row.f3);
    const transition = from + " → " + to;
    const patch: Record<string, unknown> = { new__data__f11: to };
    let action = "record-transition-only";
    if (from === "New Lead" && to === "Qualified") {
      const qualifiedAt = await ctx.step(
        "capture-qualified-timestamp",
        async () => new Date().toISOString(),
      );
      patch.new__data__f13 = qualifiedAt;
      patch.new__data__f14 = false;
      if (managerEmail) {
        await ctx.step("notify-lead-qualified", async () =>
          sdk.runAction({
            appKey: "GoogleMailV2CLIAPI",
            actionType: "write",
            actionKey: "message",
            connection: "gmail_connection",
            inputs: {
              to: [managerEmail],
              from_name: "ClientFlow AI",
              subject: "[QUALIFIED] " + client + " – " + company,
              body_type: "plain",
              body:
                "Dear " +
                manager +
                ",\n\nLead qualified. " +
                client +
                " at " +
                company +
                " has entered Qualified for " +
                service +
                ". Please review and prepare the proposal.\n\nClientFlow AI",
            },
          }),
        );
        action = "lead-qualified-email";
      } else action = "qualified-email-skipped-invalid-manager";
    } else if (from === "Qualified" && to === "Proposal") {
      const dueDate = await ctx.step("calculate-proposal-due-date", async () =>
        new Date(Date.now() + 7 * DAY).toISOString(),
      );
      await ctx.step("create-proposal-task", async () =>
        sdk.runAction({
          appKey: "TableCLIAPI",
          actionType: "write",
          actionKey: "create_record",
          inputs: {
            table_id: TASKS,
            new__data__f1: short(
              "Prepare proposal – " + client + " (" + service + ")",
            ),
            new__data__f2: short(client + " – " + company),
            ...(managerEmail ? { new__data__f3: managerEmail } : {}),
            new__data__f4: dueDate,
            new__data__f5: "Not Started",
          },
        }),
      );
      action = "proposal-task-created";
    } else if (from === "Won" && to === "Onboarding") {
      if (clientEmail) {
        await ctx.step("send-onboarding-email", async () =>
          sdk.runAction({
            appKey: "GoogleMailV2CLIAPI",
            actionType: "write",
            actionKey: "message",
            connection: "gmail_connection",
            inputs: {
              to: [clientEmail],
              from_name: "ClientFlow AI",
              subject: "[ONBOARDING] Welcome, " + client + "!",
              body_type: "plain",
              body:
                "Dear " +
                client +
                ",\n\nWelcome aboard! Your " +
                service +
                " project has moved to onboarding. " +
                manager +
                " will coordinate the next steps and confirm project details.\n\nClientFlow AI",
            },
          }),
        );
        action = "onboarding-email";
      } else action = "onboarding-email-skipped-invalid-client";
    } else if (from === "Onboarding" && to === "In Progress") {
      // Account Manager Email serves as the project-manager contact in the existing schema.
      if (managerEmail) {
        await ctx.step("notify-project-manager", async () =>
          sdk.runAction({
            appKey: "GoogleMailV2CLIAPI",
            actionType: "write",
            actionKey: "message",
            connection: "gmail_connection",
            inputs: {
              to: [managerEmail],
              from_name: "ClientFlow AI",
              subject: "[IN PROGRESS] " + company + " – " + service,
              body_type: "plain",
              body:
                "Dear " +
                manager +
                ",\n\nThe project for " +
                client +
                " at " +
                company +
                " is now In Progress. Please coordinate delivery and track milestones.\n\nClientFlow AI",
            },
          }),
        );
        action = "project-manager-email";
      } else action = "project-manager-email-skipped-invalid-manager";
    } else if (from === "In Progress" && to === "Completed") {
      if (clientEmail) {
        await ctx.step("send-completion-email", async () =>
          sdk.runAction({
            appKey: "GoogleMailV2CLIAPI",
            actionType: "write",
            actionKey: "message",
            connection: "gmail_connection",
            inputs: {
              to: [clientEmail],
              from_name: "ClientFlow AI",
              subject: "[COMPLETED] Your project is complete – " + company,
              body_type: "plain",
              body:
                "Dear " +
                client +
                ",\n\nYour " +
                service +
                " project has been marked Completed. Thank you for working with us. Please contact " +
                manager +
                " for any follow-up.\n\nClientFlow AI",
            },
          }),
        );
        action = "completion-email";
      } else action = "completion-email-skipped-invalid-client";
    } else if (to === "Qualified") {
      patch.new__data__f13 = await ctx.step(
        "capture-requalified-timestamp",
        async () => new Date().toISOString(),
      );
      patch.new__data__f14 = false;
    }
    await ctx.step("synchronize-last-stage", async () =>
      sdk.runAction({
        appKey: "TableCLIAPI",
        actionType: "write",
        actionKey: "update_record",
        inputs: { table_id: CUSTOMERS, record_id: id, ...patch },
      }),
    );
    return { record_id: id, transition, action, lastStage: to };
  },
});
export default workflow;
