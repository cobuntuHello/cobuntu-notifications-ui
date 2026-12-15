/**
 * Where a notification takes you.
 *
 * ── The gap ────────────────────────────────────────────────────────────────
 *
 * Nine row types resolved no destination and did nothing when clicked: every
 * listing decision, every commerce row, course completion. A notification
 * whose whole job is to say something happened to a SPECIFIC thing should put
 * you in front of that thing, and while every row looked identically
 * clickable, each click that did nothing taught the member that the bell is
 * decorative.
 *
 * ── Why a path and not a new callback ──────────────────────────────────────
 *
 * The adapter could have grown `onProductClick`, `onSaleClick`,
 * `onListingClick` and so on, and every consumer would have had to implement
 * them. But it already has `onUrlClick`, already wired, already routing an
 * in-app path through the host's router rather than a page load. Building the
 * path here and handing it over keeps the package exactly as
 * router-agnostic as it is today and asks nothing of the host.
 *
 * ── The principle ──────────────────────────────────────────────────────────
 *
 * Land on the thing, in the state that allows the next action. A failed
 * payout goes to the payouts screen where the bank details are fixed, not to
 * a generic index. A rejected listing goes to the page where it is edited and
 * resubmitted, because that is the only screen with a remedy.
 *
 * Returns null where there is genuinely nowhere to go, and the row then
 * renders as non-interactive rather than inviting a click that does nothing.
 */

export interface DestinationInput {
  type: string;
  payload: Record<string, unknown>;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

/** /marketplace/<sku> or /events/<slug>, if the row knows which thing. */
function artifactPath(payload: Record<string, unknown>): string | null {
  const handle = str(payload.itemHandle);
  if (!handle) return null;
  return str(payload.itemType) === "event"
    ? `/events/${encodeURIComponent(handle)}`
    : `/marketplace/${encodeURIComponent(handle)}`;
}

/** The public page of a reviewed product or course, from a review payload. */
function reviewedItemPath(payload: Record<string, unknown>): string | null {
  if (str(payload.productType) === "COURSE") {
    const id = str(payload.productId);
    return id ? `/learning/${encodeURIComponent(id)}` : null;
  }
  const sku = str(payload.productSku) || str(payload.productId);
  return sku ? `/marketplace/${encodeURIComponent(sku)}` : null;
}

/**
 * The manage page of the item a row is about, on one of its views. An event
 * is /events/<slug>/manage, a course /learning/<id>/manage (the course routes
 * match on the id, never the sku), anything else /marketplace/<sku>/manage.
 * The slug or sku is `itemHandle`, resolved by the backend at read time; the
 * id is the fallback the event and course routes also accept.
 */
function managePath(payload: Record<string, unknown>, view: string): string | null {
  const id = str(payload.itemId);
  const handle = str(payload.itemHandle);
  if (str(payload.itemType) === "event") {
    const key = handle || id;
    return key ? `/events/${encodeURIComponent(key)}/manage?view=${view}` : null;
  }
  if (str(payload.productType) === "COURSE") {
    return id ? `/learning/${encodeURIComponent(id)}/manage?view=${view}` : null;
  }
  return handle ? `/marketplace/${encodeURIComponent(handle)}/manage?view=${view}` : null;
}

export function destinationFor({ type, payload }: DestinationInput): string | null {
  switch (type) {
    /*
     * A sale opens the product's Buyers view: who it was (name or email) and
     * what they answered on its form, which is what a seller asks next. The
     * personal ledger never lists a community's own sale, so a community
     * product's owner landed on a page without it. The ledger stays the
     * fallback for a row that cannot name its product.
     */
    case "SALE_COMPLETED":
      return managePath(payload, "buyers") ?? "/my-ledger";

    // ── A refund is about the money, so the ledger is the destination ─────
    case "SALE_REFUNDED":
      return "/my-ledger";

    /*
     * A referral row lands on the REFERRER's own tracker, not on the artifact.
     * They were told they earned something; the question that follows is "how
     * much, and when do I get it", which only that page answers. T-303.
     */
    case "REFERRAL_LINK_ASSIGNED":
    case "REFERRAL_LINK_ACTIVATED":
    case "REFERRAL_SALE":
      return "/my-referrals";

    // The OWNER's copy goes to the item's own money view instead: they are
    // being told about a sale of their thing, not about somebody's commission.
    case "REFERRAL_SALE_OWNER":
      return "/my-ledger";

    // The screen where the bank details are fixed. For PAYOUT_FAILED this is
    // the whole reason the notification exists.
    case "PAYOUT_CONFIRMED":
    case "PAYOUT_FAILED":
      return "/my-payouts";

    // A gift opens its one-time unwrap screen, which then opens the item.
    case "GIFT_RECEIVED": {
      const kind = str(payload.giftKind);
      const id = str(payload.giftId);
      return (kind === "product" || kind === "event") && id
        ? `/gifts/${kind}/${encodeURIComponent(id)}`
        : null;
    }

    // A gift the person BOUGHT: where the order and its gift state live.
    // GIFT_WITHDRAWN (to the recipient) has nowhere to go: it is gone.
    case "GIFT_OPENED":
    case "GIFT_DECLINED":
      return "/my-orders";

    // Added by a host (add-vs-gift.md): the item itself. A badge unlocked
    // (profile-badges.md): their own profile. Core sends the absolute link; the
    // path is what this app routes on.
    case "ITEM_ADDED":
    case "BADGE_EARNED": {
      const url = str(payload.url);
      if (!url) return null;
      try {
        const u = new URL(url);
        return u.pathname && u.pathname !== "/" ? `${u.pathname}${u.search}` : null;
      } catch {
        return url.startsWith("/") ? url : null;
      }
    }

    // The morning after an event (contacts-v2.md): the screen of the people
    // you added there, each with a note to fill in. Contacts without an event.
    case "CONTACTS_MORNING_AFTER": {
      const eventId = str(payload.eventId);
      return eventId ? `/contacts/met/${encodeURIComponent(eventId)}` : "/contacts";
    }

    // The receipt, the invoice and the download link all live together.
    case "PURCHASE_COMPLETED":
    case "REFUND_COMPLETED":
      return "/my-orders";

    // ── Event reviews ─────────────────────────────────────────────────────
    // A host lands on the event's Reviews tab, where they can reply or hide;
    // a reviewer lands on the reviews section of the event page.
    case "EVENT_REVIEW_RECEIVED": {
      const slug = str(payload.eventSlug) || str(payload.eventId);
      return slug ? `/events/${encodeURIComponent(slug)}/manage?view=reviews` : null;
    }
    case "EVENT_REVIEW_REPLIED": {
      const slug = str(payload.eventSlug) || str(payload.eventId);
      return slug ? `/events/${encodeURIComponent(slug)}#reviews` : null;
    }

    // ── Product and course reviews (unified reviews) ─────────────────────
    // A seller lands on the item's Reviews tab, where they can reply or hide
    // a comment; a reviewer lands on the reviews section of the item's page.
    // A course lives under /learning/<id>, anything else under /marketplace/<sku>.
    case "REVIEW_RECEIVED": {
      const base = reviewedItemPath(payload);
      return base ? `${base}/manage?view=reviews` : artifactPath(payload);
    }
    case "REVIEW_REPLIED": {
      const base = reviewedItemPath(payload);
      return base ? `${base}#reviews` : null;
    }

    // ── Land on the artifact ──────────────────────────────────────────────
    case "LISTING_APPROVED":
    case "LISTING_REQUESTED":
    case "LISTING_WITHDRAWN":
      return artifactPath(payload);

    /*
     * A decline or a deactivation is a dead end without somewhere to act, and
     * the public page is not that place -- it is either gone or unchanged.
     * The artifact page is still the best available landing: it is one step
     * from the manage view and it is a destination that definitely exists.
     */
    case "LISTING_REJECTED":
    case "LISTING_DEACTIVATED":
      return artifactPath(payload);

    // All three proposal rows are about one negotiation on one item.
    case "LISTING_PROPOSAL":
    case "LISTING_PROPOSAL_ACCEPTED":
    case "LISTING_PROPOSAL_REJECTED":
      return artifactPath(payload);

    // ── Courses ───────────────────────────────────────────────────────────
    // The learner's own shelf, where a finished course lives.
    case "COURSE_COMPLETED":
      return "/library";
    // The course itself: the row names a lesson, and opening an index would
    // make them hunt for it.
    case "COURSE_LESSON_PUBLISHED":
      return artifactPath(payload) ?? "/library";

    // ── Approvals ─────────────────────────────────────────────────────────
    // The decider needs the thing they are deciding about.
    case "APPROVAL_REQUESTED":
      return artifactPath(payload);
    // The requester's own side of it: their orders, where the request sits.
    case "APPROVAL_REQUEST_SENT":
    case "APPROVAL_DECIDED":
      return artifactPath(payload) ?? "/my-orders";

    /*
     * Downloads. The seller's remedy is raising the cap, which lives on the
     * product's manage screen; until this package is told that route, the
     * product page is the honest landing rather than a guess at an admin URL.
     */
    case "DOWNLOAD_LIMIT_REACHED":
      return artifactPath(payload);

    // ── Host and seller activity (backend T-333) ──────────────────────────
    // Each lands on the manage view where the reader sees the person: the
    // attendee list, the buyers, or the ledger for a donation.
    case "EVENT_REGISTRATION_RECEIVED":
    case "EVENT_ATTENDEE_CANCELLED":
    // Luma let somebody in at 0: the attendee list, where the row says so.
    case "LUMA_TICKET_UNPAID":
      return managePath(payload, "attendees");
    case "DONATION_RECEIVED":
      return managePath(payload, "ledger");
    // You were made a co-host: the event's manage overview, where you now are.
    case "EVENT_COHOST_ADDED":
      return managePath(payload, "overview");
    // Milestones (backend T-336): an event's attendees, a product's buyers;
    // a first sale has no single item page worth more than the ledger.
    case "MILESTONE_REACHED":
      if (str(payload.kind) === "first_sale") return "/my-ledger";
      return managePath(payload, str(payload.itemType) === "event" ? "attendees" : "buyers");
    // T-520: straight to the course's Submissions tab, where the work is.
    case "COURSE_LEARNER_ASSIGNMENT_SUBMITTED":
      return managePath(payload, "submissions");
    case "COURSE_LEARNER_STARTED":
    case "COURSE_LEARNER_LESSON_COMPLETED":
    case "COURSE_LEARNER_COMPLETED":
    case "FILE_DOWNLOADED":
      return managePath(payload, "buyers");

    default:
      return null;
  }
}
