import { Platform } from "react-native";
import { SUPPORT_EMAIL } from "../../constants/support";

/**
 * Why the RevenueCat offering could not be fetched, in the only terms a member
 * can act on. Measured over 14 days on Android (2026-11-19), then re-counted
 * by unique MEMBER on 2026-12-03 — the second basis is the one that matters,
 * and it moved the split a long way:
 *
 *   • `blocked`        5 members — RevenueCat `PurchaseNotAllowedError`, whose
 *     underlying Play message is "Billing is not available in this device …
 *     ErrorCode: BILLING_UNAVAILABLE". A property of the member's device or
 *     Play account: no Play Store, signed out, restricted/child account.
 *   • `misconfigured`  3 members — RevenueCat `ConfigurationError`. See the
 *     copy table below for what this one actually turned out to be; it is NOT
 *     "our dashboard is broken", which is what we first told people.
 *
 * 🔴 The event counts (29 vs 3) overweight `blocked`, because a member whose
 * device cannot pay taps Subscribe again and again. By member it is 5 vs 3, so
 * our own error class is ~38% of diagnosable failures rather than ~9%. Quote
 * the member basis.
 *
 * ⚠️ Matched on `error_readable`, which is best-effort and may be absent, with
 * the numeric code as the fallback. The code is **RevenueCat's
 * `PurchasesErrorCode`**, NOT Play's response code — the same integer means
 * different things in the two schemes, which is exactly how we recorded the
 * wrong cause for this bug once already.
 */
export type OfferingsFailure = "blocked" | "misconfigured" | "unknown";

export function classifyOfferingsFailure(
  error: { error_code?: string; error_readable?: string } | undefined,
): OfferingsFailure {
  const readable = error?.error_readable;
  if (readable === "PurchaseNotAllowedError") return "blocked";
  if (readable === "ConfigurationError") return "misconfigured";
  if (error?.error_code === "3") return "blocked";
  if (error?.error_code === "23") return "misconfigured";
  return "unknown";
}

export interface TroubleshootingStep {
  title: string;
  detail?: string;
}

export interface FailureCopy {
  /** The card's title, in place of a price. */
  cardTitle: string;
  /** The card's body, in place of a price. */
  cardBody: string;
  /** The card's CTA, which opens the sheet. */
  cardCta: string;
  /** The sheet's heading. */
  sheetTitle: string;
  /** What happened, before any instruction. */
  sheetExplanation: string;
  steps: TroubleshootingStep[];
  /** Shown under the steps when a manual retry failed again. */
  stillFailing: string;
}

/**
 * 🔴 THIS COPY IS BRYAN'S. Approved 2026-12-03 in the Android billing thread:
 * *"Let's move forward with the revised troubleshooting copy, manual retry
 * option and support contact."* The card's title, body and CTA are his exact
 * strings. Do not reword any of it here — route a change through him.
 *
 * 🔴🔴 THE `misconfigured` COPY IS THE *REVISED* VERSION, AND THE DIFFERENCE
 * MATTERS. The first draft said *"This one's on us — nothing to fix on your
 * end"*, on the belief that `ConfigurationError` meant our RevenueCat
 * dashboard was wrong. It did not. `error_underlying` had carried the real
 * store message since 2026-11-16 and it is the same single value on all 10
 * events:
 *
 *   "There's a problem with your configuration. None of the products
 *    registered in the RevenueCat dashboard could be fetched from the Play
 *    Store. More information: https://rev.cat/why-are-offerings-empty"
 *
 * A global dashboard or credential fault is RULED OUT: it would break every
 * Android member, and Android purchases are device-verified. Our own memory
 * already records what produces exactly this message — a **non-Play install**
 * (`installerPackageName=null`), which cannot resolve real Play Billing
 * offers. So the honest copy names the install, and gives the member the one
 * step that actually fixes it: reinstall from the Play Store. The old copy was
 * false AND withheld the fix.
 *
 * 🔴 DO NOT ADD "our team has been notified". We log the event; there is no
 * alert on it. That sentence would be a lie until someone wires one up — a
 * copy claim can quietly require engineering to become true.
 */
const ANDROID = Platform.OS === "android";

/** "Google Play Store" / "App Store" — the member's actual store. */
const STORE = ANDROID ? "Google Play Store" : "App Store";

/**
 * 🔴 Bryan's title names Google Play, because he was answering an Android
 * question — the bug, the members and the measurements are all Android. This
 * screen is NOT Android-only, and offerings can fail on iOS too, so rendering
 * "Google Play billing is unavailable" on an iPhone would state something
 * false about a store that is not involved. iOS gets the same sentence about
 * its own store. ⚠️ The iOS strings are therefore OURS, not his — flag them
 * if iOS copy ever goes to him.
 *
 * ⚠️ It has to read as a SINGULAR mass noun, because it is interpolated into
 * "… is unavailable". "In-app purchases" was the first iOS value and rendered
 * **"In-app purchases is unavailable"** on device. If this is ever reworded,
 * say the new value out loud in that sentence first.
 */
const BILLING = ANDROID ? "Google Play billing" : "App Store billing";

const SIGN_IN_STEP: TroubleshootingStep = ANDROID
  ? {
      title: "Check you're signed in to the Google Play Store",
      detail:
        "Open the Play Store and tap your profile picture, top right. If it offers to sign you in, sign in with the Google account you want to pay with.",
    }
  : {
      title: "Check you're signed in to the App Store",
      detail:
        "Open Settings and tap your name at the top. If it offers to sign you in, sign in with the Apple Account you want to pay with.",
    };

const RESTRICTIONS_STEP: TroubleshootingStep = ANDROID
  ? {
      title: "Make sure it's a personal Google account",
      detail:
        "Work, school and child accounts often can't make purchases at all. If you have a personal account, switch to it in the Play Store.",
    }
  : {
      title: "Check purchases aren't restricted",
      detail:
        "In Settings, go to Screen Time → Content & Privacy Restrictions → iTunes & App Store Purchases, and make sure In-app Purchases is set to Allow.",
    };

const UPDATE_STEP: TroubleshootingStep = ANDROID
  ? {
      title: "Update the Google Play Store",
      detail:
        "In the Play Store, go to Settings → About → Update Play Store. An out-of-date Play Store is a common cause.",
    }
  : {
      title: "Check for an iOS update",
      detail:
        "In Settings, go to General → Software Update. An out-of-date iOS can stop purchases from loading.",
    };

const RESTART_STEP: TroubleshootingStep = {
  title: "Restart your device, then try again",
  detail: "Come back here and tap Try again below.",
};

const SUPPORT_STEP: TroubleshootingStep = {
  title: "Still stuck? Email us",
  detail: `Write to ${SUPPORT_EMAIL} and tell us what you saw here. We'll work it out with you.`,
};

const FAILURE_COPY: Record<OfferingsFailure, FailureCopy> = {
  /** 5 of 8 diagnosable Android failures. The member's device or store account. */
  blocked: {
    cardTitle: `${BILLING} is unavailable`,
    cardBody:
      "We couldn't load your subscription options. Let's see if we can resolve the issue.",
    cardCta: "View troubleshooting steps",
    sheetTitle: `${BILLING} is unavailable`,
    // 🔴 BRYAN'S EXACT SENTENCE, approved 2026-12-04 in the Android billing
    // thread: *"Let's simplify the troubleshooting intro on both platforms to:
    // 'We couldn't connect to the App Store to load your subscription options.
    // Try the steps below to resolve the issue.' Use the Google Play
    // equivalent on Android."* `${STORE}` is what makes it the Play equivalent
    // — it renders his string verbatim on iOS. Do not reword it here.
    //
    // ⚠️ What this REPLACED, in case it is ever missed: *"…That's usually
    // something in your ${STORE} account rather than anything to do with your
    // Reset account…"* — a sentence that stopped the member suspecting their
    // Reset subscription was broken. Bryan asked for the shorter version
    // knowing the screen; if members start writing in convinced their Reset
    // account is at fault, that dropped clause is the first thing to put back.
    sheetExplanation: `We couldn't connect to the ${STORE} to load your subscription options. Try the steps below to resolve the issue.`,
    steps: [SIGN_IN_STEP, RESTRICTIONS_STEP, UPDATE_STEP, RESTART_STEP],
    stillFailing: `${BILLING} still isn't answering. If you've worked through the steps above, email ${SUPPORT_EMAIL} and we'll pick it up from there.`,
  },

  /**
   * 3 of 8. Near-certainly a non-Play install — see the note above. The steps
   * lead with the reinstall, because that is the one action that resolves it.
   */
  misconfigured: {
    // 🔴 NOT "We couldn't load your subscription options" — that is the first
    // sentence of `cardBody`, which sits directly beneath it, and the card
    // rendered the identical sentence twice on device. Bryan's own Android
    // pair sets the shape: the TITLE names the wall, the BODY is his fixed
    // "We couldn't load … Let's see if we can resolve the issue."
    cardTitle: ANDROID
      ? "Play billing isn't available for this install"
      : "The App Store didn't return any options",
    cardBody:
      "We couldn't load your subscription options. Let's see if we can resolve the issue.",
    cardCta: "View troubleshooting steps",
    sheetTitle: ANDROID
      ? "Play billing isn't available for this install"
      : "The App Store didn't return any options",
    sheetExplanation: ANDROID
      ? "The Play Store couldn't return any subscription options for this copy of Reset. That usually means the app didn't come from the Google Play Store — purchases only work on a Play Store install."
      : "The App Store couldn't return any subscription options for this copy of Reset.",
    steps: ANDROID
      ? [
          {
            title: "Reinstall Reset from the Google Play Store",
            detail:
              "Uninstall this copy, then search for Reset in the Play Store and install it from there. Your account and your Type are safe — sign back in and they'll be waiting.",
          },
          SIGN_IN_STEP,
          SUPPORT_STEP,
        ]
      : [SIGN_IN_STEP, RESTART_STEP, SUPPORT_STEP],
    stillFailing: `Still nothing. Email ${SUPPORT_EMAIL} and tell us what you saw here — we'll get you set up.`,
  },

  /**
   * No cause we recognise, including the "offering with no packages" case,
   * which never sets a classification. Everything here has to be true of a
   * failure we cannot name, so it claims nothing about whose fault it is.
   */
  unknown: {
    // Says only that something is in the way — we genuinely do not know what,
    // and naming a cause here would be the same mistake as "this one is on us".
    cardTitle: "Something's blocking your subscription options",
    cardBody:
      "We couldn't load your subscription options. Let's see if we can resolve the issue.",
    cardCta: "View troubleshooting steps",
    sheetTitle: "Something's blocking your subscription options",
    // 🔴 BRYAN'S EXACT SENTENCE, approved 2026-12-04 in the Android billing
    // thread, answering whether his `blocked` intro should be used everywhere:
    // *"Let's keep the wording specific to each scenario and retain your
    // troubleshooting steps. For the unknown error, let's simplify the intro
    // to: 'We couldn't load your subscription options. Try the steps below, or
    // contact us if you need help.'"*
    //
    // 🔑 THE THREE INTROS ARE DELIBERATELY DIFFERENT, and that IS the decision
    // — not drift, and not something to tidy up. `blocked` names the failed
    // connection, `misconfigured` names the install, and this one names no
    // cause at all, because we do not know one. Do not unify them.
    //
    // ⚠️ What this REPLACED: *"Something stopped your subscription options
    // from loading. Most often it's the connection or the ${STORE}."* — which
    // guessed at a cause ("most often") for a failure we cannot classify.
    //
    // ✅ "contact us" is honest here and was checked, not assumed: the pinned
    // footer carries the support email on EVERY variant (it is a sibling of
    // the ScrollView, not conditional), and SUPPORT_STEP is step 4 below.
    sheetExplanation:
      "We couldn't load your subscription options. Try the steps below, or contact us if you need help.",
    steps: [
      {
        title: "Check your internet connection",
        detail:
          "Switch between Wi-Fi and mobile data if you can — then tap Try again below.",
      },
      SIGN_IN_STEP,
      RESTART_STEP,
      SUPPORT_STEP,
    ],
    stillFailing: `It's still not loading. Email ${SUPPORT_EMAIL} and tell us what you saw here, and we'll take it from there.`,
  },
};

export function failureCopy(failure: OfferingsFailure): FailureCopy {
  return FAILURE_COPY[failure] ?? FAILURE_COPY.unknown;
}
