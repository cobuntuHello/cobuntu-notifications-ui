/**
 * LUMA_TICKET_UNPAID: Luma let somebody in at 0 on a ticket that costs money
 * on Cobuntu (backend core lumaUnpaid.ts). The host reads who, how many, for
 * which event, and what the ticket costs here, then opens the attendee list.
 */
import React from "react";
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { NotificationRow } from "../NotificationRow";
import { destinationFor } from "../../utils/notificationDestination";
import type { Notification } from "../../types";

const now = new Date("2026-12-01T22:00:00.000Z");
const notif = (payload: Record<string, unknown>): Notification => ({
  id: "n1", type: "LUMA_TICKET_UNPAID", status: "UNREAD", payload,
  createdAt: "2026-12-01T21:00:44.000Z", readAt: null, userId: null, communityId: null,
} as Notification);
const base = { itemType: "event", itemId: "ev1", itemName: "Gypsy Long Table Dinner", buyerName: "Ruben B", tickets: 2, priceMinor: 6500, currency: "EUR" };

describe("LUMA_TICKET_UNPAID", () => {
  it("says who got how many tickets at 0, and what each costs here", () => {
    const { container } = render(<NotificationRow item={notif(base)} adapter={{}} now={now} locale="en" />);
    expect(container.textContent).toContain("Ruben B got 2 tickets for Gypsy Long Table Dinner on Luma for €0.00");
    expect(container.textContent).toContain("Each costs €65.00 here. Check it was a comp.");
  });

  it("one ticket, no name", () => {
    const { container } = render(<NotificationRow item={notif({ ...base, buyerName: null, tickets: 1 })} adapter={{}} now={now} locale="en" />);
    expect(container.textContent).toContain("A guest got a ticket for Gypsy Long Table Dinner on Luma for €0.00");
    expect(container.textContent).toContain("It costs €65.00 here.");
  });

  it("takes a host's translation", () => {
    const { container } = render(
      <NotificationRow item={notif({ ...base, tickets: 1 })} adapter={{}} now={now} locale="en"
        labels={{ LUMA_TICKET_UNPAID: "{buyer} recebeu um bilhete para {event} no Luma por {zero}" }} />,
    );
    expect(container.textContent).toContain("Ruben B recebeu um bilhete para Gypsy Long Table Dinner no Luma por €0.00");
  });

  it("opens the event's attendee list", () => {
    expect(destinationFor({ type: "LUMA_TICKET_UNPAID", payload: base })).toBe("/events/ev1/manage?view=attendees");
  });
});
