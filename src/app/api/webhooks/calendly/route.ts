import { handleBookingWebhook } from "@/lib/meetings/webhook";

/** Calendly webhook (invitee.created, invitee.canceled), signed with BOOKING_WEBHOOK_SECRET. */
export function POST(req: Request) {
  return handleBookingWebhook(req, "calendly");
}
