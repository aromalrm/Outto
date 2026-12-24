import { describe, expect, it } from "vitest";
import { emailText, parseEmailWebhook, parseMessagingWebhook, stripQuoted } from "./parse";

describe("parseMessagingWebhook", () => {
  const base = {
    event: "message_received",
    account_id: "acc1",
    account_type: "LINKEDIN",
    account_info: { user_id: "ME" },
    chat_id: "chat1",
    message_id: "msg1",
    message: " Thanks, interested ",
    timestamp: "2026-12-20T10:00:00.000Z",
    sender: { attendee_provider_id: "LEAD", attendee_name: "Ana" },
    attendees: [{ attendee_provider_id: "ME" }, { attendee_provider_id: "LEAD" }],
  };
  it("reads an inbound message", () => {
    const e = parseMessagingWebhook(base)!;
    expect(e).toMatchObject({ chatId: "chat1", messageId: "msg1", text: "Thanks, interested", fromMe: false, senderName: "Ana" });
    expect(e.otherProviderIds).toEqual(["LEAD"]);
  });
  it("knows our own messages", () => {
    const e = parseMessagingWebhook({ ...base, sender: { attendee_provider_id: "ME" } })!;
    expect(e.fromMe).toBe(true);
    expect(e.otherProviderIds).toEqual(["LEAD"]);
    expect(parseMessagingWebhook({ ...base, is_sender: 1 })!.fromMe).toBe(true);
  });
  it("ignores other events and channels", () => {
    expect(parseMessagingWebhook({ ...base, event: "message_read" })).toBeNull();
    expect(parseMessagingWebhook({ ...base, account_type: "WHATSAPP" })).toBeNull();
  });
});

describe("parseEmailWebhook", () => {
  it("reads a received email", () => {
    const e = parseEmailWebhook({
      event: "mail_received",
      account_id: "acc2",
      email_id: "em1",
      subject: "Re: Intro",
      body: "<p>Yes, let's talk</p>",
      body_plain: "",
      date: "2026-12-20T10:00:00.000Z",
      from_attendee: { identifier: "Ana@Acme.com", display_name: "Ana" },
      to_attendees: [{ identifier: "me@outto.dev" }],
      origin: "external",
    })!;
    expect(e).toMatchObject({ event: "mail_received", emailId: "em1", text: "Yes, let's talk", from: { email: "ana@acme.com", name: "Ana" }, to: ["me@outto.dev"] });
  });
});

describe("text cleanup", () => {
  it("flattens html", () => {
    expect(emailText("", "Hi<br>there&nbsp;&amp; you<div>Bye</div>")).toBe("Hi\nthere & you\nBye");
  });
  it("drops quoted history", () => {
    expect(stripQuoted("Sounds good.\n\nOn Mon, Dec 21, 2026 at 9:00 AM Sam <sam@x.com> wrote:\n> Hi Ana")).toBe("Sounds good.");
    expect(stripQuoted("Sure\n> earlier")).toBe("Sure");
    expect(stripQuoted("Ok\n-----Original Message-----\nFrom: x")).toBe("Ok");
  });
});
