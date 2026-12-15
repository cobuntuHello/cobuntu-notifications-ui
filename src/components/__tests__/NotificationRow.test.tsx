import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { NotificationRow } from "../NotificationRow";
import { groupNotifications, type NotificationGroup } from "../../utils/groupNotifications";
import type { Notification } from "../../types";

function makeNotif(overrides: Partial<Notification> & { type: string; payload?: any }): Notification {
  return {
    id: overrides.id ?? "n1",
    type: overrides.type,
    status: overrides.status ?? "UNREAD",
    payload: overrides.payload ?? {},
    createdAt: overrides.createdAt ?? "2026-06-05T12:00:00.000Z",
    readAt: null,
    userId: null,
    communityId: null,
  };
}

const now = new Date("2026-06-05T15:00:00.000Z");

/**
 * Click a row the way a member would, and report whether it was interactive.
 *
 * The row carries `role="button"` (plus tabIndex and the click handler) ONLY
 * when its type resolved to `isClickable`; a non-clickable row is an inert div.
 * Going through this helper means a "does not navigate" assertion cannot pass
 * merely because the click landed on the wrong element -- which is what
 * happened when the 1.2.0 redesign moved the handler off the container root and
 * left the click hitting the outer wrapper.
 *
 * Returns false when the row was inert, so a caller can assert the stronger
 * property: not just "nothing fired" but "there was nothing to fire".
 */
function clickRow(container: HTMLElement): boolean {
  const target = container.querySelector('[role="button"]');
  fireEvent.click(target ?? container.firstElementChild!);
  return target !== null;
}

/**
 * Commerce rows (notifications v2, PR3).
 *
 * These are the bell's first money rows. The trap they share is not layout, it
 * is arithmetic: every amount arrives ALREADY FORMATTED by the backend, with a
 * currency symbol, because money on the platform is stored in the smallest
 * unit and the sender has already converted. A row that "helpfully" divided by
 * 100 again would show a hundredth of the real figure, and would look
 * plausible enough to ship.
 */
describe("NotificationRow — courses", () => {
  it("leads a new-lesson row with the LESSON, then the course", () => {
    // A learner on several courses is scanning for whether this is something
    // to open now, and the lesson title is what answers that.
    const item = makeNotif({
      type: "COURSE_LESSON_PUBLISHED",
      payload: { lessonTitle: "Pricing your first offer", productName: "Launch Kit" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Pricing your first offer")).toBeInTheDocument();
    expect(screen.getByText("Launch Kit")).toBeInTheDocument();
    const text = container.textContent || "";
    expect(text.indexOf("Pricing your first offer")).toBeLessThan(text.indexOf("Launch Kit"));
  });

  it("states a completion plainly, without celebration", () => {
    // This list also carries refunds and failed payouts; an exclamation mark
    // here would read badly two rows above one of those.
    const item = makeNotif({ type: "COURSE_COMPLETED", payload: { productName: "Launch Kit" } });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toMatch(/You finished/i);
    expect(container.textContent).not.toMatch(/congratulations|!/i);
  });

  it("never falls back to the generic row", () => {
    for (const type of ["COURSE_LESSON_PUBLISHED", "COURSE_COMPLETED"]) {
      const { container, unmount } = render(
        <NotificationRow item={makeNotif({ type, payload: {} })} adapter={{}} now={now} />,
      );
      expect(container.textContent, type).not.toMatch(/New activity from/i);
      unmount();
    }
  });
});

describe("NotificationRow — reviews and downloads", () => {
  it("leads a review row with who and what, and carries the rating", () => {
    const item = makeNotif({
      type: "REVIEW_RECEIVED",
      payload: { reviewerName: "Carla Mendes", productName: "Guide", rating: 4, snippet: "Really useful." },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Carla Mendes")).toBeInTheDocument();
    expect(screen.getByText("Guide")).toBeInTheDocument();
    expect(container.textContent).toContain("4/5");
    expect(container.textContent).toContain("Really useful.");
  });

  it("omits the rating rather than inventing one when it is absent", () => {
    const item = makeNotif({
      type: "REVIEW_RECEIVED",
      payload: { reviewerName: "Carla", productName: "Guide" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).not.toMatch(/undefined|null|NaN|\/5/);
  });

  it("renders a 0/5 review, which is falsy and must not vanish", () => {
    // The obvious `rating ? ... : null` would silently drop the worst review
    // a seller can get — the one they most need to see.
    const item = makeNotif({
      type: "REVIEW_RECEIVED",
      payload: { reviewerName: "Carla", productName: "Guide", rating: 0 },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toContain("0/5");
  });

  it("tells a buyer the seller replied to their review, naming the item", () => {
    const item = makeNotif({
      type: "REVIEW_REPLIED",
      payload: { productName: "Field sketching", productType: "COURSE", snippet: "Thank you, Stella!" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Field sketching")).toBeInTheDocument();
    expect(container.textContent).toMatch(/seller replied to your review/i);
    expect(container.textContent).toContain("Thank you, Stella!");
  });

  it("tells the seller what a download lockout means for them", () => {
    const item = makeNotif({
      type: "DOWNLOAD_LIMIT_REACHED",
      payload: { buyerName: "Bruno Costa", fileName: "guide.pdf", productName: "Guide" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Bruno Costa")).toBeInTheDocument();
    expect(screen.getByText("guide.pdf")).toBeInTheDocument();
    expect(container.textContent).toMatch(/raise the limit/i);
  });

  it("never falls back to the generic row", () => {
    for (const type of ["REVIEW_RECEIVED", "REVIEW_REPLIED", "DOWNLOAD_LIMIT_REACHED"]) {
      const { container, unmount } = render(
        <NotificationRow item={makeNotif({ type, payload: {} })} adapter={{}} now={now} />,
      );
      expect(container.textContent, type).not.toMatch(/New activity from/i);
      unmount();
    }
  });
});

describe("NotificationRow — commerce", () => {
  it("renders SALE_COMPLETED naming the buyer, the product and the amount", () => {
    const item = makeNotif({
      type: "SALE_COMPLETED",
      payload: { buyerName: "Alice Rivera", productName: "Seller Tracking Guide", saleAmount: "€25.00" },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Alice Rivera")).toBeInTheDocument();
    expect(screen.getByText("Seller Tracking Guide")).toBeInTheDocument();
    expect(screen.getByText(/€25\.00/)).toBeInTheDocument();
  });

  it("prints the amount it was given, untouched", () => {
    // The whole failure mode in one assertion: 2500 cents was formatted to
    // "€25.00" by the sender. If this row ever shows €0.25, something started
    // doing maths it should not.
    const item = makeNotif({
      type: "SALE_COMPLETED",
      payload: { buyerName: "Alice", productName: "Guide", saleAmount: "€25.00" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toContain("€25.00");
    expect(container.textContent).not.toContain("0.25");
  });

  it("still says something useful when the amount is missing", () => {
    const item = makeNotif({
      type: "SALE_COMPLETED",
      payload: { buyerName: "Alice", productName: "Guide" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toContain("Alice");
    expect(container.textContent).toContain("Guide");
    expect(container.textContent).not.toMatch(/undefined|NaN/);
  });

  it("says a free sale was acquired, not bought for €0.00", () => {
    // Product team copy: isFree. Owner's copy: the raw amount.
    for (const payload of [
      { buyerName: "guest@x.test", productName: "Reto", isFree: true },
      { buyerName: "guest@x.test", productName: "Reto", saleAmount: "€0.00", grossAmountMinor: 0 },
    ]) {
      const { container, unmount } = render(<NotificationRow item={makeNotif({ type: "SALE_COMPLETED", payload })} adapter={{}} now={now} />);
      expect(container.textContent).toContain("guest@x.test acquired Reto");
      expect(container.textContent).not.toMatch(/bought|€0\.00/);
      unmount();
    }
  });

  it("names a buyer with no name or email in the reader's language", () => {
    const item = makeNotif({ type: "SALE_COMPLETED", payload: { productName: "Reto", saleAmount: "€5.00" } });
    const { container } = render(
      <NotificationRow item={item} adapter={{}} now={now} labels={{ actor_someone: "Alguien", SALE_COMPLETED_withAmount: "{buyer} compró {product} por {amount}" }} />,
    );
    expect(container.textContent).toContain("Alguien compró Reto por €5.00");
    expect(container.textContent).not.toContain("Someone");
  });

  it("renders PURCHASE_COMPLETED from the buyer's side", () => {
    const item = makeNotif({
      type: "PURCHASE_COMPLETED",
      payload: { productName: "Brunch ticket", community: { name: "PBN", communityTag: "pbn" } },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Brunch ticket")).toBeInTheDocument();
    expect(screen.getByText(/You bought/i)).toBeInTheDocument();
  });

  it("says a refund was ISSUED, not that it has arrived", () => {
    // The money has left us; when it lands is the card issuer's business.
    // Promising arrival here is how support tickets get made.
    const item = makeNotif({
      type: "REFUND_COMPLETED",
      payload: { productName: "Workshop", refundAmount: "€40.00" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toMatch(/issued/i);
    expect(container.textContent).not.toMatch(/in your account|arrived|received/i);
  });

  it("keeps SALE_REFUNDED and REFUND_COMPLETED distinct", () => {
    // Seller and buyer read different sentences about the same refund.
    const seller = render(
      <NotificationRow
        item={makeNotif({ type: "SALE_REFUNDED", payload: { buyerName: "Bruno", productName: "Guide" } })}
        adapter={{}}
        now={now}
      />,
    );
    expect(seller.container.textContent).toContain("Bruno");
    expect(seller.container.textContent).toMatch(/was refunded/i);
    seller.unmount();

    const buyer = render(
      <NotificationRow
        item={makeNotif({ type: "REFUND_COMPLETED", payload: { productName: "Guide" } })}
        adapter={{}}
        now={now}
      />,
    );
    expect(buyer.container.textContent).toMatch(/your refund/i);
  });

  it("renders PAYOUT_CONFIRMED with the amount", () => {
    const item = makeNotif({ type: "PAYOUT_CONFIRMED", payload: { payoutAmount: "€120.50 EUR" } });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("€120.50 EUR")).toBeInTheDocument();
  });

  it("carries the failure reason on PAYOUT_FAILED, because it is the actionable part", () => {
    const item = makeNotif({
      type: "PAYOUT_FAILED",
      payload: { payoutAmount: "€120.50", failureReason: "Bank account closed" },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toContain("Bank account closed");
    expect(container.textContent).toMatch(/could not be sent/i);
  });

  it("never falls back to the generic row for a commerce type", () => {
    // The fallback is what the coverage test in the consuming app forbids;
    // assert it here too, where the renderer actually lives.
    for (const type of [
      "SALE_COMPLETED", "PURCHASE_COMPLETED", "REFUND_COMPLETED",
      "SALE_REFUNDED", "PAYOUT_CONFIRMED", "PAYOUT_FAILED",
    ]) {
      const { container, unmount } = render(
        <NotificationRow item={makeNotif({ type, payload: {} })} adapter={{}} now={now} />,
      );
      expect(container.textContent, type).not.toMatch(/New activity from/i);
      unmount();
    }
  });
});

describe("gifts", () => {
  it("renders GIFT_RECEIVED with the giver, the gift and an Unwrap pill", () => {
    const { container } = render(
      <NotificationRow
        item={makeNotif({ type: "GIFT_RECEIVED", payload: { giverName: "Stella Marie", itemName: "Safe to be seen Workbook", giftKind: "product", giftId: "g1" } })}
        adapter={{}}
        now={now}
      />,
    );
    expect(container.textContent).toContain("Stella Marie");
    expect(container.textContent).toContain("sent you a gift");
    expect(container.textContent).toContain("Safe to be seen Workbook");
    expect(container.textContent).toContain("Unwrap");
    expect(container.textContent).not.toMatch(/New activity from/i);
  });
});

describe("added by a host (not a gift)", () => {
  it("renders ITEM_ADDED with who added you and the item, and no Unwrap pill", () => {
    const { container } = render(
      <NotificationRow
        item={makeNotif({ type: "ITEM_ADDED", payload: { adderName: "Stella Marie", itemName: "Founders Dinner", itemKind: "event", url: "https://pbn.cobuntu.com/events/founders-dinner" } })}
        adapter={{}}
        now={now}
      />,
    );
    expect(container.textContent).toContain("Stella Marie");
    expect(container.textContent).toContain("added you to");
    expect(container.textContent).toContain("Founders Dinner");
    expect(container.textContent).not.toContain("Unwrap");
    expect(container.textContent).not.toMatch(/New activity from/i);
  });
});

describe("NotificationRow", () => {
  it("renders FRIEND_REQUEST_INBOUND with the actor's real name (not 'Someone')", () => {
    const item = makeNotif({
      type: "FRIEND_REQUEST_INBOUND",
      payload: { fromUser: { name: "Simon Dürnberger", usertag: "simon" } },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Simon Dürnberger")).toBeInTheDocument();
    expect(screen.getByText(/sent you a friend request/i)).toBeInTheDocument();
    expect(screen.queryByText("Someone")).not.toBeInTheDocument();
  });

  it("renders MEMBERSHIP_REQUEST with both the actor AND the community name (the pre-package mobile drawer dropped one of the two)", () => {
    const item = makeNotif({
      type: "MEMBERSHIP_REQUEST",
      payload: { byUser: { name: "Keven Andrade", usertag: "keven" }, community: { name: "Orbis", communityTag: "orbis" } },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Keven Andrade")).toBeInTheDocument();
    expect(screen.getByText("Orbis")).toBeInTheDocument();
    expect(screen.getByText(/requested to join/i)).toBeInTheDocument();
  });

  it("renders MEMBERSHIP_CONFIRMED with 'You joined <Community>' when fromCommunity is present", () => {
    const item = makeNotif({
      type: "MEMBERSHIP_CONFIRMED",
      payload: { fromCommunity: { name: "Desconversados", communityTag: "desconversados" } },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText(/You joined/i)).toBeInTheDocument();
    expect(screen.getByText("Desconversados")).toBeInTheDocument();
  });

  it("renders MEMBERSHIP_CONFIRMED's avatar as the COMMUNITY's own icon, not a generic/default avatar", () => {
    const item = makeNotif({
      type: "MEMBERSHIP_CONFIRMED",
      payload: {
        fromCommunity: { name: "Finance Social Club", communityTag: "financesocialclub", iconUrl: "https://cdn.test/fsc-icon.png" },
      },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    const img = container.querySelector("img") as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.src).toContain("fsc-icon.png");
  });


  it("renders POST_REMOVED_FROM_COMMUNITY with a red shield icon-only tile (no actor avatar)", () => {
    const item = makeNotif({
      type: "POST_REMOVED_FROM_COMMUNITY",
      payload: { community: { name: "Desconversados" } },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText(/Your post was removed from/i)).toBeInTheDocument();
    expect(screen.getByText("Desconversados")).toBeInTheDocument();
    // Shield path lives in the SolidIcon SVG — assert by absence of any image avatar.
    expect(container.querySelector("img")).toBeNull();
  });

  it("calls adapter.onPostClick when a clickable POST_REACTED row is activated", () => {
    const onPostClick = vi.fn();
    const item = makeNotif({
      type: "POST_REACTED",
      payload: {
        postId: "p123",
        community: { communityTag: "orbis" },
        reactorName: "Ana",
        reactorUsertag: "ana",
      },
    });
    render(<NotificationRow item={item} adapter={{ onPostClick }} now={now} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onPostClick).toHaveBeenCalledWith("orbis", "p123");
  });

  it("renders Accept/Decline buttons on FRIEND_REQUEST_INBOUND and wires the adapter callbacks", async () => {
    // Two separate renders rather than one + back-to-back clicks: the
    // row's pending-guard short-circuits a second click while the first
    // callback is still resolving (correct behavior; not under test).
    const onAccept = vi.fn().mockResolvedValue(undefined);
    const item = makeNotif({
      type: "FRIEND_REQUEST_INBOUND",
      payload: { fromUser: { name: "Simon", usertag: "simon" } },
    });
    const acceptRender = render(
      <NotificationRow item={item} adapter={{ onAcceptFriendRequest: onAccept }} now={now} />,
    );
    fireEvent.click(acceptRender.getByText("Accept"));
    expect(onAccept).toHaveBeenCalledTimes(1);
    acceptRender.unmount();

    const onReject = vi.fn().mockResolvedValue(undefined);
    const rejectRender = render(
      <NotificationRow item={item} adapter={{ onRejectFriendRequest: onReject }} now={now} />,
    );
    fireEvent.click(rejectRender.getByText("Decline"));
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it("gives UNREAD rows a bolder weight + a neutral unread dot", () => {
    const item = makeNotif({
      type: "FRIEND_REQUEST_INBOUND",
      status: "UNREAD",
      payload: { fromUser: { name: "Simon" } },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    // Neutral unread dot is exposed to a11y as "Unread".
    expect(screen.getByLabelText("Unread")).toBeInTheDocument();
    // Message text is bolder on unread rows.
    expect(container.querySelector("p.font-semibold")).not.toBeNull();
  });

  it("renders READ rows without the unread dot or bolder weight", () => {
    const item = makeNotif({
      type: "FRIEND_REQUEST_INBOUND",
      status: "READ",
      payload: { fromUser: { name: "Simon" } },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.queryByLabelText("Unread")).not.toBeInTheDocument();
    expect(container.querySelector("p.font-semibold")).toBeNull();
  });

  /*
   * This used to assert the opposite: "renders system icons on a NEUTRAL grey
   * circle, not a brand/semantic tint". That was the right call for a bell
   * carrying reactions and mentions, where colour is decoration and a column
   * of coloured dots is noise.
   *
   * It stopped being right once the same list started carrying refunds,
   * failed payouts, disputes and deadlines. A member scanning twenty rows has
   * to find the one that costs money, and shape alone does not do that at
   * 40px. So tone is honoured again -- as four semantic states, never the
   * brand hue, which is the half of the original decision that still holds
   * and is pinned by the test below.
   */
  it("tints a system icon by what HAPPENED", () => {
    const item = makeNotif({
      type: "POST_REMOVED_FROM_COMMUNITY",
      payload: { community: { name: "Desconversados" } },
    });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    const circle = container.querySelector("svg")?.parentElement as HTMLElement;
    // A removal is critical, so red — not the old flat grey.
    expect(circle.style.background).toMatch(/166,\s*50,\s*50/);
    expect(circle.style.background).not.toMatch(/128,\s*128,\s*128/);
  });

  it("never takes a row's tone from the community's brand colour", () => {
    /*
     * The half of the neutral decision that still stands, and the reason
     * these five values are hardcoded rather than read from a custom
     * property: a community whose brand is red must not have every
     * notification read as critical. Colour here means state, not whose
     * product it is.
     */
    const item = makeNotif({ type: "LISTING_APPROVED", payload: { itemName: "A thing" } });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    const circle = container.querySelector("svg")?.parentElement as HTMLElement;
    expect(circle.style.background).not.toContain("--brand");
    expect(circle.style.background).toMatch(/47,\s*125,\s*79/); // approved is green
  });

  it("hovers only on a row that goes somewhere", () => {
    /*
     * The row set `transition-colors` and a pointer and never defined a hover
     * background, so the transition had nothing to transition. Gating it on
     * interactivity is the point rather than a detail: while every row looked
     * identically clickable, each click that did nothing taught the member
     * that the bell is decorative.
     */
    const dead = makeNotif({ type: "LISTING_APPROVED", payload: { itemName: "A thing" } });
    const { container } = render(<NotificationRow item={dead} adapter={{}} now={now} />);
    const row = container.firstElementChild as HTMLElement;
    expect(row.getAttribute("role")).not.toBe("button");
    expect(row.className).not.toContain("cursor-pointer");
  });

  it("shows the mute button on a post-group ONLY when onMuteThread is provided, and fires it with the postId", () => {
    const groups = groupNotifications([
      makeNotif({ id: "n2", type: "POST_REACTED", payload: { postId: "p1", reactorName: "Ana" } }),
      makeNotif({ id: "n1", type: "POST_REACTED", payload: { postId: "p1", reactorName: "Becky" } }),
    ]);
    const group = groups[0] as NotificationGroup;
    expect(group.isGroup).toBe(true);

    const onMuteThread = vi.fn();
    const onPostClick = vi.fn();
    const { rerender } = render(
      <NotificationRow item={group} adapter={{ onPostClick }} onMuteThread={onMuteThread} now={now} />,
    );
    const muteBtn = screen.getByLabelText("Mute this thread");
    fireEvent.click(muteBtn);
    expect(onMuteThread).toHaveBeenCalledWith("p1");
    // Clicking mute must NOT also trigger the row's deep-link.
    expect(onPostClick).not.toHaveBeenCalled();

    // Prop absent → no mute button (backward compatible).
    rerender(<NotificationRow item={group} adapter={{ onPostClick }} now={now} />);
    expect(screen.queryByLabelText("Mute this thread")).not.toBeInTheDocument();
  });

  it("stacks at most 3 grouped avatars and shows a '+N' overflow chip", () => {
    const groups = groupNotifications([
      makeNotif({ id: "n5", type: "POST_REACTED", payload: { postId: "p1", reactorName: "Ana" } }),
      makeNotif({ id: "n4", type: "POST_REACTED", payload: { postId: "p1", reactorName: "Becky" } }),
      makeNotif({ id: "n3", type: "POST_REACTED", payload: { postId: "p1", reactorName: "Carl" } }),
      makeNotif({ id: "n2", type: "POST_REACTED", payload: { postId: "p1", reactorName: "Dee" } }),
      makeNotif({ id: "n1", type: "POST_REACTED", payload: { postId: "p1", reactorName: "Eve" } }),
    ]);
    const group = groups[0] as NotificationGroup;
    render(<NotificationRow item={group} adapter={{}} now={now} />);
    // 5 distinct actors → 3 avatars shown + "+2".
    expect(screen.getByText("+2")).toBeInTheDocument();
  });

  // ─── APP_NOTIFICATION (app platform P2.6) ────────────────────────
  //
  // The only type whose copy comes from a third party rather than from the
  // platform, which makes it the only one where the payload is untrusted input
  // rather than data we produced. Two things matter: the app's words reach the
  // member intact and attributed, and the app's LINK cannot become script
  // execution inside the community's own UI.

  it("renders an app's own title and names the app that sent it", () => {
    const item = makeNotif({
      type: "APP_NOTIFICATION",
      payload: { title: "Your check-in is ready", body: "Two minutes, promise.", appName: "Start Here" },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Your check-in is ready")).toBeInTheDocument();
    expect(screen.getByText(/Start Here/)).toBeInTheDocument();
    expect(screen.getByText(/Two minutes, promise\./)).toBeInTheDocument();
    // Never the generic fallback — that was the whole point of adding a case.
    expect(screen.queryByText(/New activity/i)).not.toBeInTheDocument();
  });

  it("renders without an appName rather than printing an empty separator", () => {
    const item = makeNotif({
      type: "APP_NOTIFICATION",
      payload: { title: "Heads up" },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("Heads up")).toBeInTheDocument();
    expect(screen.queryByText(/·\s*$/)).not.toBeInTheDocument();
  });

  it("navigates to the app's link via the adapter when one is wired", () => {
    const onUrlClick = vi.fn();
    const item = makeNotif({
      type: "APP_NOTIFICATION",
      payload: { title: "Step 2 unlocked", url: "/apps/start-here/step/2" },
    });
    const { container } = render(
      <NotificationRow item={item} adapter={{ onUrlClick }} now={now} />,
    );
    clickRow(container);
    expect(onUrlClick).toHaveBeenCalledWith("/apps/start-here/step/2");
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
    "//evil.com/phish",
  ])("refuses to navigate to %s", (badUrl) => {
    // The write endpoint rejects these too. This is the second gate: payloads
    // are free-form JSON in the DB, so the renderer cannot assume every row
    // came through that endpoint.
    const onUrlClick = vi.fn();
    const item = makeNotif({
      type: "APP_NOTIFICATION",
      payload: { title: "Click me", url: badUrl },
    });
    const { container } = render(
      <NotificationRow item={item} adapter={{ onUrlClick }} now={now} />,
    );
    // Inert, not merely unlistened-to: a refused URL must leave the row with
    // no click affordance at all, so it does not even look actionable.
    expect(clickRow(container)).toBe(false);
    expect(onUrlClick).not.toHaveBeenCalled();
  });

  it("does not navigate when the app supplied no link at all", () => {
    const onUrlClick = vi.fn();
    const item = makeNotif({
      type: "APP_NOTIFICATION",
      payload: { title: "Just so you know" },
    });
    const { container } = render(
      <NotificationRow item={item} adapter={{ onUrlClick }} now={now} />,
    );
    expect(clickRow(container)).toBe(false);
    expect(onUrlClick).not.toHaveBeenCalled();
  });

  it("never routes an app notification to a profile or community, even if the payload smuggles those keys", () => {
    // An app controls its payload. Without the early return in handleClick it
    // could set `communityTag` or an actor usertag and steer the click into a
    // platform destination it was never given a link to.
    const onCommunityClick = vi.fn();
    const onProfileClick = vi.fn();
    const item = makeNotif({
      type: "APP_NOTIFICATION",
      payload: { title: "Hi", communityTag: "some-community", actorUsertag: "someone" },
    });
    const { container } = render(
      <NotificationRow
        item={item}
        adapter={{ onCommunityClick, onProfileClick }}
        now={now}
      />,
    );
    clickRow(container);
    expect(onCommunityClick).not.toHaveBeenCalled();
    expect(onProfileClick).not.toHaveBeenCalled();
  });

  it("falls back to a generic activity row for an unknown type without dropping the record", () => {
    const item = makeNotif({
      type: "UNKNOWN_FUTURE_TYPE",
      payload: { actorName: "Ana" },
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText(/New activity/i)).toBeInTheDocument();
    expect(screen.getByText("Ana")).toBeInTheDocument();
  });

  it("renders relative time using the injected `now` for deterministic snapshots", () => {
    const item = makeNotif({
      type: "FRIEND_REQUEST_INBOUND",
      payload: { fromUser: { name: "Simon" } },
      createdAt: "2026-06-03T15:00:00.000Z", // 2 days before `now`
    });
    render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(screen.getByText("2 days ago")).toBeInTheDocument();
  });
});

/**
 * Host and seller activity (backend T-333). Seven rows for what members do
 * with something the reader runs.
 */
describe("NotificationRow — an assignment was sent (T-520)", () => {
  it("names the learner and the course, with the lesson as the snippet", () => {
    const { container } = render(
      <NotificationRow
        item={makeNotif({ type: "COURSE_LEARNER_ASSIGNMENT_SUBMITTED", payload: { itemName: "De Talento a Negocio", buyerName: "Ana", lessonTitle: "TAREA DÍA 1" } })}
        adapter={{}}
        now={now}
      />,
    );
    expect(container.textContent).toContain("Ana sent an assignment in De Talento a Negocio");
    expect(container.textContent).toContain("TAREA DÍA 1");
  });
});

describe("NotificationRow — host and seller activity", () => {
  const TYPES = [
    "EVENT_REGISTRATION_RECEIVED", "EVENT_ATTENDEE_CANCELLED", "DONATION_RECEIVED",
    "COURSE_LEARNER_STARTED", "COURSE_LEARNER_LESSON_COMPLETED", "COURSE_LEARNER_COMPLETED",
    "FILE_DOWNLOADED", "COURSE_LEARNER_ASSIGNMENT_SUBMITTED",
  ];

  it("never falls back to the generic row, even with an empty payload", () => {
    for (const type of TYPES) {
      const { container, unmount } = render(
        <NotificationRow item={makeNotif({ type, payload: {} })} adapter={{}} now={now} />,
      );
      expect(container.textContent, type).not.toMatch(/New activity/i);
      unmount();
    }
  });

  it("names a guest as a guest, a free RSVP as registered, a paid one as a ticket", () => {
    const guest = render(<NotificationRow item={makeNotif({ type: "EVENT_REGISTRATION_RECEIVED", payload: { itemName: "Sunset Hike", buyerName: null } })} adapter={{}} now={now} />);
    expect(guest.container.textContent).toMatch(/A guest registered for Sunset Hike/);
    guest.unmount();
    const paid = render(<NotificationRow item={makeNotif({ type: "EVENT_REGISTRATION_RECEIVED", payload: { itemName: "Sunset Hike", buyerName: "Ana", isPaid: true } })} adapter={{}} now={now} />);
    expect(paid.container.textContent).toMatch(/Ana bought a ticket for Sunset Hike/);
  });

  it("tells a withdrawn application from a cancelled place", () => {
    const app = render(<NotificationRow item={makeNotif({ type: "EVENT_ATTENDEE_CANCELLED", payload: { itemName: "Hike", buyerName: "Ana", wasApplication: true } })} adapter={{}} now={now} />);
    expect(app.container.textContent).toMatch(/Ana withdrew their application to Hike/);
    app.unmount();
    const place = render(<NotificationRow item={makeNotif({ type: "EVENT_ATTENDEE_CANCELLED", payload: { itemName: "Hike", buyerName: "Ana" } })} adapter={{}} now={now} />);
    expect(place.container.textContent).toMatch(/Ana cancelled their place at Hike/);
  });

  it("formats a donation from the smallest unit, once", () => {
    // The donation payload is RAW cents (unlike the sale rows, which arrive
    // pre-formatted): 1000 is ten euros, not a thousand and not ten cents.
    const { container } = render(
      <NotificationRow item={makeNotif({ type: "DONATION_RECEIVED", payload: { itemName: "Hike", buyerName: "Ana", amount: 1000, currency: "eur" } })} adapter={{}} now={now} locale="en-GB" />,
    );
    expect(container.textContent).toMatch(/Ana donated €10\.00 to Hike/);
  });

  it("puts the lesson title in the snippet of a lesson row", () => {
    const { container } = render(<NotificationRow item={makeNotif({ type: "COURSE_LEARNER_LESSON_COMPLETED", payload: { itemName: "Launch Kit", buyerName: "Ana", lessonTitle: "Pricing" } })} adapter={{}} now={now} />);
    // The snippet is printed inside curly quotes, as every snippet is.
    expect(container.textContent).toMatch(/Ana completed a lesson in Launch Kit/);
    expect(container.textContent).toContain("\u201cPricing\u201d");
  });

  it("names the file and the product of a download", () => {
    const { container } = render(<NotificationRow item={makeNotif({ type: "FILE_DOWNLOADED", payload: { itemName: "Launch Kit", buyerName: "Ana", fileName: "Workbook.pdf" } })} adapter={{}} now={now} />);
    expect(container.textContent).toMatch(/Ana downloaded Workbook\.pdf from Launch Kit/);
  });

  it("uses the host app's template when it has one", () => {
    const { container } = render(
      <NotificationRow
        item={makeNotif({ type: "COURSE_LEARNER_COMPLETED", payload: { itemName: "Launch Kit", buyerName: "Ana" } })}
        adapter={{}}
        now={now}
        labels={{ COURSE_LEARNER_COMPLETED: "{buyer} terminou {course}" }}
      />,
    );
    expect(container.textContent).toMatch(/Ana terminou Launch Kit/);
  });
});

describe("NotificationRow — membership activity for admins (backend T-335)", () => {
  const member = { fromUser: { id: "u1", usertag: "ana", name: "Ana" } };
  it.each([
    ["MEMBERSHIP_STARTED", { ...member, tierName: "Gold" }, /Ana joined on Gold/],
    ["MEMBERSHIP_RENEWED", { ...member, tierName: "Gold" }, /Ana renewed Gold/],
    ["MEMBERSHIP_TIER_CHANGED_ADMIN", { ...member, toTierName: "Silver" }, /Ana moved to Silver/],
    ["MEMBERSHIP_ENDED", { ...member, activity: "cancelled" }, /Ana cancelled their membership/],
    ["MEMBERSHIP_ENDED", { ...member, activity: "expired" }, /Ana's membership expired/],
    ["MEMBERSHIP_PAYMENT_FAILED_ADMIN", member, /Ana's membership payment failed/],
  ])("%s reads as the admin would say it", (type, payload, re) => {
    const { container } = render(<NotificationRow item={makeNotif({ type, payload })} adapter={{}} now={now} />);
    expect(container.textContent).toMatch(re);
  });

  it("opens the member's profile", () => {
    const onProfileClick = vi.fn();
    const { container } = render(
      <NotificationRow item={makeNotif({ type: "MEMBERSHIP_PAYMENT_FAILED_ADMIN", payload: member })} adapter={{ onProfileClick }} now={now} />,
    );
    expect(clickRow(container)).toBe(true);
    expect(onProfileClick).toHaveBeenCalledWith("ana");
  });
});

describe("NotificationRow — milestones (backend T-336)", () => {
  it.each([
    [{ kind: "sold_out", itemName: "Hike" }, /Hike is sold out/],
    [{ kind: "few_left", left: 3, itemName: "Hike" }, /Hike has 3 places left/],
    [{ kind: "few_left", left: 1, itemName: "Hike" }, /Hike has 1 place left/],
    [{ kind: "sales", count: 50, itemName: "Kit" }, /Kit reached 50 sales/],
    [{ kind: "completions", count: 10, itemName: "Kit" }, /10 people completed Kit/],
    [{ kind: "first_sale", itemName: "Kit" }, /You made your first sale: Kit/],
  ])("%o", (payload, re) => {
    const { container } = render(<NotificationRow item={makeNotif({ type: "MILESTONE_REACHED", payload })} adapter={{}} now={now} />);
    expect(container.textContent).toMatch(re);
    expect(container.textContent).not.toMatch(/!/);
  });
});

describe("burst grouping of host activity (backend T-337)", () => {
  const reg = (id: string, name: string | null, userId: string | null, day = "2026-06-05") =>
    makeNotif({ id, type: "EVENT_REGISTRATION_RECEIVED", createdAt: `${day}T1${id.length}:00:00.000Z`, payload: { itemId: "e1", itemName: "Hike", buyerName: name, buyerUserId: userId } });

  it("folds a day's registrations for one event into one row", () => {
    const items = groupNotifications([reg("a", "Ana", "u1"), reg("b", "Bo", "u2"), reg("c", "Cy", "u3")]);
    expect(items).toHaveLength(1);
    const { container } = render(<NotificationRow item={items[0] as NotificationGroup} adapter={{}} now={now} />);
    expect(container.textContent).toMatch(/registered for Hike/);
    expect(container.textContent).toMatch(/Ana/);
  });

  it("keeps different days apart", () => {
    expect(groupNotifications([reg("a", "Ana", "u1"), reg("b", "Bo", "u2", "2026-06-04")])).toHaveLength(2);
  });

  it("counts two guests as two people", () => {
    const items = groupNotifications([reg("a", null, null), reg("b", null, null)]);
    expect((items[0] as NotificationGroup).actors).toHaveLength(2);
  });
});

/** Made a co-host of somebody else's event (backend event.cohost_added). */
describe("NotificationRow — co-host added", () => {
  it("says who made you a co-host of what", () => {
    const { container } = render(
      <NotificationRow item={makeNotif({ type: "EVENT_COHOST_ADDED", payload: { itemName: "Food for Thought #1", buyerName: "Impact Hub Porto" } })} adapter={{}} now={now} />,
    );
    expect(container.textContent).toMatch(/Impact Hub Porto made you a co-host of Food for Thought #1/);
  });

  it("never falls back to the generic row, even with an empty payload", () => {
    const { container } = render(<NotificationRow item={makeNotif({ type: "EVENT_COHOST_ADDED", payload: {} })} adapter={{}} now={now} />);
    expect(container.textContent).not.toMatch(/New activity/i);
    expect(container.textContent).toMatch(/Someone made you a co-host of an event/);
  });
});


describe("a badge unlocked", () => {
  const renderRow = (payload: Record<string, unknown>) =>
    render(<NotificationRow item={makeNotif({ type: "BADGE_EARNED", payload })} adapter={{}} now={now} />).container.textContent ?? "";

  it("names the badge: Founding with its number, Premium, or the tier", () => {
    expect(renderRow({ badgeKind: "founding", foundingNumber: 1, url: "https://x.cobuntu.com/members/diogo" })).toContain("Badge unlocked: Founding Member No. 1");
    expect(renderRow({ badgeKind: "premium" })).toContain("Badge unlocked: Cobuntu Premium");
    expect(renderRow({ badgeKind: "tier", tierName: "Patron", communityName: "PBN" })).toContain("Badge unlocked: Patron");
    expect(renderRow({ badgeKind: "tier" })).toContain("You unlocked a badge");
  });
});

describe("the morning after an event (contacts)", () => {
  const renderRow = (payload: Record<string, unknown>) =>
    render(<NotificationRow item={makeNotif({ type: "CONTACTS_MORNING_AFTER", payload })} adapter={{}} now={now} />).container.textContent ?? "";

  it("counts the people you added there, or names the one", () => {
    expect(renderRow({ eventName: "Business Talks #60", count: 3, names: ["Clara", "Marta", "Rui"] }))
      .toContain("You met 3 people at Business Talks #60. Add a note while it's fresh.");
    expect(renderRow({ eventName: "Business Talks #60", count: 1, names: ["Clara"] }))
      .toContain("You met Clara at Business Talks #60. Add a note while it's fresh.");
  });

  it("never falls back to the generic row, even with an empty payload", () => {
    const text = renderRow({});
    expect(text).not.toMatch(/New activity/i);
    expect(text).toContain("You met new people yesterday.");
  });
});

describe("a bought gift after delivery", () => {
  const text = (type: string, payload: Record<string, unknown>) =>
    render(<NotificationRow item={makeNotif({ type, payload })} adapter={{}} now={now} />).container.textContent ?? "";

  it("opened: names the person and the gift, with fallbacks", () => {
    expect(text("GIFT_OPENED", { recipientName: "Ana Barros", itemName: "Workbook" })).toContain("Ana Barros opened your gift: Workbook");
    expect(text("GIFT_OPENED", { itemName: "Workbook" })).toContain("Your gift was opened: Workbook");
    expect(text("GIFT_OPENED", {})).toContain("Your gift was opened");
  });

  it("declined: says they were refunded", () => {
    expect(text("GIFT_DECLINED", { recipientName: "Ana Barros", itemName: "Workbook" })).toContain("Ana Barros passed on your gift: Workbook. You were refunded.");
    expect(text("GIFT_DECLINED", {})).toContain("Your gift was passed on. You were refunded.");
  });

  it("withdrawn: tells the recipient gently, with no reason", () => {
    const t = text("GIFT_WITHDRAWN", { itemName: "Workbook", giverName: "Diogo" });
    expect(t).toContain("Workbook is no longer available to you");
    expect(t).not.toMatch(/refund|charged|Diogo/i);
    expect(text("GIFT_WITHDRAWN", {})).toContain("A gift you had is no longer available to you");
  });

  it("never falls back to the generic row", () => {
    for (const type of ["GIFT_OPENED", "GIFT_DECLINED", "GIFT_WITHDRAWN"]) {
      expect(text(type, {})).not.toMatch(/New activity/i);
    }
  });
});

/**
 * Feed thread replies (T-512, FEED_THREAD_REPLY): someone replied in a feed
 * thread you are in. The row names the replier, says whether it was your post,
 * shows the reply, and a tap opens the thread (payload.postId).
 */
describe("NotificationRow — feed thread replies", () => {
  const payload = {
    replierName: "RV",
    replierUsertag: "rv",
    replierAvatarUrl: null,
    communityTag: "fsc",
    chapterId: "ch-a",
    messageId: "v-rv",
    postId: "v",
    text: "Sim! Para quando?",
  };

  it("says 'replied to your post' on your own post", () => {
    const item = makeNotif({ type: "FEED_THREAD_REPLY", payload: { ...payload, yourPost: true } });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toContain("RV replied to your post");
    expect(container.textContent).toContain("Sim! Para quando?");
  });

  it("says 'replied in a thread' otherwise", () => {
    const item = makeNotif({ type: "FEED_THREAD_REPLY", payload: { ...payload, yourPost: false } });
    const { container } = render(<NotificationRow item={item} adapter={{}} now={now} />);
    expect(container.textContent).toContain("RV replied in a thread");
    expect(container.textContent).not.toContain("New activity");
  });

  it("opens the thread's post", () => {
    const onPostClick = vi.fn();
    const item = makeNotif({ type: "FEED_THREAD_REPLY", payload: { ...payload, yourPost: true } });
    const { container } = render(<NotificationRow item={item} adapter={{ onPostClick }} now={now} />);
    expect(clickRow(container)).toBe(true);
    expect(onPostClick).toHaveBeenCalledWith("fsc", "v");
  });
});
