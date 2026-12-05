import React from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { K } from "../../constants/colors";
import { fonts } from "../../constants/typography";
import { SUPPORT_EMAIL } from "../../constants/support";
import { logEvent } from "../../services/braze";
import { failureCopy, type OfferingsFailure } from "./offeringsFailure";

interface Props {
  visible: boolean;
  failure: OfferingsFailure;
  /** Where this was opened from, so the event can tell gate from onboarding. */
  isGate: boolean;
  onDismiss: () => void;
  /** `loadOfferings`. Resolves to whether an offering is now loaded. */
  onRetry: () => Promise<boolean>;
}

/**
 * The troubleshooting sheet Bryan approved on 2026-12-03: *"tapping it shows
 * the explanation + troubleshooting instructions specific to the DETECTED
 * billing error, with a retry afterwards."*
 *
 * ## Why a sheet and not the toast we had
 * The old failure path was a ONE-LINE TOAST fired from inside the purchase
 * handler (`PaywallScreen`, pre-2026-12-03). Two things were wrong with it.
 * It only appeared **on tap**, so the member had already read `$19.99` off a
 * card whose price we could not honour — Bryan's actual complaint. And one
 * line cannot carry four steps, so the member was told their store was broken
 * and given nothing to do about it.
 *
 * ## 🔴 The retry here is MANUAL, and that is the whole point
 * Do not read this as the auto-retry coming back. A bounded backoff
 * (`[1500, 4000, 9000]`) shipped 2026-11-16, ran 22 times across 10 failing
 * sessions, and **recovered zero** — both causes are stable states, so waiting
 * 14.5 seconds cannot change either, and it cost the member 14.5s of a dead
 * button. That finding stands.
 *
 * A retry *after the member has gone and fixed their Play sign-in* is a
 * different mechanism entirely: the state it re-reads has actually changed. It
 * is only ever fired by a tap, never on a timer. Keep it that way.
 *
 * ## 🔴 Never fall back to the list price
 * If the retry fails again the explanation STAYS on screen and `stillFailing`
 * is added under it. Bryan: *"if billing is still unavailable, keep the
 * explanation visible and never show the default $19.99."* The card behind
 * this sheet renders the failed state instead of `FALLBACK_MONTHLY`, so there
 * is no path back to a price we cannot charge.
 */
export function BillingTroubleshootingSheet({
  visible,
  failure,
  isGate,
  onDismiss,
  onRetry,
}: Props) {
  const insets = useSafeAreaInsets();
  const copy = failureCopy(failure);
  const [retrying, setRetrying] = React.useState(false);
  const [retried, setRetried] = React.useState(false);

  // Opening it is the member reading the explanation — count that, and count
  // it per cause. `failure` is what the sheet is actually keyed on, so this
  // tells us whether the copy we wrote matches the errors people get.
  React.useEffect(() => {
    if (!visible) return;
    setRetried(false);
    logEvent("onboarding_paywall_troubleshooting_opened", {
      failure,
      is_gate: isGate,
    });
  }, [visible, failure, isGate]);

  const retry = async () => {
    setRetrying(true);
    let recovered = false;
    try {
      recovered = await onRetry();
    } finally {
      setRetrying(false);
    }
    // 🔑 Logged on BOTH outcomes. The automatic backoff was deleted because its
    // success event never arrived once — which only told us anything because
    // the failures were counted too. Same contract here: if `recovered` is
    // never true across a release, a manual retry is no better than the
    // automatic one was and this button should go.
    logEvent("onboarding_paywall_troubleshooting_retry", {
      failure,
      is_gate: isGate,
      recovered,
    });
    setRetried(true);
    // Recovered means real prices are on the cards behind this sheet, so the
    // sheet has nothing left to say. Get out of the way.
    if (recovered) onDismiss();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onDismiss}
    >
      <View style={styles.root}>
        <TouchableOpacity
          style={styles.scrim}
          activeOpacity={1}
          onPress={onDismiss}
        />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
          <View style={styles.handleRow}>
            <View style={styles.handle} />
          </View>

          {/* 🔴 Scrollable and height-capped. Four steps with details run past
              the bottom of a 780dp S24 — the same overflow that put Restore
              Purchase off the screen on the paywall itself. */}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.titleBlock}>
              <Text style={styles.title}>{copy.sheetTitle}</Text>
              <Text style={styles.explanation}>{copy.sheetExplanation}</Text>
            </View>

            <View style={styles.steps}>
              {copy.steps.map((step, i) => (
                <View key={step.title} style={styles.step}>
                  <View style={styles.stepNumber}>
                    <Text style={styles.stepNumberText}>{i + 1}</Text>
                  </View>
                  <View style={styles.stepBody}>
                    <Text style={styles.stepTitle}>{step.title}</Text>
                    {step.detail ? (
                      <Text style={styles.stepDetail}>{step.detail}</Text>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>

            {/* Only after a retry has actually failed — saying it up front
                would be telling the member not to bother trying. */}
            {retried ? (
              <Text style={styles.stillFailing}>{copy.stillFailing}</Text>
            ) : null}

          </ScrollView>

          {/* 🔴 PINNED OUTSIDE THE SCROLLVIEW, 2026-12-04. Bryan: *"make sure
              users can contact support on both platforms if retrying doesn't
              work."* It was already on both platforms — but it was in here with
              the steps, and the sheet caps at 88% of the screen, so on a 780dp
              S24 four expanded steps pushed BOTH buttons under the fold. The
              member had to know to scroll a sheet to find the retry and the
              support link. Same overflow that put Restore Purchase off the
              paywall. Out here they are always on screen and the steps scroll
              behind them.

              ⚠️ `stillFailing` stays inside the scroll, so after a failed retry
              the sentence explaining it may be out of view while this Email
              button is not. That is the right way round — the action survives
              even when the prose scrolls away. */}
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={retry}
              disabled={retrying}
              activeOpacity={0.85}
            >
              {retrying ? (
                <ActivityIndicator color={K.textLight} />
              ) : (
                <Text style={styles.primaryBtnText}>Try again</Text>
              )}
            </TouchableOpacity>
            {/* A plain mailto, not `buildSupportMailto`. That helper prefills
                the account id, and this screen is reached BEFORE the member
                has an account on the onboarding path — there would be nothing
                to put in it. */}
            <TouchableOpacity
              onPress={() => {
                logEvent("onboarding_paywall_troubleshooting_support", {
                  failure,
                  is_gate: isGate,
                });
                void Linking.openURL(
                  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                    "Reset — can't load subscription options",
                  )}`,
                );
              }}
              style={styles.ghostBtn}
              activeOpacity={0.7}
            >
              <Text style={styles.ghostBtnText}>
                Email {SUPPORT_EMAIL}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "flex-end",
  },
  scrim: { flex: 1 },
  sheet: {
    backgroundColor: K.bone,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingTop: 12,
    paddingHorizontal: 24,
    maxHeight: "88%",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 24,
  },
  handleRow: { alignItems: "center", marginBottom: 8 },
  handle: {
    width: 36,
    height: 5,
    borderRadius: 100,
    backgroundColor: K.brown,
    opacity: 0.2,
  },
  // 🔴 `flexShrink: 1` IS REQUIRED, not tidying. React Native defaults
  // flexShrink to 0 (the web defaults it to 1). The sheet is capped at
  // maxHeight 88%, and since 2026-12-04 the action row is a SIBLING of this
  // ScrollView rather than content inside it — so with flexShrink 0 a tall
  // steps list refuses to give up any height and the pinned Try again / Email
  // row is clipped straight out of the sheet. Which is worse than where it
  // started: before, it was merely below the fold and could be scrolled to.
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingTop: 16, paddingBottom: 24, gap: 24 },
  titleBlock: { gap: 8 },
  title: {
    fontFamily: fonts.catalogue,
    fontSize: 26,
    lineHeight: 31,
    letterSpacing: -0.26,
    color: K.brown,
  },
  explanation: {
    fontFamily: fonts.catalogue,
    fontSize: 15,
    lineHeight: 21,
    letterSpacing: -0.15,
    color: K.textMuted,
  },
  steps: { gap: 16 },
  step: { flexDirection: "row", gap: 12 },
  stepNumber: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: K.blue,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  stepNumberText: {
    fontFamily: fonts.catalogueMedium,
    fontSize: 13,
    color: K.brown,
  },
  stepBody: { flex: 1, gap: 2 },
  stepTitle: {
    fontFamily: fonts.catalogueMedium,
    fontSize: 15,
    lineHeight: 20,
    letterSpacing: -0.15,
    color: K.brown,
  },
  stepDetail: {
    fontFamily: fonts.catalogue,
    fontSize: 14,
    lineHeight: 19,
    letterSpacing: -0.14,
    color: K.textMuted,
  },
  stillFailing: {
    fontFamily: fonts.catalogue,
    fontSize: 14,
    lineHeight: 19,
    letterSpacing: -0.14,
    color: K.err,
  },
  // 🔑 The hairline and the background are NOT decoration. Pinned outside the
  // ScrollView, this row sits directly on top of whatever step happens to be
  // mid-scroll — on a 780dp S24 that is step 3, sliced mid-sentence. Without a
  // rule the sheet reads as a rendering bug ("the text is cut off") rather than
  // as a scrollable body under a fixed footer. `bone` matches the sheet so the
  // steps disappear UNDER the row instead of showing through it.
  actions: {
    gap: 12,
    paddingTop: 16,
    backgroundColor: K.bone,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: K.border,
  },
  primaryBtn: {
    minHeight: 52,
    borderRadius: 4,
    backgroundColor: K.brown,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: {
    fontFamily: fonts.catalogue,
    fontSize: 18,
    letterSpacing: -0.18,
    color: K.textLight,
  },
  ghostBtn: { minHeight: 36, alignItems: "center", justifyContent: "center" },
  ghostBtnText: {
    fontFamily: fonts.catalogueMedium,
    fontSize: 14,
    letterSpacing: -0.14,
    color: K.brown,
    textDecorationLine: "underline",
  },
});
