import React, { ReactNode } from "react";
import type { Notification, NotificationsAdapter } from "../types";
import { Avatar } from "./Avatar";
import {
  NotificationAvatarBadge,
  renderActorNames,
  type NotificationActorView,
} from "./NotificationAvatarBadge";
import { VerifiedBadge } from "./VerifiedBadge";
import { formatTimeAgo } from "../utils/formatTimeAgo";
import { cleanMentionMarkup } from "../utils/cleanMentionMarkup";
import { formatGroupSummary, type NotificationGroup } from "../utils/groupNotifications";
import { destinationFor } from "../utils/notificationDestination";

interface NotificationRowProps {
  item: Notification | NotificationGroup;
  adapter: NotificationsAdapter;
  renderAvatar?: (props: { name: string; imageUrl: string | null; size: number }) => React.ReactNode;
  /** Test-injection hook for deterministic relative-time formatting. */
  now?: Date;
  /**
   * Optional "mute this thread" affordance. When provided AND the row is
   * a post-group (carries a postId), a small bell-off icon-button renders
   * that calls this with the postId (network is the consumer's concern —
   * the package only fires the callback). Absent ⇒ no button (backward
   * compatible; existing consumers keep today's behavior untouched).
   */
  onMuteThread?: (postId: string) => void;
  /**
   * Translated message templates, keyed by notification type. Optional: with
   * none, the rows read exactly as they do today. See NotificationLabels.
   */
  labels?: NotificationLabels;
  /**
   * BCP-47 tag, used for plural agreement and list punctuation. Omitted,
   * Intl falls back to the runtime default.
   */
  locale?: string;
}

/** Unread if the record's status says so, else fall back to readAt absence. */
function isRecordUnread(n: Notification): boolean {
  if (n.status) return n.status === "UNREAD";
  return !n.readAt;
}

/**
 * Type-aware notification row. Replaces the cobuntu-community-app
 * pre-package pattern that flattened every type to a single `message`
 * string — this dispatcher keeps the BE payload structured, bolds
 * actor + community names, attaches type-specific icon overlays, and
 * wires per-type click destinations through the adapter callbacks.
 *
 * Keep the type coverage in sync with services/core/prisma/schema.prisma
 * `NotificationType` enum + packages/widgets vanilla-JS formatter.
 */
export function NotificationRow({ item, adapter, renderAvatar, now, onMuteThread, labels, locale }: NotificationRowProps) {
  const [expanded, setExpanded] = React.useState(false);
  const isGroup = "isGroup" in item && item.isGroup === true;
  const group = isGroup ? (item as NotificationGroup) : null;
  const n = group ? group.notifications[0] : (item as Notification);
  const payload = (n.payload || {}) as Record<string, unknown>;
  const groupActors = group ? group.actors : null;

  // Unread from the record's status (group = unread if ANY child is).
  const isUnread = group ? group.notifications.some(isRecordUnread) : isRecordUnread(n);

  // A MIXED group (reactions + comments + …) summarizes by kind counts;
  // a single-kind group keeps the existing "<names> reacted …" phrasing.
  const kindCounts = group?.kindCounts ?? [];
  const isMixedGroup = kindCounts.length > 1;

  // ─── Actor resolution ───────────────────────────────────────────
  // Each notification type stores actor fields under different keys.
  // The legacy panel + the widget bundle resolve via the same per-type
  // dispatch, so this branch is the canonical source of truth.

  // Some consumers' API layer flattens a `n.actor` projection onto the
  // row for FE convenience. When type-specific payload keys aren't
  // populated we fall back to it before settling on "Someone".
  const rowActor = (n as any).actor as
    | { name?: string | null; usertag?: string | null; profileImage?: string | null; avatarUrl?: string | null; isVerified?: boolean | null }
    | null
    | undefined;
  const fallbackName = rowActor?.name || (payload.actorName as string | undefined) || "Someone";
  const fallbackUsertag = rowActor?.usertag || (payload.actorUsertag as string | undefined) || null;
  const fallbackImage = rowActor?.profileImage || rowActor?.avatarUrl
    || (payload.actorImage as string | undefined)
    || (payload.actorImageUrl as string | undefined)
    || null;
  const fallbackVerified = rowActor?.isVerified ?? null;

  const actor: NotificationActorView = (() => {
    switch (n.type) {
      case "FRIEND_REQUEST_INBOUND": {
        const u = payload.fromUser as Record<string, unknown> | undefined;
        return {
          name: (u?.name as string) || (u?.usertag as string) || fallbackName,
          usertag: (u?.usertag as string) || fallbackUsertag,
          imageUrl: (u?.avatarUrl as string) || (u?.profileImage as string) || fallbackImage,
          isVerified: (u?.isVerified as boolean) ?? fallbackVerified,
        };
      }
      case "FRIEND_REQUEST_ACCEPTED":
      case "FRIENDSHIP_CONFIRMED": {
        const u = payload.byUser as Record<string, unknown> | undefined;
        return {
          name: (u?.name as string) || (u?.usertag as string) || fallbackName,
          usertag: (u?.usertag as string) || fallbackUsertag,
          imageUrl: (u?.avatarUrl as string) || (u?.profileImage as string) || fallbackImage,
          isVerified: (u?.isVerified as boolean) ?? fallbackVerified,
        };
      }
      case "MEMBERSHIP_REQUEST": {
        // `applicant` is what the backend writes, with a name even when the
        // person has no account (a form or landing-page request).
        const u = (payload.applicant as Record<string, unknown> | undefined)
          || (payload.fromUser as Record<string, unknown> | undefined)
          || (payload.byUser as Record<string, unknown> | undefined);
        return {
          name: (u?.name as string) || fallbackName,
          usertag: (u?.usertag as string) || fallbackUsertag,
          imageUrl: (u?.avatarUrl as string) || (u?.profileImage as string) || fallbackImage,
          isVerified: (u?.isVerified as boolean) ?? fallbackVerified,
        };
      }
      case "MEMBER_JOINED":
      case "MEMBERSHIP_STARTED":
      case "MEMBERSHIP_RENEWED":
      case "MEMBERSHIP_TIER_CHANGED_ADMIN":
      case "MEMBERSHIP_ENDED":
      case "MEMBERSHIP_PAYMENT_FAILED_ADMIN": {
        const u = payload.fromUser as Record<string, unknown> | undefined;
        return {
          name: (u?.name as string) || (u?.usertag as string) || fallbackName,
          usertag: (u?.usertag as string) || fallbackUsertag,
          imageUrl: (u?.avatarUrl as string) || (u?.profileImage as string) || fallbackImage,
          isVerified: (u?.isVerified as boolean) ?? fallbackVerified,
        };
      }
      case "MEMBERSHIP_CONFIRMED": {
        // No person to show here — it's the viewer's OWN membership, not
        // someone else's action. Unlike MEMBERSHIP_REQUEST (an applicant a
        // leader is reviewing), there is no byUser/applicant in this
        // payload, so this used to always fall through to the generic
        // default avatar. Show the community's own icon instead.
        const from = (payload.fromCommunity as Record<string, unknown> | undefined)
          || (payload.community as Record<string, unknown> | undefined);
        const communityName = (from?.name as string) || (payload.communityName as string) || fallbackName;
        return {
          name: communityName,
          usertag: null,
          imageUrl: (from?.iconUrl as string) || (payload.communityIconUrl as string) || null,
          isVerified: false,
        };
      }
      case "POST_REACTED":
        return {
          name: (payload.reactorName as string) || (payload.likerName as string) || fallbackName,
          usertag: (payload.reactorUsertag as string) || (payload.likerUsertag as string) || fallbackUsertag,
          imageUrl: (payload.reactorAvatarUrl as string) || (payload.likerAvatarUrl as string) || fallbackImage,
          isVerified: (payload.reactorIsVerified as boolean) || (payload.likerIsVerified as boolean) || fallbackVerified,
        };
      case "POST_COMMENTED":
        return {
          name: (payload.commenterName as string) || fallbackName,
          usertag: (payload.commenterUsertag as string) || fallbackUsertag,
          imageUrl: (payload.commenterAvatarUrl as string) || fallbackImage,
          isVerified: (payload.commenterIsVerified as boolean) ?? fallbackVerified,
        };
      case "POST_COMMENT_REPLY":
      // Feed thread reply (T-512): same replier* keys.
      case "FEED_THREAD_REPLY":
        return {
          name: (payload.replierName as string) || fallbackName,
          usertag: (payload.replierUsertag as string) || fallbackUsertag,
          imageUrl: (payload.replierAvatarUrl as string) || fallbackImage,
          isVerified: (payload.replierIsVerified as boolean) ?? fallbackVerified,
        };
      case "POST_COMMENT_LIKED":
        return {
          name: (payload.likerName as string) || fallbackName,
          usertag: (payload.likerUsertag as string) || fallbackUsertag,
          imageUrl: (payload.likerAvatarUrl as string) || fallbackImage,
          isVerified: (payload.likerIsVerified as boolean) ?? fallbackVerified,
        };
      case "POST_MENTIONED":
      case "FEED_MENTIONED": {
        const author = payload.author as Record<string, unknown> | undefined;
        return {
          name: (author?.name as string) || fallbackName,
          usertag: (author?.usertag as string) || fallbackUsertag,
          imageUrl: (author?.avatarUrl as string) || (author?.profileImage as string) || fallbackImage,
          isVerified: (author?.isVerified as boolean) ?? fallbackVerified,
        };
      }
      default:
        return {
          name: fallbackName,
          usertag: fallbackUsertag,
          imageUrl: fallbackImage,
          isVerified: fallbackVerified,
        };
    }
  })();

  // ─── Community resolution ───────────────────────────────────────
  const community: { name?: string | null; communityTag?: string | null; iconUrl?: string | null } = (() => {
    const c = payload.community as Record<string, unknown> | undefined;
    const from = payload.fromCommunity as Record<string, unknown> | undefined;
    const src = from || c;
    return {
      name: (src?.name as string) || (payload.communityName as string) || null,
      communityTag: (src?.communityTag as string) || (payload.communityTag as string) || null,
      iconUrl: (src?.iconUrl as string) || null,
    };
  })();

  // ─── Routing target ─────────────────────────────────────────────
  const postId = (payload.postId as string) || (payload.messageId as string) || null;
  const handleClick = () => {
    // An app-supplied destination wins over the platform routing below: the
    // row has no post, profile, or community to fall back to, and the app is
    // the only thing that knows where its notification points.
    if (n.type === "APP_NOTIFICATION") {
      const target = safeNotificationUrl(payload.url);
      if (!target) return;
      if (adapter.onUrlClick) {
        adapter.onUrlClick(target);
      } else if (typeof window !== "undefined") {
        window.location.assign(target);
      }
      return;
    }
    /*
     * A platform destination, built from the payload and handed to the same
     * callback an app-supplied link uses. Placed after APP_NOTIFICATION
     * (whose own URL wins) and before the post/profile fallbacks, which are
     * for the social rows that have no artifact of their own.
     */
    const destination = destinationFor({ type: n.type, payload });
    if (destination) {
      if (adapter.onUrlClick) {
        adapter.onUrlClick(destination);
      } else if (typeof window !== "undefined") {
        window.location.assign(destination);
      }
      return;
    }
    if (postId && community.communityTag && adapter.onPostClick) {
      adapter.onPostClick(community.communityTag, postId);
      return;
    }
    if (postId && adapter.onPostClick) {
      adapter.onPostClick(undefined, postId);
      return;
    }
    if (actor.usertag && adapter.onProfileClick && shouldRouteToProfile(n.type)) {
      adapter.onProfileClick(actor.usertag);
      return;
    }
    // A request from someone with no account has no profile: its decision
    // lives on the community's members page.
    if (n.type === "MEMBERSHIP_REQUEST" && community.communityTag && adapter.onMembersListClick) {
      adapter.onMembersListClick(community.communityTag);
      return;
    }
    if (community.communityTag && adapter.onCommunityClick) {
      adapter.onCommunityClick(community.communityTag);
      return;
    }
  };

  // ─── Build the message JSX ──────────────────────────────────────
  // Mixed groups get a count summary ("12 reactions and 3 comments on
  // your post"); everything else goes through the per-type builder.
  const built: BuiltMessage = isMixedGroup
    ? {
        messageNode: (
          <>
            <span className="font-medium">{formatGroupSummary(kindCounts, { locale, labels })}</span>
            <span style={{ opacity: 0.6 }}> on your post</span>
          </>
        ),
        isClickable: true,
      }
    : buildMessage({
        type: n.type,
        actor,
        actorImage: actor.imageUrl,
        community,
        payload,
        groupActors,
        labels,
        locale,
        renderAvatar,
      });
  const { messageNode, snippet, overlay, overlayTone, iconOnly } = built;
  /*
   * A row is clickable if its own case says so OR a destination resolves.
   * Nine types previously said `isClickable: false` because there was
   * nowhere to go; they now become live the moment the payload carries the
   * handle, and stay dead when it does not -- so the hover never promises a
   * click that would do nothing.
   */
  const isClickable =
    built.isClickable || destinationFor({ type: n.type, payload }) !== null;

  // ─── Friend-request rows get inline accept/reject actions ───────
  const isFriendRequestInbound = n.type === "FRIEND_REQUEST_INBOUND";
  // So do membership requests from an account. One without an account (a
  // form or landing-page request) opens the members page instead.
  const applicantId = (payload.applicant as Record<string, unknown> | undefined)?.id
    ?? (payload.fromUser as Record<string, unknown> | undefined)?.id;
  const isDecidableMembershipRequest = n.type === "MEMBERSHIP_REQUEST"
    && !!payload.requestId && !!applicantId
    && !!adapter.onAcceptMembershipRequest && !!adapter.onRejectMembershipRequest;

  // ─── Mute affordance (UI + callback only, no network) ───────────
  const showMute = !!group && !!postId && !!onMuteThread;
  const muteButton = showMute ? (
    <button
      type="button"
      aria-label="Mute this thread"
      onClick={(e) => {
        e.stopPropagation();
        onMuteThread!(postId!);
      }}
      className="shrink-0 rounded-full p-1 cursor-pointer"
      style={{ color: "var(--text-color, currentColor)", opacity: 0.4, background: "transparent" }}
    >
      <BellOffIcon />
    </button>
  ) : null;

  /*
   * The artifact thumbnail: what this notification is ABOUT.
   *
   * ── Why a second image ─────────────────────────────────────────────────
   *
   * The leading tile answers "who", the trailing one answers "which thing".
   * They are genuinely different questions, which is why Instagram carries
   * both, and the bell needs it more than a social feed does: a member with
   * four listings reading "Your product The Positioning Workbook was
   * approved" has to parse a name to work out which of their things moved.
   * A cover answers it before the sentence is read.
   *
   * Almost every commerce row is about an artifact -- a product, an event, a
   * course -- so this covers sales, refunds, approvals, reviews, downloads
   * and the whole listing family from one field.
   *
   * ── Optional, and quiet when absent ────────────────────────────────────
   *
   * `itemImageUrl` is resolved at read time by the backend rather than
   * stored in the payload, because an image URL written months ago is wrong
   * the moment somebody changes their banner. A row without one renders
   * exactly as it did before: no placeholder, no gap, no reserved space.
   */
  const itemImageUrl = (payload.itemImageUrl as string) || (payload.productImageUrl as string) || null;
  const thumbnail = itemImageUrl ? (
    <img
      src={itemImageUrl}
      alt=""
      aria-hidden="true"
      className="shrink-0 object-cover"
      style={{
        width: 40,
        height: 40,
        /* Squircle, not a circle: a circle reads as a person, and the whole
           point of this image is that it is NOT the person -- the round
           avatar is already doing that job 300px to the left. */
        borderRadius: 8,
        background: "rgba(128,128,128,0.10)",
      }}
      /* A dead banner URL must not leave a broken-image glyph in the bell. */
      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
    />
  ) : null;

  const trailing = muteButton || isUnread || thumbnail ? (
    <div className="flex items-center gap-2 shrink-0">
      {muteButton}
      {isUnread && (
        <span
          role="img"
          aria-label="Unread"
          className="rounded-full shrink-0"
          style={{ width: 8, height: 8, background: "rgba(128,128,128,0.9)" }}
        />
      )}
      {thumbnail}
    </div>
  ) : null;

  // ─── Expandable sub-rows ("Show all") ───────────────────────────
  const canExpand = !!group && group.notifications.length > 1;

  return (
    <div>
      <Row
        onClick={isClickable ? handleClick : undefined}
        leadingIcon={
          iconOnly ?? (
            <NotificationAvatarBadge
              actors={groupActors ? toActorViews(groupActors) : [actor]}
              overlay={overlay}
              overlayClassName={overlayTone ? overlayToneClass(overlayTone) : ""}
              renderAvatar={renderAvatar}
            />
          )
        }
        message={messageNode}
        snippet={snippet}
        createdAt={n.createdAt}
        now={now}
        isUnread={isUnread}
        trailing={trailing}
        footer={
          isFriendRequestInbound ? (
            <FriendRequestActions
              notification={n}
              onAccept={adapter.onAcceptFriendRequest}
              onReject={adapter.onRejectFriendRequest}
            />
          ) : isDecidableMembershipRequest ? (
            <FriendRequestActions
              notification={n}
              onAccept={adapter.onAcceptMembershipRequest}
              onReject={adapter.onRejectMembershipRequest}
            />
          ) : null
        }
      />
      {canExpand && (
        <div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
            className="text-xs font-medium py-1 cursor-pointer"
            style={{
              paddingLeft: "3.25rem",
              paddingRight: "1rem",
              color: "var(--text-color, currentColor)",
              opacity: 0.6,
              background: "transparent",
            }}
          >
            {expanded ? "Hide" : `Show all ${group!.notifications.length}`}
          </button>
          {expanded && (
            <div
              className="mt-1"
              style={{ marginLeft: "1.25rem", borderLeft: "2px solid rgba(128,128,128,0.15)" }}
            >
              {group!.notifications.map((sub) => (
                <NotificationRow
                  key={sub.id}
                  item={sub}
                  adapter={adapter}
                  renderAvatar={renderAvatar}
                  now={now}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Subcomponents ────────────────────────────────────────────────

function Row({
  onClick,
  leadingIcon,
  message,
  snippet,
  createdAt,
  now,
  footer,
  trailing,
  isUnread,
}: {
  onClick?: () => void;
  leadingIcon: ReactNode;
  message: ReactNode;
  snippet?: string;
  createdAt: string;
  now?: Date;
  footer?: ReactNode;
  trailing?: ReactNode;
  isUnread?: boolean;
}) {
  const interactive = !!onClick;
  const [hovered, setHovered] = React.useState(false);
  return (
    <div
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      onKeyDown={interactive ? (e) => (e.key === "Enter" || e.key === " ") && onClick?.() : undefined}
      /*
       * Hover, and ONLY where the row leads somewhere.
       *
       * This used to set `transition-colors` and a pointer and then never
       * define a hover background, so the transition had nothing to
       * transition -- the class was right there in the markup and nothing
       * happened on screen.
       *
       * Gating it on `interactive` is the point rather than a detail: nine
       * row types resolve no destination today, and while every row looked
       * identically clickable, each click that did nothing taught the member
       * that the bell is decorative. A row that cannot go anywhere should not
       * invite the click.
       */
      className={`block px-4 py-2.5 transition-colors ${interactive ? "cursor-pointer" : ""}`}
      onMouseEnter={interactive ? () => setHovered(true) : undefined}
      onMouseLeave={interactive ? () => setHovered(false) : undefined}
      // Unread treatment is NEUTRAL (no brand color): a subtle grey fill
      // + bolder text + a grey dot, so it also reads on mobile.
      style={{
        background: hovered
          ? "rgba(128,128,128,0.11)"
          : isUnread
            ? "rgba(128,128,128,0.06)"
            : "transparent",
      }}
    >
      <div className="flex items-center gap-3">
        {leadingIcon}
        <div className="flex-1 min-w-0">
          <p className={`text-sm leading-snug line-clamp-2 ${isUnread ? "font-semibold" : ""}`}>{message}</p>
          {snippet && (
            <p className="text-xs mt-0.5 line-clamp-1" style={{ opacity: 0.55 }}>
              &ldquo;{snippet}&rdquo;
            </p>
          )}
          <p className="text-xs mt-0.5" style={{ opacity: 0.45 }}>
            {formatTimeAgo(createdAt, now)}
          </p>
        </div>
        {trailing}
      </div>
      {footer}
    </div>
  );
}

function FriendRequestActions({
  notification,
  onAccept,
  onReject,
}: {
  notification: Notification;
  onAccept?: (n: Notification) => Promise<void>;
  onReject?: (n: Notification) => Promise<void>;
}) {
  const [pending, setPending] = React.useState(false);
  const wrap = async (fn?: (n: Notification) => Promise<void>) => {
    if (!fn || pending) return;
    setPending(true);
    try {
      await fn(notification);
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="flex items-center gap-2 mt-3 mb-1" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        disabled={pending}
        onClick={() => wrap(onAccept)}
        className="h-7 px-3 text-xs font-semibold rounded-md disabled:opacity-50 cursor-pointer"
        style={{
          background: "var(--brand-color, #1d9bf0)",
          color: "var(--primary-btn-text, #fff)",
        }}
      >
        Accept
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => wrap(onReject)}
        className="h-7 px-3 text-xs font-semibold rounded-md disabled:opacity-50 cursor-pointer"
        style={{
          background: "rgba(128,128,128,0.12)",
          color: "var(--text-color, currentColor)",
        }}
      >
        Decline
      </button>
    </div>
  );
}

// ─── Per-type message builder ──────────────────────────────────────

interface BuildMessageInput {
  type: string;
  actor: NotificationActorView;
  actorImage: string | null | undefined;
  community: { name?: string | null; communityTag?: string | null; iconUrl?: string | null };
  payload: Record<string, unknown>;
  groupActors: NotificationActorView[] | null;
  labels?: NotificationLabels;
  locale?: string;
  /** Threaded through so a composite tile uses the host's own avatar. */
  renderAvatar?: (props: { name: string; imageUrl: string | null; size: number }) => React.ReactNode;
}

/**
 * Message templates for the bell rows, keyed by notification type.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 *
 * Every row in this file was hardcoded English. The community app ships in 24
 * locales and its notification SETTINGS screen is fully translated, so a
 * Portuguese member could read "A new lesson in a course you bought" in
 * settings and then open the bell and be told "was added to" in English. The
 * package was the one place in that loop with no way in for copy.
 *
 * A template is a sentence with {named} slots:
 *
 *   SALE_COMPLETED: "{buyer} bought {product}"
 *
 * Literal text renders muted, a slot renders emphasised, and a slot whose
 * value is already a node (an actor name followed by a verified badge) renders
 * as-is. That is the whole contract -- no ICU, no plurals -- because every
 * string here is one short sentence with substitutions and anything richer
 * belongs in the host app, not in a shared row renderer.
 *
 * Entirely optional. A consumer that passes nothing gets exactly the English
 * it gets today, and a map missing a key falls back to that key's English, so
 * a locale can be translated a row at a time rather than all at once.
 *
 * Keys carry a variant suffix where one sentence has two shapes -- a sale with
 * a known amount and one without are different sentences, not one sentence
 * with an empty slot, and translators need both.
 *
 * ── The aggregate surfaces ──────────────────────────────────────────────────
 *
 * Two places do not take a whole sentence, because they ASSEMBLE one:
 * `formatGroupSummary` ("3 reactions and 2 comments") and `renderActorNames`
 * ("Alex, Sam and 3 others"). Both take their nouns from this same map, but
 * keyed by PLURAL CATEGORY rather than by a template:
 *
 *   group_reaction_one / group_reaction_other / group_reaction_few / …
 *   actors_others_one  / actors_others_other  / …
 *   actors_someone, group_countedNoun
 *
 * The category comes from Intl.PluralRules for the locale, and the list
 * punctuation from Intl.ListFormat, so a language with three or six plural
 * forms gets correct agreement instead of the nearest English approximation.
 * A host that supplies none of these keeps the English built into
 * utils/intlText.
 */
export type NotificationLabels = Record<string, string>;

/**
 * Render one template.
 *
 * Splits on the {slot} tokens and keeps the literal chunks muted, which is
 * what preserves the existing look: before this, each case hand-assembled the
 * same muted/bold alternation inline.
 */
function renderTemplate(
  template: string,
  values: Record<string, ReactNode>,
  muted: (text: string) => ReactNode,
  bold: (text: string) => ReactNode,
): ReactNode {
  const parts = template.split(/(\{[A-Za-z0-9_]+\})/g).filter((part) => part !== "");
  return (
    <>
      {parts.map((part, i) => {
        const slot = part.match(/^\{([A-Za-z0-9_]+)\}$/);
        if (!slot) return <React.Fragment key={i}>{muted(part)}</React.Fragment>;
        const value = values[slot[1]];
        return (
          <React.Fragment key={i}>
            {typeof value === "string" ? bold(value) : (value ?? null)}
          </React.Fragment>
        );
      })}
    </>
  );
}

interface BuiltMessage {
  messageNode: ReactNode;
  snippet?: string;
  /** Optional overlay icon for the avatar (heart, etc.). */
  overlay?: ReactNode;
  overlayTone?: "red" | "green" | "yellow" | "blue";
  /** If set, the row renders this in place of the avatar tile (single icon, no actor). */
  iconOnly?: ReactNode;
  isClickable: boolean;
}

function buildMessage({
  type,
  actor,
  community,
  payload,
  groupActors,
  labels,
  locale,
  renderAvatar,
}: BuildMessageInput): BuiltMessage {
  const muted = (text: string) => <span style={{ opacity: 0.6 }}>{text}</span>;
  const bold = (text: string) => <span className="font-medium">{text}</span>;

  /** A row's sentence: the host's template if it has one, else this file's. */
  const line = (key: string, fallback: string, values: Record<string, ReactNode> = {}) =>
    renderTemplate(labels?.[key] ?? fallback, values, muted, bold);

  /** The actor's name plus their verified badge, as one substitutable slot. */
  const actorSlot = (
    <>
      {bold(actor.name)}
      {actor.isVerified ? <VerifiedBadge /> : null}
    </>
  );

  switch (type) {
    case "FRIEND_REQUEST_INBOUND":
      return {
        messageNode: line("FRIEND_REQUEST_INBOUND", "{actor} sent you a friend request", {
          actor: actorSlot,
        }),
        isClickable: true,
      };

    case "FRIEND_REQUEST_ACCEPTED":
      return {
        messageNode: line("FRIEND_REQUEST_ACCEPTED", "{actor} accepted your friend request", {
          actor: actorSlot,
        }),
        isClickable: true,
      };

    case "FRIENDSHIP_CONFIRMED":
      return {
        messageNode: line("FRIENDSHIP_CONFIRMED", "You and {actor} are now friends", {
          actor: actorSlot,
        }),
        isClickable: true,
      };

    case "MEMBERSHIP_CONFIRMED":
      return {
        messageNode: community.name
          ? line("MEMBERSHIP_CONFIRMED", "You joined {community}", { community: community.name })
          : line("MEMBERSHIP_CONFIRMED_noCommunity", "Your membership was confirmed"),
        overlay: <Glyph type="check" />,
        overlayTone: "green",
        isClickable: true,
      };

    /* ── Membership activity, for the community's admins (backend T-335) ──
     *
     * The member is the actor (avatar + profile click, like "X joined"). A
     * failed payment is yellow: it is the one an admin can still do
     * something about. An ending is neutral, not red: people leave.
     */
    case "MEMBERSHIP_STARTED": {
      const tier = (payload.tierName as string) || "";
      return {
        messageNode: tier
          ? line("MEMBERSHIP_STARTED", "{actor} joined on {tier}", { actor: actorSlot, tier })
          : line("MEMBERSHIP_STARTED_noTier", "{actor} started a membership", { actor: actorSlot }),
        overlay: <Glyph type="people" />,
        overlayTone: "green",
        isClickable: true,
      };
    }

    case "MEMBERSHIP_RENEWED": {
      const tier = (payload.tierName as string) || "";
      return {
        messageNode: tier
          ? line("MEMBERSHIP_RENEWED", "{actor} renewed {tier}", { actor: actorSlot, tier })
          : line("MEMBERSHIP_RENEWED_noTier", "{actor} renewed their membership", { actor: actorSlot }),
        overlay: <Glyph type="check" />,
        overlayTone: "green",
        isClickable: true,
      };
    }

    case "MEMBERSHIP_TIER_CHANGED_ADMIN": {
      const tier = (payload.toTierName as string) || (payload.tierName as string) || "";
      return {
        messageNode: tier
          ? line("MEMBERSHIP_TIER_CHANGED_ADMIN", "{actor} moved to {tier}", { actor: actorSlot, tier })
          : line("MEMBERSHIP_TIER_CHANGED_ADMIN_noTier", "{actor} changed their membership", { actor: actorSlot }),
        overlay: <Glyph type="people" />,
        overlayTone: "blue",
        isClickable: true,
      };
    }

    case "MEMBERSHIP_ENDED":
      return {
        messageNode: payload.activity === "expired"
          ? line("MEMBERSHIP_ENDED_expired", "{actor}'s membership expired", { actor: actorSlot })
          : line("MEMBERSHIP_ENDED", "{actor} cancelled their membership", { actor: actorSlot }),
        isClickable: true,
      };

    case "MEMBERSHIP_PAYMENT_FAILED_ADMIN":
      return {
        messageNode: line("MEMBERSHIP_PAYMENT_FAILED_ADMIN", "{actor}'s membership payment failed", { actor: actorSlot }),
        snippet: labels?.MEMBERSHIP_PAYMENT_FAILED_ADMIN_snippet ?? "A message from you now may keep them in.",
        overlayTone: "yellow",
        isClickable: true,
      };

    /* ── Milestones (backend T-336) ───────────────────────────────────────
     *
     * Each fires once ever per item and threshold. Stated plainly, no
     * exclamation marks: the same list carries refunds.
     */
    case "MILESTONE_REACHED": {
      const item = (payload.itemName as string) || "your listing";
      const count = typeof payload.count === "number" ? String(payload.count) : "";
      const left = typeof payload.left === "number" ? payload.left : 0;
      const kind = payload.kind as string;
      const messageNode =
        kind === "sold_out" ? line("MILESTONE_sold_out", "{item} is sold out", { item })
        : kind === "few_left" ? (left === 1
            ? line("MILESTONE_few_left_one", "{item} has 1 place left", { item })
            : line("MILESTONE_few_left", "{item} has {count} places left", { item, count: String(left) }))
        : kind === "sales" ? line("MILESTONE_sales", "{item} reached {count} sales", { item, count })
        : kind === "completions" ? line("MILESTONE_completions", "{count} people completed {item}", { item, count })
        : kind === "first_sale" ? line("MILESTONE_first_sale", "You made your first sale: {item}", { item })
        : line("MILESTONE_generic", "{item} reached a milestone", { item });
      return {
        messageNode,
        iconOnly: <SolidIcon type="star" tone={kind === "few_left" ? "yellow" : "green"} />,
        isClickable: false,
      };
    }

    case "MEMBER_JOINED":
      return {
        messageNode: community.name
          ? line("MEMBER_JOINED", "{actor} joined {community}", {
              actor: actorSlot,
              community: community.name,
            })
          : line("MEMBER_JOINED_noCommunity", "{actor} joined", { actor: actorSlot }),
        overlay: <Glyph type="people" />,
        overlayTone: "green",
        isClickable: true,
      };

    case "MEMBERSHIP_REQUEST":
      return {
        messageNode: community.name
          ? line("MEMBERSHIP_REQUEST", "{actor} requested to join {community}", {
              actor: actorSlot,
              community: community.name,
            })
          : line("MEMBERSHIP_REQUEST_noCommunity", "{actor} requested to join", {
              actor: actorSlot,
            }),
        overlay: <Glyph type="people" />,
        overlayTone: "blue",
        isClickable: true,
      };

    case "MEMBERSHIP_KICKED_USER":
      return {
        messageNode: line("MEMBERSHIP_KICKED_USER", "You were removed from {community}", {
          community: community.name || "the community",
        }),
        iconOnly: <SolidIcon type="shield" tone="red" />,
        isClickable: !!community.communityTag,
      };

    case "POST_REACTED":
      return {
        messageNode: line("POST_REACTED", "{actor} reacted to your post", {
          actor: groupActors ? renderActorNames(groupActors, { locale, labels }) : actorSlot,
        }),
        snippet: maybe(payload.postSnippet),
        overlay: <Glyph type="heart" />,
        overlayTone: "red",
        isClickable: true,
      };

    case "POST_COMMENTED":
      return {
        messageNode: line("POST_COMMENTED", "{actor} commented on your post", {
          actor: groupActors ? renderActorNames(groupActors, { locale, labels }) : actorSlot,
        }),
        snippet: maybe(payload.commentSnippet),
        isClickable: true,
      };

    case "POST_COMMENT_REPLY":
      return {
        messageNode: line("POST_COMMENT_REPLY", "{actor} replied to your comment", {
          actor: groupActors ? renderActorNames(groupActors, { locale, labels }) : actorSlot,
        }),
        snippet: maybe(payload.replySnippet),
        isClickable: true,
      };

    case "POST_COMMENT_LIKED":
      return {
        messageNode: line("POST_COMMENT_LIKED", "{actor} liked your comment", {
          actor: groupActors ? renderActorNames(groupActors, { locale, labels }) : actorSlot,
        }),
        snippet: maybe(payload.commentSnippet),
        overlay: <Glyph type="heart" />,
        overlayTone: "red",
        isClickable: true,
      };

    case "POST_MENTIONED":
      return {
        messageNode: line("POST_MENTIONED", "{actor} mentioned you in a post", {
          actor: actorSlot,
        }),
        snippet: maybe(payload.postText),
        isClickable: true,
      };

    case "FEED_MENTIONED":
      return {
        messageNode: line("FEED_MENTIONED", "{actor} mentioned you", { actor: actorSlot }),
        snippet: maybe(payload.text),
        isClickable: true,
      };

    // Someone replied in a feed thread you are in (T-512). On your own post it
    // says so; otherwise "in a thread". A tap opens the thread (payload.postId).
    case "FEED_THREAD_REPLY":
      return {
        messageNode:
          payload.yourPost === true
            ? line("FEED_THREAD_REPLY_yourPost", "{actor} replied to your post", { actor: actorSlot })
            : line("FEED_THREAD_REPLY", "{actor} replied in a thread", { actor: actorSlot }),
        snippet: maybe(payload.text),
        isClickable: true,
      };

    case "POST_STAR_ACHIEVED": {
      const lvl = (payload.starLevel as number | undefined) ?? 1;
      return {
        messageNode: line(
          lvl === 1 ? "POST_STAR_ACHIEVED_one" : "POST_STAR_ACHIEVED_other",
          lvl === 1 ? "Your post reached {count} star!" : "Your post reached {count} stars!",
          { count: String(lvl) },
        ),
        iconOnly: <SolidIcon type="star" tone="yellow" />,
        isClickable: true,
      };
    }

    case "POST_REMOVED_FROM_COMMUNITY":
      return {
        messageNode: line("POST_REMOVED_FROM_COMMUNITY", "Your post was removed from {community}", {
          community: community.name || "the community",
        }),
        iconOnly: <SolidIcon type="shield" tone="red" />,
        isClickable: false,
      };

    // Listings (marketplace + events)
    case "LISTING_REQUESTED": {
      const requesterName = (payload.requesterName as string) || actor.name;
      const itemName = (payload.itemName as string) || "an item";
      return {
        messageNode: line("LISTING_REQUESTED", "{requester} requested to list {item}", {
          requester: requesterName,
          item: itemName,
        }),
        iconOnly: (
          <ActorWithBadge
            name={requesterName}
            imageUrl={actorImageFor(payload, "requester")}
            glyphType="package"
            tone="blue"
            fallback={<SolidIcon type="package" tone="blue" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: true,
      };
    }

    /* ── Commerce (notifications v2, PR3) ────────────────────────────────
     *
     * The bell's first money rows. Until these, a seller making a sale got an
     * email and nothing here, because there was no NotificationType to write.
     *
     * Every amount in these payloads arrives ALREADY FORMATTED by the sender
     * (`fmt()` / `formatPriceFromSmallestUnit`), currency symbol included.
     * This package must not reformat or do arithmetic on them: money on the
     * platform is stored in the smallest unit, and a row that divided by 100 a
     * second time would quietly show a hundredth of the real figure. Print
     * what you are given, and fall back to naming the thing rather than
     * printing a wrong number.
     *
     * `iconOnly` rather than an avatar: the actor is the platform, not a
     * person. The buyer's name belongs in the sentence, not in the tile.
     */

    /* ── Courses (notifications v2, PR6) ─────────────────────────────────
     *
     * The courses module emitted nothing before this, so a learner on a drip
     * course found out a lesson existed by opening it and looking.
     */

    case "COURSE_LESSON_PUBLISHED": {
      const productName = (payload.productName as string) || "a course you bought";
      const lessonTitle = (payload.lessonTitle as string) || "A new lesson";
      return {
        messageNode: line("COURSE_LESSON_PUBLISHED", "{lesson} was added to {course}", {
          lesson: lessonTitle,
          course: productName,
        }),
        /* Lesson first, course second: a learner on several courses is
           scanning for whether THIS is something they want to open now, and
           the lesson title is what answers that. */
        iconOnly: <SolidIcon type="package" tone="blue" />,
        isClickable: false,
      };
    }

    case "COURSE_COMPLETED": {
      const productName = (payload.productName as string) || "your course";
      return {
        messageNode: line("COURSE_COMPLETED", "You finished {course}", { course: productName }),
        /* No exclamation mark and no "congratulations". The row is a record
           of something they did, and the house copy rules keep celebration
           out of a notification list that also carries refunds and failed
           payouts. */
        iconOnly: <SolidIcon type="check" tone="green" />,
        isClickable: false,
      };
    }

    /* ── Reviews and downloads (notifications v2, PR5) ───────────────────
     *
     * Both seller-facing. Both are rows the seller could not previously have
     * seen at all: reviews notified nobody, and a buyer locked out of a file
     * they had paid for was invisible to the only person who could help.
     */

    case "REVIEW_RECEIVED": {
      const productName = (payload.productName as string) || "your product";
      const reviewerName = (payload.reviewerName as string) || "Someone";
      const rating = typeof payload.rating === "number" ? payload.rating : null;
      const snippet = (payload.snippet as string) || undefined;
      return {
        /* The star count is the first thing a seller wants, and it is the
           difference between a row worth opening now and one that can wait.
           Rendered as "4/5" rather than glyphs: a row of stars at this size
           reads as decoration, and the number does not depend on colour to be
           legible. Its own template, because where a rating sits in the
           sentence is a language's business. */
        messageNode:
          rating !== null
            ? line("REVIEW_RECEIVED_rated", "{reviewer} reviewed {product}, {rating}/5", {
                reviewer: reviewerName,
                product: productName,
                rating: String(rating),
              })
            : line("REVIEW_RECEIVED", "{reviewer} reviewed {product}", {
                reviewer: reviewerName,
                product: productName,
              }),
        snippet,
        iconOnly: (
          <ActorWithBadge
            name={reviewerName}
            imageUrl={actorImageFor(payload, "reviewer")}
            glyphType="star"
            tone="yellow"
            fallback={<SolidIcon type="star" tone="yellow" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    /* ── Event reviews (backend docs/features/event-reviews.md) ───────────
     *
     * RECEIVED goes to every host of the event. When the attendee chose to
     * publish anonymously the backend sends no reviewerName, and the row says
     * "Someone" rather than undoing that choice from the bell.
     * REPLIED goes to the reviewer when a host answers them publicly.
     */
    case "EVENT_REVIEW_RECEIVED": {
      const eventName = (payload.eventName as string) || "your event";
      const reviewerName = (payload.reviewerName as string) || "Someone";
      const rating = typeof payload.rating === "number" ? payload.rating : null;
      const snippet = (payload.snippet as string) || undefined;
      return {
        messageNode:
          rating !== null
            ? line("EVENT_REVIEW_RECEIVED_rated", "{reviewer} reviewed {event}, {rating}/5", {
                reviewer: reviewerName,
                event: eventName,
                rating: String(rating),
              })
            : line("EVENT_REVIEW_RECEIVED", "{reviewer} reviewed {event}", { reviewer: reviewerName, event: eventName }),
        snippet,
        iconOnly: (
          <ActorWithBadge
            name={reviewerName}
            imageUrl={actorImageFor(payload, "reviewer")}
            glyphType="star"
            tone="yellow"
            fallback={<SolidIcon type="star" tone="yellow" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    case "EVENT_REVIEW_REPLIED": {
      const eventName = (payload.eventName as string) || "an event";
      const snippet = (payload.snippet as string) || undefined;
      return {
        messageNode: line("EVENT_REVIEW_REPLIED", "The host replied to your review of {event}", { event: eventName }),
        snippet,
        iconOnly: <SolidIcon type="star" tone="yellow" />,
        isClickable: false,
      };
    }

    /* ── Product and course reviews: the reviewer side (unified reviews) ───
     *
     * The seller replied publicly to your review of a product or a course,
     * the same row an attendee gets for an event reply.
     */
    case "REVIEW_REPLIED": {
      const productName = (payload.productName as string) || "your purchase";
      const snippet = (payload.snippet as string) || undefined;
      return {
        messageNode: line("REVIEW_REPLIED", "The seller replied to your review of {product}", { product: productName }),
        snippet,
        iconOnly: <SolidIcon type="star" tone="yellow" />,
        isClickable: false,
      };
    }

    case "DOWNLOAD_LIMIT_REACHED": {
      const productName = (payload.productName as string) || "your product";
      const fileName = (payload.fileName as string) || "a file";
      const buyerName = (payload.buyerName as string) || "A buyer";
      return {
        messageNode: line(
          "DOWNLOAD_LIMIT_REACHED",
          "{buyer} used up their downloads of {file} on {product}",
          { buyer: buyerName, file: fileName, product: productName },
        ),
        /* Says what to DO, because the row exists for the seller's decision
           and the platform has already told the buyer to ask them. */
        snippet: labels?.DOWNLOAD_LIMIT_REACHED_snippet
          ?? "They cannot download it again until you raise the limit.",
        iconOnly: (
          <ActorWithBadge
            name={buyerName}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="ban"
            tone="yellow"
            fallback={<SolidIcon type="ban" tone="yellow" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    /* ── Host and seller activity (backend T-333) ────────────────────────
     *
     * What members do with something the reader runs: registered, cancelled,
     * donated, started or finished a course, completed a lesson, downloaded a
     * file. All share one payload shape: itemType, itemId, itemName,
     * buyerName (null for a guest), and the avatar resolved from buyerUserId.
     * A guest has no name, and the row says "A guest" rather than "Someone",
     * because to a host those are different facts.
     */
    case "EVENT_REGISTRATION_RECEIVED": {
      const eventName = (payload.itemName as string) || "your event";
      const who = (payload.buyerName as string) || labels?.actor_guest || "A guest";
      /* A day's sign-ups for one event fold into one row (T-337): the names
         become "Ana and 4 others" and the avatars stack. */
      const buyer: ReactNode = groupActors ? renderActorNames(groupActors, { locale, labels }) : who;
      return {
        messageNode: payload.isPaid
          ? line("EVENT_REGISTRATION_RECEIVED_paid", "{buyer} bought a ticket for {event}", { buyer, event: eventName })
          : line("EVENT_REGISTRATION_RECEIVED", "{buyer} registered for {event}", { buyer, event: eventName }),
        iconOnly: groupActors ? undefined : (
          <ActorWithBadge
            name={who}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="check"
            tone="green"
            fallback={<SolidIcon type="check" tone="green" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    /* You were made a co-host of somebody else's event (backend
       event.cohost_added). The shield says "you can manage this now". */
    case "EVENT_COHOST_ADDED": {
      const eventName = (payload.itemName as string) || "an event";
      const who = (payload.buyerName as string) || labels?.actor_someone || "Someone";
      return {
        messageNode: line("EVENT_COHOST_ADDED", "{actor} made you a co-host of {event}", { actor: who, event: eventName }),
        iconOnly: (
          <ActorWithBadge
            name={who}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="shield"
            tone="blue"
            fallback={<SolidIcon type="shield" tone="blue" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    /* Luma let somebody in at 0 on a ticket that costs money here (backend
       core lumaUnpaid.ts). Yellow, like a payout to check: it is a decision
       for the host before the night, comp or hole, not a failure. */
    case "LUMA_TICKET_UNPAID": {
      const eventName = (payload.itemName as string) || "your event";
      const who = (payload.buyerName as string) || labels?.actor_guest || "A guest";
      const count = typeof payload.tickets === "number" && payload.tickets > 1 ? payload.tickets : 1;
      const zero = formatMinorAmount(0, payload.currency, locale);
      const price = formatMinorAmount(payload.priceMinor, payload.currency, locale);
      return {
        messageNode: count === 1
          ? line("LUMA_TICKET_UNPAID", "{buyer} got a ticket for {event} on Luma for {zero}", { buyer: who, event: eventName, zero: zero ?? "0" })
          : line("LUMA_TICKET_UNPAID_many", "{buyer} got {count} tickets for {event} on Luma for {zero}", { buyer: who, count: String(count), event: eventName, zero: zero ?? "0" }),
        snippet: price
          ? (count === 1
            ? (labels?.LUMA_TICKET_UNPAID_snippet ?? "It costs {price} here. Check it was a comp.").replace("{price}", price)
            : (labels?.LUMA_TICKET_UNPAID_snippet_many ?? "Each costs {price} here. Check it was a comp.").replace("{price}", price))
          : undefined,
        iconOnly: <SolidIcon type="coin" tone="yellow" />,
        isClickable: false,
      };
    }

    case "EVENT_ATTENDEE_CANCELLED": {
      const eventName = (payload.itemName as string) || "your event";
      const who = (payload.buyerName as string) || labels?.actor_guest || "A guest";
      return {
        messageNode: payload.wasApplication
          ? line("EVENT_ATTENDEE_CANCELLED_application", "{buyer} withdrew their application to {event}", { buyer: who, event: eventName })
          : line("EVENT_ATTENDEE_CANCELLED", "{buyer} cancelled their place at {event}", { buyer: who, event: eventName }),
        /* Neutral, not red: somebody changing their plans is news, not a
           problem, and a red row would make every cancellation look like a
           failure the host has to fix. */
        iconOnly: (
          <ActorWithBadge
            name={who}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="x"
            tone="neutral"
            fallback={<SolidIcon type="x" tone="neutral" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    case "DONATION_RECEIVED": {
      const itemName = (payload.itemName as string) || "your event";
      const who = (payload.buyerName as string) || labels?.actor_someone || "Someone";
      const amount = formatMinorAmount(payload.amount, payload.currency, locale);
      return {
        messageNode: amount
          ? line("DONATION_RECEIVED", "{buyer} donated {amount} to {item}", { buyer: who, amount, item: itemName })
          : line("DONATION_RECEIVED_noAmount", "{buyer} donated to {item}", { buyer: who, item: itemName }),
        iconOnly: (
          <ActorWithBadge
            name={who}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="coin"
            tone="green"
            fallback={<SolidIcon type="coin" tone="green" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    /*
     * A learner handed in an assignment (backend T-520). Its own row, never
     * grouped: each submission is a piece of work the host will open, so
     * "Ana and 12 others" would hide the thing they came for.
     */
    case "COURSE_LEARNER_ASSIGNMENT_SUBMITTED": {
      const course = (payload.itemName as string) || "your course";
      const who = (payload.buyerName as string) || labels?.actor_someone || "Someone";
      return {
        messageNode: line("COURSE_LEARNER_ASSIGNMENT_SUBMITTED", "{buyer} sent an assignment in {course}", { buyer: who, course }),
        snippet: (payload.lessonTitle as string) || undefined,
        iconOnly: (
          <ActorWithBadge
            name={who}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="check"
            tone="blue"
            fallback={<SolidIcon type="check" tone="blue" />}
            renderAvatar={renderAvatar}
          />
        ),
        // Like the other course rows: the destination (the Submissions tab)
        // is what makes it clickable, via destinationFor.
        isClickable: false,
      };
    }

    case "COURSE_LEARNER_STARTED":
    case "COURSE_LEARNER_LESSON_COMPLETED":
    case "COURSE_LEARNER_COMPLETED": {
      const course = (payload.itemName as string) || "your course";
      const who = (payload.buyerName as string) || labels?.actor_someone || "Someone";
      const finished = type === "COURSE_LEARNER_COMPLETED";
      const buyer: ReactNode = groupActors ? renderActorNames(groupActors, { locale, labels }) : who;
      const messageNode =
        type === "COURSE_LEARNER_STARTED"
          ? line("COURSE_LEARNER_STARTED", "{buyer} started {course}", { buyer, course })
          : finished
            ? line("COURSE_LEARNER_COMPLETED", "{buyer} completed {course}", { buyer, course })
            : line("COURSE_LEARNER_LESSON_COMPLETED", "{buyer} completed a lesson in {course}", { buyer, course });
      return {
        messageNode,
        /* The lesson title as the snippet, the same way a new lesson is
           named for learners: it is what tells an author WHERE in the course
           somebody is. */
        snippet: type === "COURSE_LEARNER_LESSON_COMPLETED" && !groupActors ? (payload.lessonTitle as string) || undefined : undefined,
        iconOnly: groupActors ? undefined : (
          <ActorWithBadge
            name={who}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType={type === "COURSE_LEARNER_STARTED" ? "package" : "check"}
            tone={finished ? "green" : "blue"}
            fallback={<SolidIcon type={type === "COURSE_LEARNER_STARTED" ? "package" : "check"} tone={finished ? "green" : "blue"} />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    case "FILE_DOWNLOADED": {
      const productName = (payload.itemName as string) || "your product";
      const fileName = (payload.fileName as string) || "a file";
      const who = (payload.buyerName as string) || labels?.actor_someone || "Someone";
      return {
        messageNode: groupActors
          ? line("FILE_DOWNLOADED_group", "{buyer} downloaded files from {product}", {
              buyer: renderActorNames(groupActors, { locale, labels }),
              product: productName,
            })
          : line("FILE_DOWNLOADED", "{buyer} downloaded {file} from {product}", {
              buyer: who,
              file: fileName,
              product: productName,
            }),
        iconOnly: groupActors ? undefined : (
          <ActorWithBadge
            name={who}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="package"
            tone="neutral"
            fallback={<SolidIcon type="package" tone="neutral" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    /* ── Approvals, both sides (feat/approval-notifications) ─────────────
     *
     * Every approval flow on the platform used to notify one side. The
     * decider was never told a request existed -- the only seller-facing
     * message came from a cron sweep days later, so their first word of a
     * pending application was a reminder about something nobody had
     * mentioned. The requester was told the decision and never told the
     * request had arrived.
     *
     * Products and events share these three. `itemType` says which, so the
     * sentence reads naturally either way without four near-identical rows.
     */
    case "APPROVAL_REQUESTED": {
      const requester = (payload.requesterName as string) || "Someone";
      const itemName = (payload.itemName as string) || "your listing";
      const itemType = (payload.itemType as string) || "listing";
      return {
        messageNode: line(
          "APPROVAL_REQUESTED",
          "{requester} asked to join {item}",
          { requester, item: itemName },
        ),
        /* Yellow, not blue: this row is not news, it is a job. Nothing
           happens to the request until the reader does something, and at
           fourteen days it cancels and charges them the processing fee. */
        snippet: labels?.APPROVAL_REQUESTED_snippet ?? `Waiting on your answer · ${itemType}`,
        iconOnly: (
          <ActorWithBadge
            name={requester}
            imageUrl={actorImageFor(payload, "requester")}
            glyphType="package"
            tone="yellow"
            fallback={<SolidIcon type="package" tone="yellow" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    case "APPROVAL_REQUEST_SENT": {
      const itemName = (payload.itemName as string) || "your request";
      return {
        messageNode: line("APPROVAL_REQUEST_SENT", "Your request for {item} was sent", {
          item: itemName,
        }),
        /* The receipt. Neutral on purpose -- nothing has happened yet, and
           colouring a "we have it" row would spend attention the decision
           row needs later. */
        iconOnly: <SolidIcon type="check" tone="neutral" />,
        isClickable: false,
      };
    }

    case "APPROVAL_DECIDED": {
      const itemName = (payload.itemName as string) || "your request";
      const decision = (payload.decision as string) || "";
      const approved = decision === "approve" || decision === "approved";
      /*
       * Rows written before this type existed carry only the pre-composed
       * title and body the old APP_NOTIFICATION path sent. Falling back to
       * them keeps a member's existing bell readable instead of blanking it
       * the moment the sentence starts being composed here.
       */
      const legacyTitle = (payload.title as string) || "";
      return {
        messageNode: legacyTitle
          ? line("APPROVAL_DECIDED_legacy", "{title}", { title: legacyTitle })
          : approved
            ? line("APPROVAL_DECIDED_approved", "Your request for {item} was approved", {
                item: itemName,
              })
            : line("APPROVAL_DECIDED_declined", "Your request for {item} was declined", {
                item: itemName,
              }),
        snippet: (payload.body as string) || undefined,
        iconOnly: approved
          ? <SolidIcon type="check" tone="green" />
          : <SolidIcon type="x" tone="red" />,
        isClickable: false,
      };
    }

    case "SALE_COMPLETED": {
      const productName = (payload.productName as string) || "your product";
      /*
       * A guest has no account name; finances now sends their email instead.
       * Only a buyer with neither falls back, and in the reader's language: the
       * bare English "Someone" landed in the middle of a Spanish sentence.
       */
      const buyerName = (payload.buyerName as string) || labels?.actor_someone || "Someone";
      const saleAmount = payload.saleAmount as string | undefined;
      /*
       * A €0 sale was acquired, not bought, and "for €0.00" says nothing.
       * The product team's copy says so with isFree; the owner's copy (the
       * sale email's payload) carries the raw amount.
       */
      const isFree = payload.isFree === true || payload.grossAmountMinor === 0;
      return {
        messageNode: isFree
          ? line("SALE_COMPLETED_acquired", "{buyer} acquired {product}", {
              buyer: buyerName,
              product: productName,
            })
          : saleAmount
          ? line("SALE_COMPLETED_withAmount", "{buyer} bought {product} for {amount}", {
              buyer: buyerName,
              product: productName,
              amount: saleAmount,
            })
          : line("SALE_COMPLETED", "{buyer} bought {product}", {
              buyer: buyerName,
              product: productName,
            }),
        iconOnly: (
          <ActorWithBadge
            name={buyerName}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="coin"
            tone="green"
            fallback={<SolidIcon type="coin" tone="green" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    case "PURCHASE_COMPLETED": {
      const productName = (payload.productName as string) || "your purchase";
      return {
        messageNode: community.name
          ? line("PURCHASE_COMPLETED_inCommunity", "You bought {product} in {community}", {
              product: productName,
              community: community.name,
            })
          : line("PURCHASE_COMPLETED", "You bought {product}", { product: productName }),
        iconOnly: <SolidIcon type="package" tone="green" />,
        isClickable: false,
      };
    }

    /*
     * Somebody gave you something (docs/features/gifts.md in the backend): a
     * product, a course or an event ticket. The giver's face with a gift
     * badge, and an Unwrap pill: the row opens the one-time unwrap screen.
     */
    case "GIFT_RECEIVED": {
      const giverName = (payload.giverName as string) || actor.name || "Someone";
      const itemName = (payload.itemName as string) || "";
      return {
        messageNode: (
          <>
            {itemName
              ? line("GIFT_RECEIVED", "{giver} sent you a gift: {item}", { giver: bold(giverName), item: bold(itemName) })
              : line("GIFT_RECEIVED_noItem", "{giver} sent you a gift", { giver: bold(giverName) })}
            <span
              className="ml-2 inline-flex items-center rounded-full px-2.5 py-0.5 align-middle text-[12px] font-semibold"
              style={{ background: "var(--brand-color, #111827)", color: "var(--brand-contrast, #ffffff)" }}
            >
              {labels?.GIFT_RECEIVED_unwrap ?? "Unwrap"}
            </span>
          </>
        ),
        iconOnly: (
          <ActorWithBadge
            name={giverName}
            imageUrl={actorImageFor(payload, "giver")}
            glyphType="gift"
            tone="green"
            fallback={<SolidIcon type="gift" tone="green" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: true,
      };
    }

    /*
     * A host simply ADDED you to an event, a product or a course (backend
     * docs/features/add-vs-gift.md): not a gift, so no Unwrap pill. The row
     * opens the item itself.
     */
    case "ITEM_ADDED": {
      const adderName = (payload.adderName as string) || actor.name || "Someone";
      const itemName = (payload.itemName as string) || "";
      return {
        messageNode: itemName
          ? line("ITEM_ADDED", "{adder} added you to {item}", { adder: bold(adderName), item: bold(itemName) })
          : line("ITEM_ADDED_noItem", "{adder} added you", { adder: bold(adderName) }),
        iconOnly: (
          <ActorWithBadge
            name={adderName}
            imageUrl={actorImageFor(payload, "adder")}
            glyphType="check"
            tone="green"
            fallback={<SolidIcon type="check" tone="green" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: true,
      };
    }

    /*
     * "Badge unlocked: Founding Member No. 1" (backend
     * docs/features/profile-badges.md): the bell half of the one-time moment.
     * Opens their own profile, where the badge is.
     */
    case "BADGE_EARNED": {
      const kind = payload.badgeKind as string | undefined;
      const number = payload.foundingNumber as number | undefined;
      // A plain string, so it can sit in bold inside the sentence.
      const badgeName: string = kind === "founding" && number
        ? (labels?.BADGE_EARNED_founding ?? "Founding Member No. {number}").replace("{number}", String(number))
        : kind === "premium"
          ? "Cobuntu Premium"
          : ((payload.tierName as string) || "");
      return {
        messageNode: badgeName
          ? line("BADGE_EARNED", "Badge unlocked: {badge}", { badge: bold(badgeName) })
          : line("BADGE_EARNED_noName", "You unlocked a badge", {}),
        iconOnly: <SolidIcon type="star" tone="yellow" />,
        isClickable: true,
      };
    }

    /*
     * The morning after an event (backend docs/features/contacts-v2.md):
     * "You met 3 people at Business Talks #60. Add a note while it's fresh."
     * Only people this person added there themselves, never who else came.
     * Opens Contacts.
     */
    case "CONTACTS_MORNING_AFTER": {
      const eventName = (payload.eventName as string) || "";
      const count = Number(payload.count) || 0;
      const names = Array.isArray(payload.names) ? (payload.names as unknown[]).filter((n): n is string => typeof n === "string") : [];
      const messageNode = count === 1 && names[0]
        ? (eventName
          ? line("CONTACTS_MORNING_AFTER_one", "You met {name} at {event}. Add a note while it's fresh.", { name: bold(names[0]), event: bold(eventName) })
          : line("CONTACTS_MORNING_AFTER_oneNoEvent", "You met {name} yesterday. Add a note while it's fresh.", { name: bold(names[0]) }))
        : eventName
          ? line("CONTACTS_MORNING_AFTER", "You met {count} people at {event}. Add a note while it's fresh.", { count: bold(String(count || "")), event: bold(eventName) })
          : line("CONTACTS_MORNING_AFTER_noEvent", "You met new people yesterday. Add a note while it's fresh.", {});
      return {
        messageNode,
        iconOnly: <SolidIcon type="people" tone="blue" />,
        isClickable: true,
      };
    }

    /*
     * A gift YOU bought, after it was delivered (backend
     * docs/features/gift-purchases.md): opened by its recipient, or turned
     * down (and you were refunded). The recipient's name comes from the
     * payload; there is no face to show, so a gift glyph stands in.
     */
    case "GIFT_OPENED": {
      const recipient = (payload.recipientName as string) || "";
      const itemName = (payload.itemName as string) || "";
      return {
        messageNode: recipient && itemName
          ? line("GIFT_OPENED", "{recipient} opened your gift: {item}", { recipient: bold(recipient), item: bold(itemName) })
          : itemName
            ? line("GIFT_OPENED_noRecipient", "Your gift was opened: {item}", { item: bold(itemName) })
            : line("GIFT_OPENED_plain", "Your gift was opened", {}),
        iconOnly: <SolidIcon type="gift" tone="green" />,
        isClickable: true,
      };
    }

    case "GIFT_DECLINED": {
      const recipient = (payload.recipientName as string) || "";
      const itemName = (payload.itemName as string) || "";
      return {
        messageNode: recipient && itemName
          ? line("GIFT_DECLINED", "{recipient} passed on your gift: {item}. You were refunded.", { recipient: bold(recipient), item: bold(itemName) })
          : itemName
            ? line("GIFT_DECLINED_noRecipient", "Your gift was passed on: {item}. You were refunded.", { item: bold(itemName) })
            : line("GIFT_DECLINED_plain", "Your gift was passed on. You were refunded.", {}),
        iconOnly: <SolidIcon type="gift" tone="neutral" />,
        isClickable: true,
      };
    }

    /*
     * To the RECIPIENT: a gift they had was taken back (its buyer was refunded
     * or charged it back). Said gently, with no reason and no blame.
     */
    case "GIFT_WITHDRAWN": {
      const itemName = (payload.itemName as string) || "";
      return {
        messageNode: itemName
          ? line("GIFT_WITHDRAWN", "{item} is no longer available to you", { item: bold(itemName) })
          : line("GIFT_WITHDRAWN_plain", "A gift you had is no longer available to you", {}),
        iconOnly: <SolidIcon type="gift" tone="neutral" />,
        isClickable: false,
      };
    }

    case "REFUND_COMPLETED": {
      const productName = (payload.productName as string) || "your purchase";
      const refundAmount = payload.refundAmount as string | undefined;
      return {
        /* "has been issued", not "is in your account": the money has left us,
           but when it lands is the card issuer's business, and promising
           arrival here is how support tickets are made. */
        messageNode: refundAmount
          ? line("REFUND_COMPLETED_withAmount", "Your refund for {product} has been issued, {amount}", {
              product: productName,
              amount: refundAmount,
            })
          : line("REFUND_COMPLETED", "Your refund for {product} has been issued", {
              product: productName,
            }),
        iconOnly: <SolidIcon type="arrow-left" tone="blue" />,
        isClickable: false,
      };
    }

    case "SALE_REFUNDED": {
      const productName = (payload.productName as string) || "a sale";
      const buyerName = (payload.buyerName as string) || "A buyer";
      const refundAmount = payload.refundAmount as string | undefined;
      return {
        messageNode: refundAmount
          ? line("SALE_REFUNDED_withAmount", "{buyer} was refunded for {product}, {amount}", {
              buyer: buyerName,
              product: productName,
              amount: refundAmount,
            })
          : line("SALE_REFUNDED", "{buyer} was refunded for {product}", {
              buyer: buyerName,
              product: productName,
            }),
        iconOnly: (
          <ActorWithBadge
            name={buyerName}
            imageUrl={actorImageFor(payload, "buyer")}
            glyphType="arrow-left"
            tone="yellow"
            fallback={<SolidIcon type="arrow-left" tone="yellow" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    case "PAYOUT_CONFIRMED": {
      const payoutAmount = payload.payoutAmount as string | undefined;
      return {
        messageNode: line("PAYOUT_CONFIRMED", "Your payout of {amount} is on its way to your bank", {
          amount: payoutAmount || "your earnings",
        }),
        iconOnly: <SolidIcon type="coin" tone="green" />,
        isClickable: false,
      };
    }

    case "PAYOUT_FAILED": {
      const payoutAmount = payload.payoutAmount as string | undefined;
      const reason = payload.failureReason as string | undefined;
      return {
        messageNode: payoutAmount
          ? line(
              "PAYOUT_FAILED_withAmount",
              "Your payout of {amount} could not be sent. {action}",
              { amount: payoutAmount, action: labels?.PAYOUT_FAILED_action ?? "Check your payment details" },
            )
          : line("PAYOUT_FAILED", "Your payout could not be sent. {action}", {
              action: labels?.PAYOUT_FAILED_action ?? "Check your payment details",
            }),
        /* The reason is the actionable part and is often the only thing that
           tells a seller what to change, so it goes in the snippet rather than
           being dropped. */
        snippet: reason,
        iconOnly: <SolidIcon type="x" tone="red" />,
        isClickable: false,
      };
    }

    case "LISTING_APPROVED": {
      const itemName = (payload.itemName as string) || "your listing";
      const itemType = (payload.itemType as string) || "listing";
      return {
        messageNode: community.name
          ? line("LISTING_APPROVED_inCommunity", "Your {itemType} {item} was approved in {community}", {
              itemType,
              item: itemName,
              community: community.name,
            })
          : line("LISTING_APPROVED", "Your {itemType} {item} was approved", {
              itemType,
              item: itemName,
            }),
        iconOnly: <SolidIcon type="check" tone="green" />,
        isClickable: false,
      };
    }

    case "LISTING_REJECTED": {
      const itemName = (payload.itemName as string) || "your listing";
      const itemType = (payload.itemType as string) || "listing";
      return {
        messageNode: community.name
          ? line("LISTING_REJECTED_inCommunity", "Your {itemType} {item} was declined in {community}", {
              itemType,
              item: itemName,
              community: community.name,
            })
          : line("LISTING_REJECTED", "Your {itemType} {item} was declined", {
              itemType,
              item: itemName,
            }),
        iconOnly: <SolidIcon type="x" tone="red" />,
        isClickable: false,
      };
    }

    case "LISTING_DEACTIVATED": {
      const itemName = (payload.itemName as string) || "your listing";
      const itemType = (payload.itemType as string) || "listing";
      return {
        messageNode: community.name
          ? line("LISTING_DEACTIVATED_inCommunity", "Your {itemType} {item} was deactivated in {community}", {
              itemType,
              item: itemName,
              community: community.name,
            })
          : line("LISTING_DEACTIVATED", "Your {itemType} {item} was deactivated", {
              itemType,
              item: itemName,
            }),
        iconOnly: <SolidIcon type="ban" tone="yellow" />,
        isClickable: false,
      };
    }

    case "LISTING_WITHDRAWN": {
      const ownerName = (payload.ownerName as string) || actor.name;
      const itemName = (payload.itemName as string) || "a listing";
      return {
        messageNode: line("LISTING_WITHDRAWN", "{owner} withdrew {item}", {
          owner: ownerName,
          item: itemName,
        }),
        iconOnly: (
          <ActorWithBadge
            name={ownerName}
            imageUrl={actorImageFor(payload, "owner")}
            glyphType="arrow-left"
            tone="yellow"
            fallback={<SolidIcon type="arrow-left" tone="yellow" />}
            renderAvatar={renderAvatar}
          />
        ),
        isClickable: false,
      };
    }

    case "LISTING_PROPOSAL": {
      /*
       * The RATE, which every one of these payloads already carries and none
       * of these rows showed. "New commission proposal for X" told a seller
       * nothing they could act on: the whole question is what the number is,
       * and answering it costs nothing because listingNotifications already
       * sends `commissionRate` with all three proposal notifications.
       *
       * Rendered as an integer percent. The field is a number, so a stored 12
       * means 12% -- no arithmetic here, for the same reason the money rows
       * do none: the sender owns the unit.
       */
      const rate = typeof payload.commissionRate === "number" ? payload.commissionRate : null;
      const item = (payload.itemName as string) || "your listing";
      return {
        messageNode:
          rate !== null
            ? line("LISTING_PROPOSAL_withRate", "New commission proposal for {item}, {rate}%", {
                item,
                rate: String(rate),
              })
            : line("LISTING_PROPOSAL", "New commission proposal for {item}", { item }),
        iconOnly: <SolidIcon type="coin" tone="blue" />,
        isClickable: false,
      };
    }

    case "LISTING_PROPOSAL_ACCEPTED": {
      const rate = typeof payload.commissionRate === "number" ? payload.commissionRate : null;
      const item = (payload.itemName as string) || "your listing";
      return {
        messageNode:
          rate !== null
            ? line("LISTING_PROPOSAL_ACCEPTED_withRate", "Commission agreed for {item}, {rate}%", {
                item,
                rate: String(rate),
              })
            : line("LISTING_PROPOSAL_ACCEPTED", "Commission agreed for {item}", { item }),
        iconOnly: <SolidIcon type="check" tone="green" />,
        isClickable: false,
      };
    }

    case "LISTING_PROPOSAL_REJECTED": {
      const rate = typeof payload.commissionRate === "number" ? payload.commissionRate : null;
      const item = (payload.itemName as string) || "your listing";
      return {
        messageNode:
          rate !== null
            ? line("LISTING_PROPOSAL_REJECTED_withRate", "Commission proposal declined for {item}, {rate}%", {
                item,
                rate: String(rate),
              })
            : line("LISTING_PROPOSAL_REJECTED", "Commission proposal declined for {item}", { item }),
        iconOnly: <SolidIcon type="x" tone="red" />,
        isClickable: false,
      };
    }

    case "APP_NOTIFICATION": {
      // The only type whose copy the platform did not author. An installed app
      // supplies title + body, so there is nothing to look up and nothing to
      // phrase — the row's job is to render the app's words and say who sent
      // them, so a member is never left guessing what is talking to them.
      const title = (payload.title as string) || "";
      const appName = (payload.appName as string) || "";
      const bodyText = maybe(payload.body);
      return {
        messageNode: appName
          ? line("APP_NOTIFICATION_withApp", "{title} \u00b7 {app}", { title, app: appName })
          : line("APP_NOTIFICATION", "{title}", { title }),
        snippet: bodyText,
        // A box, not a checkmark: this is "an app is telling you something",
        // not "something completed".
        iconOnly: <SolidIcon type="package" tone="blue" />,
        // Only clickable when the app actually gave us somewhere to go, and
        // only when that somewhere survives validation.
        isClickable: safeNotificationUrl(payload.url) !== null,
      };
    }

    /*
     * ── Referral links on an artifact (T-303) ────────────────────────────
     *
     * Four rows, written from the reader's side. Two go to the REFERRER and
     * two to the artifact's owner, and the distinction matters: the same sale
     * produces one of each, so they must not read alike or an owner's bell and
     * a referrer's bell would be indistinguishable.
     *
     * A referrer never sees the BUYER. Who bought is the seller's business,
     * and the referrer is owed their commission, not the customer list.
     */
    case "REFERRAL_LINK_ASSIGNED": {
      const itemName = (payload.itemName as string) || "an item";
      const communityName = payload.communityName as string | undefined;
      return {
        messageNode: communityName
          ? line("REFERRAL_LINK_ASSIGNED_withCommunity",
                 "You can now earn by promoting {item} in {community}",
                 { item: itemName, community: communityName })
          : line("REFERRAL_LINK_ASSIGNED", "You can now earn by promoting {item}",
                 { item: itemName }),
        isClickable: true,
      };
    }

    case "REFERRAL_LINK_ACTIVATED": {
      /*
       * The moment the link becomes real. It exists because the invitation is
       * created with NO CODE -- nothing to share until a payout account is
       * connected -- so "your link is ready" is genuinely new information and
       * not a restatement of the invite.
       */
      const itemName = (payload.itemName as string) || "an item";
      return {
        messageNode: line("REFERRAL_LINK_ACTIVATED",
                          "Your referral link for {item} is ready to share",
                          { item: itemName }),
        isClickable: true,
      };
    }

    case "REFERRAL_SALE": {
      // To the REFERRER: what they earned. Never who bought.
      const itemName = (payload.itemName as string) || "an item";
      const amount = payload.commissionAmount as string | undefined;
      return {
        messageNode: amount
          ? line("REFERRAL_SALE_withAmount", "Your link sold {item}. You earned {amount}.",
                 { item: itemName, amount })
          : line("REFERRAL_SALE", "Your link sold {item}", { item: itemName }),
        isClickable: true,
      };
    }

    case "REFERRAL_SALE_OWNER": {
      // To the OWNER: who sold it, because that is the thing they cannot see
      // anywhere else on a sale that came through somebody else's link.
      const itemName = (payload.itemName as string) || "your item";
      const referrerName = (payload.referrerName as string) || "Someone";
      return {
        messageNode: line("REFERRAL_SALE_OWNER", "{referrer} sold {item} through their referral link",
                          { referrer: referrerName, item: itemName }),
        isClickable: true,
      };
    }

    default:
      // Unknown type — render a generic activity row rather than dropping
      // the record silently. Mirrors the legacy renderer's fall-through.
      return {
        messageNode:
          actor.name !== "Someone"
            ? line("UNKNOWN_withActor", "New activity from {actor}", { actor: actor.name })
            : line("UNKNOWN", "New activity"),
        isClickable: false,
      };
  }
}

/**
 * Return a notification payload's link only if it is safe to navigate to.
 *
 * `APP_NOTIFICATION` payloads carry a destination chosen by a third party, and
 * this row turns it into a click. A `javascript:` or `data:` URL here would be
 * script execution inside the community's own UI, wearing its branding.
 *
 * The write endpoint (POST /api/v1/communities/:tag/notifications) already
 * rejects those, so this is the second of two gates rather than the only one.
 * It exists because notification payloads are free-form JSON in the database:
 * this package cannot verify that a given row was written by that endpoint, and
 * a renderer that trusts its input is one bad writer away from being an XSS
 * sink. Accepts https, http, and single-slash site-relative paths; `//host` is
 * refused because it reads like a path and navigates off-origin.
 */
export function safeNotificationUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const url = raw.trim();
  if (!url) return null;

  if (url.startsWith("/")) {
    return url.startsWith("//") ? null : url;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * "€10.00" from an amount in the currency's smallest unit (the backend's
 * money convention), in the reader's locale. The divisor comes from the
 * currency itself, so a zero-decimal currency (JPY) is not divided by 100.
 * Returns null rather than a wrong number when either half is missing.
 */
export function formatMinorAmount(amount: unknown, currency: unknown, locale?: string): string | null {
  if (typeof amount !== "number" || !Number.isFinite(amount) || typeof currency !== "string" || !currency) return null;
  try {
    const fmt = new Intl.NumberFormat(locale || undefined, { style: "currency", currency: currency.toUpperCase() });
    const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
    return fmt.format(amount / 10 ** digits);
  } catch {
    return null;
  }
}

function shouldRouteToProfile(type: string): boolean {
  return (
    type === "FRIEND_REQUEST_INBOUND"
    || type === "FRIEND_REQUEST_ACCEPTED"
    || type === "FRIENDSHIP_CONFIRMED"
    || type === "MEMBERSHIP_REQUEST"
    || type === "MEMBER_JOINED"
    // Membership activity for admins (backend T-335): the member is the point.
    || type === "MEMBERSHIP_STARTED"
    || type === "MEMBERSHIP_RENEWED"
    || type === "MEMBERSHIP_TIER_CHANGED_ADMIN"
    || type === "MEMBERSHIP_ENDED"
    || type === "MEMBERSHIP_PAYMENT_FAILED_ADMIN"
  );
}

function toActorViews(
  actors: { name: string; usertag?: string; isVerified?: boolean; imageUrl?: string | null }[],
): NotificationActorView[] {
  return actors.map((a) => ({
    name: a.name,
    usertag: a.usertag ?? null,
    imageUrl: a.imageUrl ?? null,
    isVerified: a.isVerified ?? null,
  }));
}

function maybe(v: unknown): string | undefined {
  if (typeof v !== "string" || !v) return undefined;
  return cleanMentionMarkup(v);
}

function overlayToneClass(tone: "red" | "green" | "yellow" | "blue"): string {
  switch (tone) {
    case "red": return "bg-red-500";
    case "green": return "bg-green-500";
    case "yellow": return "bg-yellow-500";
    case "blue": return "bg-blue-500";
  }
}

// ─── Inline glyph primitives ───────────────────────────────────────
// Tiny SVG icons so the package has no lucide-react runtime dep at
// the row level — keeps the bundle slim. Consumers can swap via the
// slot pattern in future PRs if needed.

function Glyph({ type }: { type: "heart" | "check" | "people" }) {
  const props = { width: 10, height: 10, viewBox: "0 0 24 24", fill: "currentColor" } as const;
  if (type === "heart") {
    return (
      <svg {...props} style={{ color: "white" }}>
        <path d="M12 21s-7-4.35-9.5-9.5C1 8 3 4 7 4c2 0 3.5 1 5 3 1.5-2 3-3 5-3 4 0 6 4 4.5 7.5C19 16.65 12 21 12 21z" />
      </svg>
    );
  }
  if (type === "check") {
    return (
      <svg {...props} style={{ color: "white" }}>
        <path d="M20 6L9 17l-5-5" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg {...props} style={{ color: "white" }}>
      <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
      <circle cx="9" cy="7" r="4" stroke="currentColor" strokeWidth="2" fill="none" />
    </svg>
  );
}

/**
 * A person with a small glyph badge over them.
 *
 * ── Why these rows get a person at all ─────────────────────────────────────
 *
 * Twelve rows used `iconOnly`, which replaces the avatar entirely with a grey
 * glyph tile. Six of those name a person in their own sentence, so the bell
 * read "Ana Ribeiro requested to list Founder Breakfast" beside a tile with no
 * Ana in it. The composite is not new -- it is what the reaction rows have
 * always used -- it was simply never applied to the commerce and listing
 * family.
 *
 * Falls back to the plain glyph tile when there is no avatar to draw, which is
 * every row written before the backend started resolving one. So this degrades
 * to exactly today's appearance rather than to a blank circle.
 */
type GlyphType = "shield" | "star" | "package" | "ban" | "arrow-left" | "coin" | "x" | "check" | "gift" | "people";

/** The glyph shapes, shared by the full tile and the small overlay badge. */
function glyphPath(type: GlyphType): ReactNode {
  switch (type) {
    case "shield":
      return <path d="M12 2L4 5v6c0 5 3 9 8 11 5-2 8-6 8-11V5l-8-3z" />;
    case "star":
      return <path d="M12 2l3 6.5L22 10l-5.5 4.5L18 22l-6-3.5L6 22l1.5-7.5L2 10l7-1.5z" />;
    case "package":
      return <path d="M3 7l9-4 9 4-9 4-9-4zm0 5l9 4 9-4M3 17l9 4 9-4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case "ban":
      return <><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M5 5l14 14" stroke="currentColor" strokeWidth="2" /></>;
    case "arrow-left":
      return <path d="M19 12H5M12 19l-7-7 7-7" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case "coin":
      return <><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M8 12h8M12 8v8" stroke="currentColor" strokeWidth="2" /></>;
    case "x":
      return <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case "check":
      return <path d="M20 6L9 17l-5-5" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case "people":
      return (
        <g stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5" />
        </g>
      );
    case "gift":
      return (
        <g stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="8" width="18" height="4" rx="1" />
          <path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
          <path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5" />
        </g>
      );
  }
}

function ActorWithBadge({
  name,
  imageUrl,
  glyphType,
  tone,
  fallback,
  renderAvatar,
}: {
  name: string;
  imageUrl: string | null;
  glyphType: GlyphType;
  tone: "red" | "green" | "yellow" | "blue" | "neutral";
  /** Drawn instead when there is no avatar: today's plain glyph tile. */
  fallback: ReactNode;
  renderAvatar?: (props: { name: string; imageUrl: string | null; size: number }) => React.ReactNode;
}): ReactNode {
  if (!imageUrl) return fallback;
  const palette = TONES[tone] ?? TONES.neutral;
  return (
    <div className="relative shrink-0" style={{ width: 40, height: 40 }}>
      <Avatar name={name} imageUrl={imageUrl} size={40} renderAvatar={renderAvatar} />
      <div
        className="absolute flex items-center justify-center rounded-full"
        style={{
          right: -2,
          bottom: -2,
          width: 19,
          height: 19,
          background: palette.bg === TONES.neutral.bg ? "var(--bg-color, #fff)" : palette.bg,
          /* A ring in the surface colour is what makes the overlap read as
             depth rather than as two shapes that happen to touch. */
          boxShadow: "0 0 0 2px var(--bg-color, #fff)",
          color: palette.fg,
        }}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          {glyphPath(glyphType)}
        </svg>
      </div>
    </div>
  );
}

/**
 * The avatar for the person a row's sentence names.
 *
 * Resolved at READ time by the backend and written onto the payload as
 * `<role>AvatarUrl`, with a couple of older shapes accepted because some
 * payloads already carried a nested user object before any of this. A stored
 * URL would have been wrong the moment somebody changed their photo, and
 * notifications sit in the bell for months.
 *
 * Returns null for every row written before that resolution existed, and the
 * composite falls back to the plain glyph tile -- so old rows keep rendering
 * exactly as they always did.
 */
function actorImageFor(payload: Record<string, unknown>, role: string): string | null {
  const direct = payload[`${role}AvatarUrl`] ?? payload[`${role}Image`] ?? payload[`${role}ImageUrl`];
  if (typeof direct === "string" && direct) return direct;
  const nested = payload[role] as Record<string, unknown> | undefined;
  const fromNested = nested?.avatarUrl ?? nested?.profileImage;
  return typeof fromNested === "string" && fromNested ? fromNested : null;
}

const INHERIT = "var(--text-color, currentColor)";

/**
 * The four semantic states a row can be in, plus neutral.
 *
 * Deliberately not tokens: a community sets --brand-color, and if these read
 * from it then a community with a red brand would have every notification
 * look critical. What happened to your money is not a branding decision.
 *
 * Both halves are tuned to sit on either theme ground -- the fills are low
 * alpha so they darken rather than glare, and the foregrounds are picked to
 * clear 4.5:1 against both.
 */
const TONES: Record<string, { bg: string; fg: string }> = {
  green:  { bg: "rgba(47,125,79,0.14)",  fg: "#2f7d4f" },
  red:    { bg: "rgba(166,50,50,0.14)",  fg: "#a63232" },
  yellow: { bg: "rgba(154,101,20,0.16)", fg: "#9a6514" },
  blue:   { bg: "rgba(47,95,143,0.14)",  fg: "#2f5f8f" },
  neutral:{ bg: "rgba(128,128,128,0.10)", fg: INHERIT },
};

function SolidIcon({
  type,
  tone = "neutral",
}: {
  type: GlyphType;
  /*
   * Tone is honoured again.
   *
   * It used to be accepted and thrown away -- "system icons are NEUTRAL
   * (muted grey), not brand/semantic-tinted, per the PR-2 redesign" -- while
   * twelve call sites went on passing green, red, yellow and blue into
   * nothing.
   *
   * Neutral was the right call when a bell carried reactions and mentions:
   * colour there is decoration, and a column of coloured dots is noise. It
   * stopped being right once the same list started carrying refunds, failed
   * payouts, disputes and deadlines. A member scanning twenty rows needs to
   * find the one that costs money, and shape alone does not do that at 40px.
   *
   * So: four semantic states, never the brand hue. The colour means what
   * HAPPENED, not whose product it is, which is also why these are fixed
   * values rather than community custom properties -- a community whose brand
   * is red must not have every row read as critical.
   */
  tone?: "red" | "green" | "yellow" | "blue" | "neutral";
}) {
  const path = glyphPath(type);

  const palette = TONES[tone] ?? TONES.neutral;
  return (
    <div
      className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
      style={{ background: palette.bg }}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="currentColor"
        style={{ color: palette.fg, opacity: palette.fg === INHERIT ? 0.6 : 1 }}
      >
        {path}
      </svg>
    </div>
  );
}

/** Inline bell-off glyph for the mute affordance (no lucide runtime dep). */
function BellOffIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      <path d="M18.63 13A17.9 17.9 0 0 1 18 8" />
      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
      <path d="M18 8a6 6 0 0 0-9.33-5" />
      <path d="M1 1l22 22" />
    </svg>
  );
}
