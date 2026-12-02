import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  Alert,
  Linking,
  Platform,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  TextInput,
  ActivityIndicator,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { K } from "../../constants/colors";
import { typography, spacing, radius } from "../../constants/typography";
import { DIETARY_RESTRICTIONS, TASTE_CLUSTERS } from "../../constants/types";
import {
  AI_DISCLOSURE_URL,
  PRIVACY_POLICY_URL,
  TERMS_OF_USE_URL,
} from "../../constants/legal";
import {
  SUPPORT_EMAIL,
  buildSupportMailto,
} from "../../constants/support";
import Constants from "expo-constants";
import { setAiConsent as persistAiConsent } from "../../services/aiConsent";
import { Pill } from "../../components";
import { useApp } from "../../context/AppContext";
import { logout, deleteAccount } from "../../services/auth";
import * as BrazeService from "../../services/braze";
import { resetAppOpenFlowGate } from "../../utils/appOpenFlowGate";
import { shouldShowExperiments } from "../../../modules/build-env";
import {
  triggerJsErrorProbe,
  triggerNativeCrashProbe,
} from "../../services/crashReporting";

const NOTIFICATION_PREFS_KEY = "notification_preferences";

// Notification categories — PRD §19.3 forbids check-in reminder pushes, so
// they are intentionally absent from this list.
const NOTIFICATION_CATEGORIES = [
  { id: "meals", label: "Daily Meal Plan" },
  { id: "observations", label: "Ester Observations" },
  { id: "weekly", label: "Weekly Review" },
];

export function SettingsScreen() {
  const navigation = useNavigation();
  const {
    state,
    setDietaryRestrictions,
    setTastePreferences,
    clearAuth,
    resetState,
    setHomeV2Enabled,
    setAppOpenFlowEnabled,
    setUseNewSurveyFlow,
    setAiConsent,
  } = useApp();

  // Opens the user's mail app with the support address, subject and the
  // diagnostic footer prefilled. Falls back to an alert showing the address if
  // the device has no mail client configured — otherwise the tap would appear
  // to do nothing, which is the exact failure this row is fixing.
  const openSupportEmail = async () => {
    const url = buildSupportMailto({
      appVersion: Constants.expoConfig?.version ?? "unknown",
      platform: Platform.OS,
      userId: state.auth.authUser?.id,
    });
    try {
      const supported = await Linking.canOpenURL(url);
      if (!supported) throw new Error("no mail client");
      await Linking.openURL(url);
    } catch {
      Alert.alert(
        "Email us",
        `We couldn't open your mail app. You can reach us at ${SUPPORT_EMAIL}.`,
      );
    }
  };

  // Notification toggles — persisted via AsyncStorage
  const [notifications, setNotifications] = useState<Record<string, boolean>>(
    Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c.id, true]))
  );

  // Account-deletion confirmation modal
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);

  /** Gates the avoidance on the delete dialog; see the comment there. */
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setKeyboardUp(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    BrazeService.logEvent("profile_settings");
    AsyncStorage.getItem(NOTIFICATION_PREFS_KEY).then((stored) => {
      if (stored) setNotifications(JSON.parse(stored));
    });
  }, []);

  // Local state for dietary restrictions editing
  const [editingDiet, setEditingDiet] = useState(false);
  const [dietSelection, setDietSelection] = useState<string[]>(
    state.user.dietaryRestrictions
  );

  // Local state for taste preferences editing
  const [editingTaste, setEditingTaste] = useState(false);
  const [tasteSelection, setTasteSelection] = useState<string[]>(
    state.user.tastePreferences
  );

  const toggleNotification = (id: string) => {
    setNotifications((prev) => {
      const updated = { ...prev, [id]: !prev[id] };
      AsyncStorage.setItem(NOTIFICATION_PREFS_KEY, JSON.stringify(updated));
      BrazeService.setCustomAttribute(`notification_pref_${id}`, updated[id]);
      return updated;
    });
  };

  const toggleDietOption = (id: string) => {
    if (id === "none") {
      setDietSelection(["none"]);
      return;
    }
    setDietSelection((prev) => {
      const filtered = prev.filter((s) => s !== "none");
      return filtered.includes(id)
        ? filtered.filter((s) => s !== id)
        : [...filtered, id];
    });
  };

  const saveDietaryRestrictions = () => {
    setDietaryRestrictions(dietSelection);
    setEditingDiet(false);
  };

  const selectTaste = (id: string) => {
    setTasteSelection([id]);
  };

  const saveTastePreferences = () => {
    setTastePreferences(tasteSelection);
    setEditingTaste(false);
  };

  // RES-188 — grant / withdraw third-party-AI data-sharing consent. Withdrawing
  // turns all AI features off and returns the user to the non-AI experience;
  // for subscribers we're honest that paid features can't run without it.
  const aiConsentGranted = state.user.aiConsentGranted === true;

  const applyAiConsent = async (status: "granted" | "declined") => {
    // Optimistic: reflect immediately, reconcile from the server response.
    setAiConsent(status === "granted", status !== "granted");
    try {
      const next = await persistAiConsent(status);
      setAiConsent(next.consent?.status === "granted", next.needsPrompt);
    } catch {
      // Revert on failure so the toggle never lies about the saved state.
      setAiConsent(aiConsentGranted, !aiConsentGranted);
      Alert.alert(
        "Couldn't update",
        "We couldn't save that change. Please try again.",
      );
    }
  };

  const handleAiConsentToggle = (nextOn: boolean) => {
    if (nextOn) {
      applyAiConsent("granted");
      return;
    }
    const isPro = state.user.subscriptionTier !== "free";
    Alert.alert(
      "Turn off AI personalization?",
      isPro
        ? "Ester, insights, and meal reasoning will stop, and your data will no longer be shared with our AI partners. Your paid features rely on this processing, so they won't run until you turn it back on."
        : "Ester, insights, and meal reasoning will stop, and your data will no longer be shared with our AI partners. You can turn this back on anytime.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Turn off",
          style: "destructive",
          onPress: () => applyAiConsent("declined"),
        },
      ],
    );
  };

  const handleSignOut = () => {
    Alert.alert("Sign Out", "You'll need to sign in again next time.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        onPress: async () => {
          /**
           * 🔑 Logged BEFORE logout(), and the order is load-bearing: logout()
           * calls BrazeService.wipeData(), which resets the Amplitude user id
           * and clears the Braze identity. Logging after it would attribute the
           * sign-out to a brand-new anonymous identity instead of the member who
           * actually signed out — which is exactly what makes it uncountable.
           * Same reason, same ordering as onboarding_paywall_signOutCTA.
           *
           * 🔴 WHY THIS EXISTS AT ALL. Until 2026-12-02 this path logged nothing,
           * and it is the path a REAL member uses — someone switching accounts
           * who means to keep using the app. The only instrumented logout was
           * the paywall one, which fires during onboarding and is an ABANDONMENT
           * door: measured over 180 days, all 50 of those users quit in the same
           * minute they signed out, so not one of them could show whether the
           * Braze SDK came back. We had the bug (wipeData() disabled the SDK
           * permanently, fixed in 4a90d73) and no way to size it, because the
           * only door we could count was the one nobody returns through.
           * 🔑 Pair with the Braze profile check: a member live in Amplitude and
           * stale in Braze SDK events is an affected member. Exclude backend-sent
           * events (braze.constants.ts BrazeEvents + the window_* family) — those
           * arrive via REST and are present even when the SDK is dead. And note
           * reengagement_* is SYSTEM-sent: a re-engagement send is evidence of
           * DORMANCY, never of liveness.
           */
          BrazeService.logEvent("profile_settings_signOutCTA");
          await logout();
          clearAuth();
        },
      },
    ]);
  };

  const handleDeleteAccount = () => {
    setDeleteConfirmText("");
    setDeleteModalVisible(true);
  };

  const closeDeleteModal = () => {
    if (deleting) return; // don't let a dismiss interrupt an in-flight delete
    setDeleteModalVisible(false);
    setDeleteConfirmText("");
  };

  const confirmDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE" || deleting) return;
    setDeleting(true);
    try {
      // Server deletes everything first. Only on success do we tear down the
      // local session — so a failure leaves the user signed in and informed.
      await deleteAccount();
      setDeleting(false);
      setDeleteModalVisible(false);
      setDeleteConfirmText("");
      // Reset all local state and drop the auth/RevenueCat identity. This flips
      // isAuthenticated → false, returning the app to the signed-out flow.
      resetState();
      clearAuth();
    } catch (err) {
      setDeleting(false);
      Alert.alert(
        "Couldn't delete account",
        "Something went wrong and your account was not deleted. You're still signed in. Please check your connection and try again.",
      );
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Subscription — RES-127: read the real tier from the backend
            instead of treating "has any biometric data" as Pro. */}
        {(() => {
          const isPro = state.user.subscriptionTier !== "free";
          return (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>SUBSCRIPTION</Text>
              <View style={styles.card}>
                <View style={styles.subscriptionRow}>
                  <View>
                    <Text style={styles.planName}>{isPro ? "Pro" : "Free"}</Text>
                    <Text style={styles.planDesc}>
                      {isPro
                        ? "Full signal tracking & personalized meals"
                        : "Basic meal plan & limited features"}
                    </Text>
                  </View>
                </View>
                {!isPro && (
                  <TouchableOpacity style={styles.upgradeButton}>
                    <Text style={styles.upgradeText}>Upgrade to Pro</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })()}

        {/* Notifications */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>NOTIFICATIONS</Text>
          <View style={styles.card}>
            {NOTIFICATION_CATEGORIES.map((category, i) => (
              <View
                key={category.id}
                style={[
                  styles.toggleRow,
                  i < NOTIFICATION_CATEGORIES.length - 1 && styles.toggleBorder,
                ]}
              >
                <Text style={styles.toggleLabel}>{category.label}</Text>
                <Switch
                  value={notifications[category.id]}
                  onValueChange={() => toggleNotification(category.id)}
                  trackColor={{ false: K.border, true: K.ochre }}
                  thumbColor={K.white}
                />
              </View>
            ))}
          </View>
        </View>

        {/* Dietary Restrictions */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>DIETARY RESTRICTIONS</Text>
            <TouchableOpacity
              onPress={() => {
                if (editingDiet) {
                  saveDietaryRestrictions();
                } else {
                  setDietSelection(state.user.dietaryRestrictions);
                  setEditingDiet(true);
                }
              }}
            >
              <Text style={styles.editText}>
                {editingDiet ? "Save" : "Edit"}
              </Text>
            </TouchableOpacity>
          </View>
          {editingDiet ? (
            <View style={styles.pillGrid}>
              {DIETARY_RESTRICTIONS.map((option) => (
                <Pill
                  key={option.id}
                  label={option.label}
                  selected={dietSelection.includes(option.id)}
                  onPress={() => toggleDietOption(option.id)}
                  style={styles.pill}
                />
              ))}
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.currentValue}>
                {state.user.dietaryRestrictions.length > 0
                  ? state.user.dietaryRestrictions
                      .map(
                        (id) =>
                          DIETARY_RESTRICTIONS.find((d) => d.id === id)
                            ?.label ?? id
                      )
                      .join(", ")
                  : "None set"}
              </Text>
            </View>
          )}
        </View>

        {/* Taste Preferences */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>TASTE PREFERENCE</Text>
            <TouchableOpacity
              onPress={() => {
                if (editingTaste) {
                  saveTastePreferences();
                } else {
                  setTasteSelection(state.user.tastePreferences);
                  setEditingTaste(true);
                }
              }}
            >
              <Text style={styles.editText}>
                {editingTaste ? "Save" : "Edit"}
              </Text>
            </TouchableOpacity>
          </View>
          {editingTaste ? (
            <View style={styles.tasteGrid}>
              {TASTE_CLUSTERS.map((cluster) => (
                <TouchableOpacity
                  key={cluster.id}
                  style={[
                    styles.tasteCard,
                    tasteSelection.includes(cluster.id) &&
                      styles.tasteCardSelected,
                  ]}
                  onPress={() => selectTaste(cluster.id)}
                >
                  <Text
                    style={[
                      styles.tasteCardName,
                      tasteSelection.includes(cluster.id) &&
                        styles.tasteCardNameSelected,
                    ]}
                  >
                    {cluster.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.currentValue}>
                {state.user.tastePreferences.length > 0
                  ? state.user.tastePreferences
                      .map(
                        (id) =>
                          TASTE_CLUSTERS.find((t) => t.id === id)?.name ?? id
                      )
                      .join(", ")
                  : "None set"}
              </Text>
            </View>
          )}
        </View>

        {/* Data & Privacy */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>DATA & PRIVACY</Text>
          <View style={styles.card}>
            {/* RES-188 — third-party-AI consent grant/withdraw. */}
            <View style={styles.toggleRow}>
              <View style={styles.aiConsentLabelWrap}>
                <Text style={styles.toggleLabel}>AI personalization</Text>
                <Text style={styles.aiConsentSub}>
                  Shares your first name, chats, check-ins, and scan wellness
                  signals with OpenAI (and ElevenLabs for voice) to personalize
                  your experience.
                </Text>
              </View>
              <Switch
                value={aiConsentGranted}
                onValueChange={handleAiConsentToggle}
                trackColor={{ false: K.border, true: K.ochre }}
                thumbColor={K.white}
              />
            </View>
            <View style={styles.linkBorder} />
            <TouchableOpacity
              style={styles.linkRow}
              onPress={() => Linking.openURL(AI_DISCLOSURE_URL)}
            >
              <Text style={styles.linkText}>AI Disclosure</Text>
              <Text style={styles.linkArrow}>›</Text>
            </TouchableOpacity>
            <View style={styles.linkBorder} />
            <TouchableOpacity
              style={styles.linkRow}
              onPress={() => Linking.openURL(PRIVACY_POLICY_URL)}
            >
              <Text style={styles.linkText}>Privacy Policy</Text>
              <Text style={styles.linkArrow}>›</Text>
            </TouchableOpacity>
            <View style={styles.linkBorder} />
            <TouchableOpacity
              style={styles.linkRow}
              onPress={() => Linking.openURL(TERMS_OF_USE_URL)}
            >
              <Text style={styles.linkText}>Terms of Use</Text>
              <Text style={styles.linkArrow}>›</Text>
            </TouchableOpacity>
            <View style={styles.linkBorder} />
            <TouchableOpacity style={styles.linkRow}>
              <Text style={styles.linkText}>Export My Data</Text>
              <Text style={styles.linkArrow}>›</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Support.
            Both rows here used to be dead buttons — no onPress at all — so
            there was no way to reach anyone from inside the app. The "Help
            Center" row is gone rather than wired up because no help centre
            exists to link to; a button that opens the marketing homepage is
            the same bug wearing a different hat. Contact Us now opens a
            prefilled email. */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SUPPORT</Text>
          <View style={styles.card}>
            <TouchableOpacity
              style={styles.linkRow}
              onPress={openSupportEmail}
              accessibilityRole="button"
              accessibilityLabel={`Contact support at ${SUPPORT_EMAIL}`}
            >
              <Text style={styles.linkText}>Contact Us</Text>
              <Text style={styles.linkArrow}>›</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Experimental — visible only in local dev + TestFlight builds;
            hidden on the shipping App Store build (see modules/build-env). */}
        {shouldShowExperiments() && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>EXPERIMENTAL</Text>
          <View style={styles.card}>
            <View style={styles.toggleRow}>
              <Text style={styles.toggleLabel}>New home screen</Text>
              <Switch
                value={state.settings.homeV2Enabled}
                onValueChange={setHomeV2Enabled}
                trackColor={{ false: K.border, true: K.ochre }}
                thumbColor={K.white}
              />
            </View>
            <View style={styles.toggleRow}>
              <Text style={styles.toggleLabel}>App-open flow</Text>
              <Switch
                value={state.settings.appOpenFlowEnabled}
                onValueChange={setAppOpenFlowEnabled}
                trackColor={{ false: K.border, true: K.ochre }}
                thumbColor={K.white}
              />
            </View>
            <View style={styles.toggleRow}>
              <Text style={styles.toggleLabel}>New survey flow (Figma)</Text>
              <Switch
                value={state.settings.useNewSurveyFlow}
                onValueChange={setUseNewSurveyFlow}
                trackColor={{ false: K.border, true: K.ochre }}
                thumbColor={K.white}
              />
            </View>
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={async () => {
                const userId = state.auth.authUser?.id;
                if (!userId) return;
                await resetAppOpenFlowGate(userId);
                Alert.alert(
                  "Reset",
                  "App-open flow will show again on next foreground.",
                );
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Reset app-open flow (today)</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Reset</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() => {
                (navigation as any).navigate("AppOpenFlow", {
                  screen: "DataGate",
                  params: { debugForceShow: true },
                });
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Preview Quick scan screen</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Open</Text>
            </TouchableOpacity>
            {/* RES-207's welcome-back screen. Normally unreachable from here:
                it lives in OnboardingNavigator and only ever appears on the one
                login that migrates a legacy account, so there is otherwise no
                way to look at it without resetting a legacy test subject. */}
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() => {
                (navigation as any).navigate("WelcomeBackPreview");
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Preview Welcome back screen</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Open</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() => {
                (navigation as any).navigate("AppOpenFlow", {
                  screen: "NextMeal",
                });
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Preview Next meal screen</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Open</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() => {
                (navigation as any).navigate("AppOpenFlow", {
                  screen: "SurveyV2",
                });
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Preview Survey v2</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Open</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() => {
                (navigation as any).navigate("AppOpenFlow", {
                  screen: "ScoreReveal",
                });
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Preview Score reveal</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Open</Text>
            </TouchableOpacity>

            {/* 🔴 These two BREAK THE APP on purpose. They are the only way to
                prove Sentry can produce a READABLE stack trace: as of
                2026-11-19 it has captured exactly one real event ever, an
                Android native crash forced over adb. JS source maps are
                untested, and iOS has produced no event at all.
                🔑 Gated by `shouldShowExperiments()`, NOT `__DEV__` — Sentry is
                off in dev (`enabled: !__DEV__`), so a dev-gated probe could
                never reach it. See services/crashReporting.ts. */}
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() =>
                Alert.alert(
                  "Crash the app?",
                  "Throws an unhandled JS error so we can check whether Sentry resolves source maps. The app will close.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Throw",
                      style: "destructive",
                      onPress: () => triggerJsErrorProbe(),
                    },
                  ],
                )
              }
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Sentry: throw JS error</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Throw</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() =>
                Alert.alert(
                  "Crash the app?",
                  "Crashes the native layer. Reopen the app afterwards — the event only uploads on the NEXT launch.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Crash",
                      style: "destructive",
                      onPress: () => triggerNativeCrashProbe(),
                    },
                  ],
                )
              }
              activeOpacity={0.7}
            >
              <Text style={styles.toggleLabel}>Sentry: native crash</Text>
              <Text style={{ color: K.ochre, fontWeight: "600" }}>Crash</Text>
            </TouchableOpacity>
          </View>
        </View>
        )}

        {/* Account Actions */}
        <View style={styles.section}>
          <TouchableOpacity style={styles.signOutButton} onPress={handleSignOut}>
            <Text style={styles.signOutText}>Sign Out</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.deleteButton}
            onPress={handleDeleteAccount}
          >
            <Text style={styles.deleteText}>Delete Account</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.versionContainer}>
          <Text style={styles.versionText}>Reset v1.5.0</Text>
        </View>
      </ScrollView>

      {/* Delete-account confirmation */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeDeleteModal}
      >
        {/*
          🔴 This dialog asks the member to TYPE "DELETE", and had no keyboard
          handling at all — a `Modal` is its own window and Android does not
          resize it, so the field and the confirm button could sit behind the
          keypad on a short screen. `enabled` matters too: inside a Modal
          `KeyboardAvoidingView` does not return its padding to zero on
          dismiss. Same pair as `AskEsterSheet` and `MealCard`.
        */}
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior="padding"
          enabled={keyboardUp}
        >
          {/*
            🔴 Scrollable, because with the keypad up this card is taller than
            what is left of the screen. Lifting it alone put the field and
            "Delete Forever" in reach but pushed **Cancel** behind the keypad
            and clipped the title off the top — the destructive control
            reachable and the safe exit not, which is the wrong way round.
          */}
          <ScrollView
            style={styles.modalCard}
            contentContainerStyle={styles.modalCardContent}
            keyboardShouldPersistTaps="handled"
            bounces={false}
          >
            <Text style={styles.modalTitle}>Delete account?</Text>
            <Text style={styles.modalBody}>
              This permanently deletes your account and all of your data —
              scans, meal plans, check-ins, chats, and profile. This cannot be
              undone.
            </Text>
            {/* Deleting an account does NOT cancel billing, and saying so is
                the difference between a clean exit and someone paying for an
                account that no longer exists. Store subscriptions the member
                cancels themselves; a website (Stripe) subscription they
                cannot — we have no self-serve path and our Stripe key is
                read-only — so that one routes to support, who cancels it by
                hand. The backend also raises an alert in that case, but this
                tells the member before they commit rather than after. */}
            <Text style={styles.modalBody}>
              Deleting your account does not cancel a paid subscription. If you
              subscribed through the App Store or Google Play, cancel it there.
              If you subscribed on our website, email {SUPPORT_EMAIL} and we'll
              cancel it for you.
            </Text>
            <Text style={styles.modalPrompt}>
              Type <Text style={styles.modalPromptBold}>DELETE</Text> to confirm.
            </Text>
            <TextInput
              style={styles.modalInput}
              value={deleteConfirmText}
              onChangeText={setDeleteConfirmText}
              placeholder="DELETE"
              placeholderTextColor={K.faded}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!deleting}
              returnKeyType="done"
            />
            <TouchableOpacity
              style={[
                styles.modalDeleteButton,
                (deleteConfirmText.trim().toUpperCase() !== "DELETE" ||
                  deleting) &&
                  styles.modalDeleteButtonDisabled,
              ]}
              onPress={confirmDeleteAccount}
              disabled={
                deleteConfirmText.trim().toUpperCase() !== "DELETE" || deleting
              }
              activeOpacity={0.8}
            >
              {deleting ? (
                <ActivityIndicator color={K.white} />
              ) : (
                <Text style={styles.modalDeleteText}>Delete Forever</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalCancelButton}
              onPress={closeDeleteModal}
              disabled={deleting}
              activeOpacity={0.7}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: K.white,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: K.border,
  },
  backButton: {
    width: 60,
  },
  backText: {
    ...typography.bodyMedium,
    color: K.brown,
  },
  headerTitle: {
    ...typography.h3,
    textAlign: "center",
  },
  content: {
    paddingBottom: 100,
  },
  section: {
    paddingHorizontal: spacing.lg,
    marginTop: spacing.xl,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: spacing.md,
  },
  sectionTitle: {
    fontSize: 10,
    letterSpacing: 1.5,
    color: K.textMuted,
    fontWeight: "600",
    marginBottom: spacing.md,
  },
  editText: {
    ...typography.bodySmall,
    color: K.ochre,
    fontWeight: "600",
    marginBottom: spacing.md,
  },
  card: {
    backgroundColor: K.bone,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  subscriptionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  planName: {
    ...typography.bodyMedium,
    color: K.brown,
    fontSize: 18,
  },
  planDesc: {
    ...typography.bodySmall,
    color: K.textMuted,
    marginTop: 2,
  },
  upgradeButton: {
    backgroundColor: K.ochre,
    borderRadius: radius.md,
    padding: spacing.md,
    alignItems: "center",
    marginTop: spacing.md,
  },
  upgradeText: {
    ...typography.button,
    color: K.brown,
  },
  toggleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: spacing.sm,
  },
  toggleBorder: {
    borderBottomWidth: 1,
    borderBottomColor: K.border,
  },
  toggleLabel: {
    ...typography.body,
    color: K.brown,
  },
  aiConsentLabelWrap: {
    flex: 1,
    paddingRight: 12,
  },
  aiConsentSub: {
    ...typography.caption,
    color: K.sub,
    marginTop: 4,
    lineHeight: 17,
  },
  pillGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  pill: {
    minWidth: "45%",
    flexGrow: 1,
  },
  currentValue: {
    ...typography.body,
    color: K.brown,
  },
  tasteGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  tasteCard: {
    width: "47%",
    flexGrow: 1,
    borderRadius: radius.lg,
    borderWidth: 2,
    borderColor: K.border,
    backgroundColor: K.bone,
    padding: spacing.md,
    alignItems: "center",
  },
  tasteCardSelected: {
    borderColor: K.brown,
    backgroundColor: K.brown,
  },
  tasteCardName: {
    ...typography.bodyMedium,
    fontSize: 13,
    color: K.text,
  },
  tasteCardNameSelected: {
    color: K.bone,
  },
  linkRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: spacing.sm,
  },
  linkBorder: {
    height: 1,
    backgroundColor: K.border,
  },
  linkText: {
    ...typography.body,
    color: K.brown,
  },
  linkArrow: {
    ...typography.body,
    color: K.textMuted,
    fontSize: 20,
  },
  signOutButton: {
    backgroundColor: K.bone,
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: "center",
  },
  signOutText: {
    ...typography.bodyMedium,
    color: K.brown,
  },
  deleteButton: {
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: "center",
    marginTop: spacing.md,
  },
  deleteText: {
    ...typography.bodyMedium,
    color: K.err,
  },
  versionContainer: {
    alignItems: "center",
    marginTop: spacing.xl,
    paddingBottom: spacing.lg,
  },
  versionText: {
    ...typography.caption,
    color: K.faded,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(54, 20, 22, 0.55)",
    justifyContent: "center",
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: K.white,
    borderRadius: radius.xl,
    // `flexGrow: 0` keeps the card hugging its content instead of filling the
    // overlay; the ScrollView only engages when there is not room.
    flexGrow: 0,
  },
  modalCardContent: {
    padding: spacing.lg,
  },
  modalTitle: {
    ...typography.h3,
    color: K.text,
    marginBottom: spacing.sm,
  },
  modalBody: {
    ...typography.body,
    color: K.textMuted,
    marginBottom: spacing.md,
  },
  modalPrompt: {
    ...typography.bodyMedium,
    color: K.text,
    marginBottom: spacing.sm,
  },
  modalPromptBold: {
    ...typography.bodyMedium,
    fontWeight: "700",
    color: K.err,
  },
  modalInput: {
    ...typography.body,
    color: K.text,
    borderWidth: 1,
    borderColor: K.border,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: K.bone,
    marginBottom: spacing.lg,
  },
  modalDeleteButton: {
    backgroundColor: K.err,
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 52,
  },
  modalDeleteButtonDisabled: {
    opacity: 0.4,
  },
  modalDeleteText: {
    ...typography.bodyMedium,
    color: K.white,
    fontWeight: "700",
  },
  modalCancelButton: {
    padding: spacing.md,
    alignItems: "center",
    marginTop: spacing.xs,
  },
  modalCancelText: {
    ...typography.bodyMedium,
    color: K.textMuted,
  },
});
