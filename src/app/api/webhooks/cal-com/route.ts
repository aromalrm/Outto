import { handleBookingWebhook } from "@/lib/meetings/webhook";

/** Cal.com webhook (booking created, rescheduled, cancelled), signed with BOOKING_WEBHOOK_SECRET. */
export function POST(req: Request) {
  return handleBookingWebhook(req, "cal_com");
}
