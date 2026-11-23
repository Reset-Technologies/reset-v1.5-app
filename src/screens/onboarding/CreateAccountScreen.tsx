import React, { useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Pressable,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { OnboardingStackParamList } from "../../navigation/OnboardingNavigator";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { K } from "../../constants/colors";
import { fonts, lineBox } from "../../constants/typography";
import { pickV1Answers } from "../../constants/v1Questions";
import { useApp } from "../../context/AppContext";
import { registerWithEmail } from "../../services/auth";
import { syncOnboardingToBackend } from "../../services/onboarding";
import { submitScanResults } from "../../services/profile";
import { logEvent } from "../../services/braze";
import { OnboardingBackButton, ConsentCheckbox } from "../../components";
import { OnboardingCta } from "../../components";
import { PRIVACY_POLICY_URL, TERMS_OF_USE_URL } from "../../constants/legal";

type Props = NativeStackScreenProps<OnboardingStackParamList, "CreateAccount">;

const MAROON = "#361416";
const BONE = "#F3EFE3";
const WHITE = "#FAFDFE";
const TEXT_ALT = "#B0A3A4";


function VisibilityIcon({ off, size = 24 }: { off: boolean; size?: number }) {
  if (off) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M2 4l20 20M9.88 9.88a3 3 0 0 0 4.24 4.24M10.73 5.08A10.4 10.4 0 0 1 12 5c5 0 9.27 3.11 11 7.5a11.7 11.7 0 0 1-2.41 3.7M6.61 6.61C4.27 7.94 2.57 9.96 2 12.5 3.73 16.89 8 20 12 20a10.4 10.4 0 0 0 4-.79"
          stroke={TEXT_ALT}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M2 12.5C3.73 8.11 8 5 12 5s8.27 3.11 10 7.5C20.27 16.89 16 20 12 20S3.73 16.89 2 12.5z"
        stroke={TEXT_ALT}
        strokeWidth="1.6"
      />
      <Path
        d="M12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"
        stroke={TEXT_ALT}
        strokeWidth="1.6"
      />
    </Svg>
  );
}

export function CreateAccountScreen({ navigation }: Props) {
  const { state, setUserAccount, setAuth, setTypingResult, completeOnboarding } = useApp();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // RES-196: 18+ attestation + Terms/Privacy acceptance. Reset is an adults-only
  // (18+) platform per our Terms/Privacy/Biometric policies; the user must
  // affirm this before an account (and the on-device scan biomarkers) are
  // persisted server-side. Gates account creation below.
  const [agreed, setAgreed] = useState(false);

  // Auto-advance focus (RES-136): "next" on the keyboard tabs to the
  // following field; the last field submits.
  const lastNameRef = useRef<TextInput>(null);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  // Password rules: min 8, uppercase, number, symbol
  const passwordOk =
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password);
  const isValid =
    firstName.trim().length > 0 &&
    lastName.trim().length > 0 &&
    email.includes("@") &&
    passwordOk &&
    agreed;

  const finishAccount = () => {
    // RES-119: the 3-card reveal flow is now part of every onboarding, not
    // gated on a real scan — TypeRevealScreen falls back to a placeholder
    // score when biometrics are missing.
    //
    // reset (not navigate) so the now-stale account screens leave the stack —
    // a signed-up user must never be able to land back on a sign-up screen.
    // RES-188: the third-party-AI consent screen sits between account creation
    // and the type reveal (the first call that would hit OpenAI).
    navigation.reset({ index: 0, routes: [{ name: "AiConsent" }] });
  };

  const handleSubmit = async () => {
    if (!isValid || isLoading) return;
    logEvent("onboarding_create_account_submitCTA");
    setError(null);
    setIsLoading(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const user = await registerWithEmail(
        email,
        password,
        timezone,
        firstName.trim() || undefined,
        lastName.trim() || undefined,
        agreed // RES-196: 18+ / Terms + Privacy acceptance
      );
      setUserAccount(
        user.email ?? email,
        user.firstName ?? (firstName.trim() || undefined)
      );
      setAuth(user);

      // The account now exists. `onboarding_create_account_submitCTA` above
      // fires on the tap and therefore counts failures too, so this is the
      // event any acquisition reporting should be built on.
      logEvent("signup_completed", { method: "email" });

      // RES-121: submit scan results FIRST so the backend has biomarkers
      // when the typing function runs on the behaviorAnswers below.
      if (state.biometrics?.raw) {
        try {
          await submitScanResults(state.biometrics.raw);
        } catch {}
      }

      try {
        const { primaryBucket, startingRead, glp1Flag } =
          await syncOnboardingToBackend({
            goal: state.user.goal,
            behaviorAnswers: pickV1Answers(state.user.quizAnswers),
            tastePreferences: state.user.tastePreferences,
            dietaryRestrictions: state.user.dietaryRestrictions,
          });
        // ⚠️ GUARDED ON `primaryBucket` AGAIN — and NOT for the reason the
        // original guard existed. Read this before "simplifying" it away.
        //
        // This response comes from the FIXED-V1 scorer, which is no longer the
        // engine that types people. The live one is the adaptive TREE
        // (`typing-tree.service.ts`), whose question set (U1,U2,U3,M4,S5,M6) does
        // not satisfy `V1_SCORED_QUESTION_IDS` (U1,U2,U3,M1,M6,M11), so
        // `profile.service.ts:297` EARLY-RETURNS and this PATCH answers
        // `primaryBucket: null` for a member the server has ALREADY typed.
        //
        // 🔴 Dispatching that null OVERWROTE the real type fetched by the
        // claim → `getProfile()` chain in `setAuth`, and left `TypeRevealScreen`
        // rendering "Explorer" to a member the server had typed Burner.
        // ⇒ Treat this response as a FALLBACK, never the source of truth: write
        // it only when V1 genuinely typed someone, and otherwise stay silent so
        // the authoritative value survives.
        if (primaryBucket) {
          setTypingResult({ metabolicType: primaryBucket, startingRead, glp1Flag });
        }
      } catch {}

      finishAccount();
    } catch (err: any) {
      setError(err.message || "Failed to create account");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="createBg" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0.4358" stopColor="#000000" stopOpacity="0" />
              <Stop offset="0.815" stopColor="#000000" stopOpacity="0.6" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#createBg)" />
        </Svg>
      </View>

      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <KeyboardAvoidingView
          style={styles.kbView}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {/* Back, top-left. 🔑 The frame carries the Ester avatar at OPACITY
              0 — she is not present on this screen — so it is dropped rather
              than centred here. */}
          <View style={styles.topBar}>
            <OnboardingBackButton onPress={() => navigation.goBack()} />
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Screen Copy row 10 — the SCREEN is "Enter account details"; the
                button below it is "Create account". */}
            <Text style={styles.title}>Enter account details</Text>

            <View style={styles.row}>
              <View style={[styles.field, styles.rowField]}>
                <TextInput
                  style={styles.input}
                  value={firstName}
                  onChangeText={setFirstName}
                  placeholder="First name"
                  placeholderTextColor={TEXT_ALT}
                  autoCapitalize="words"
                  autoCorrect={false}
                  editable={!isLoading}
                  returnKeyType="next"
                  blurOnSubmit={false}
                  onSubmitEditing={() => lastNameRef.current?.focus()}
                />
              </View>
              <View style={[styles.field, styles.rowField]}>
                <TextInput
                  ref={lastNameRef}
                  style={styles.input}
                  value={lastName}
                  onChangeText={setLastName}
                  placeholder="Last name"
                  placeholderTextColor={TEXT_ALT}
                  autoCapitalize="words"
                  autoCorrect={false}
                  editable={!isLoading}
                  returnKeyType="next"
                  blurOnSubmit={false}
                  onSubmitEditing={() => emailRef.current?.focus()}
                />
              </View>
            </View>

            <View style={styles.field}>
              <TextInput
                ref={emailRef}
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="Email"
                placeholderTextColor={TEXT_ALT}
                autoCapitalize="none"
                keyboardType="email-address"
                autoCorrect={false}
                editable={!isLoading}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => passwordRef.current?.focus()}
              />
            </View>

            <View>
              <View style={[styles.field, styles.passwordField]}>
                <TextInput
                  ref={passwordRef}
                  style={[styles.input, { flex: 1 }]}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Password"
                  placeholderTextColor={TEXT_ALT}
                  secureTextEntry={!passwordVisible}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isLoading}
                  returnKeyType="done"
                  onSubmitEditing={handleSubmit}
                />
                <TouchableOpacity
                  onPress={() => setPasswordVisible((v) => !v)}
                  hitSlop={8}
                  style={styles.eyeBtn}
                >
                  <VisibilityIcon off={!passwordVisible} />
                </TouchableOpacity>
              </View>
              <Text style={styles.helperText}>
                Min 8 chars, uppercase, number, symbol
              </Text>
            </View>

            {error && <Text style={styles.errorText}>{error}</Text>}

            {/* 🔑 INSIDE the ScrollView, directly under the form — the frame
                (5265:67848) ends the form with the button 40pt below the
                password helper and leaves the rest of the screen empty. This
                used to be pinned outside the ScrollView, which stretched the
                content and pushed the CTA to the bottom edge with a void in
                between.
                RES-196's attestation still can't be scrolled past: it sits
                immediately above the CTA, so the button cannot be on screen
                without it. */}
            <View style={styles.bottomRow}>
            <View style={styles.checkRow}>
              {/* 🔑 The SAME control as the AI-consent screen, one screen
                  later — see ConsentCheckbox. This used to be a flat white
                  square with a system-font "✓" in it, so the two agreement
                  checkboxes in a row looked like different controls. */}
              <Pressable
                style={styles.checkboxHit}
                onPress={() => setAgreed((v) => !v)}
                disabled={isLoading}
                hitSlop={10}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: agreed }}
                accessibilityLabel="I confirm I am 18 or older and agree to the Terms of Use and Privacy Policy"
              >
                <ConsentCheckbox checked={agreed} />
              </Pressable>
              <Text style={styles.checkLabel} onPress={() => setAgreed((v) => !v)}>
                I confirm I am 18 or older and agree to the{" "}
                <Text
                  style={styles.checkLink}
                  onPress={() => Linking.openURL(TERMS_OF_USE_URL).catch(() => {})}
                  accessibilityRole="link"
                >
                  Terms of Use
                </Text>{" "}
                and{" "}
                <Text
                  style={styles.checkLink}
                  onPress={() =>
                    Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})
                  }
                  accessibilityRole="link"
                >
                  Privacy Policy
                </Text>
                .
              </Text>
            </View>

            {/* The frame ends the form with a full-width "Create account"
                button, not a circular arrow. */}
            <OnboardingCta
              title="Create account"
              onPress={handleSubmit}
              disabled={!isValid || isLoading}
              loading={isLoading}
            />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: MAROON },
  safe: { flex: 1 },
  kbView: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    paddingHorizontal: 24,
    /**
     * 🔑 24, NOT the 8 that Pre-scan and Scan setup use — this screen really
     * does sit lower in Lang's frames, and it is not a slip on her part.
     * There the back button is pinned at the SLOT's own origin (y=60, flush
     * with the status bar). Here it is a child INSIDE the SLOT, at y=24
     * within it, so it lands at y=84 — 22pt below the 62pt status bar.
     * Matching Pre-scan's 8 here would be copying the wrong screen.
     */
    paddingTop: 24,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    backgroundColor: "#513436",
    alignItems: "center",
    justifyContent: "center",
  },

  content: {
    /**
     * TOP-anchored, as the frame has it (5265:67848): content runs y84→606 on
     * an 874 canvas and the rest of the screen is simply empty. Briefly
     * centred this; Cole chose Lang's anchoring instead.
     *
     * `paddingTop: 40` is the frame's gap between the back button and the
     * headline — the button ends at y124 and the title starts at y164. It was
     * 24, which is why the arrow sat tight against the heading.
     */
    paddingHorizontal: 24,
    paddingTop: 40,
    paddingBottom: 24,
    gap: 24,
  },
  title: {
    fontFamily: fonts.catalogue,
    color: WHITE,
    fontSize: 40,
    // "Enter account details" — no descender today
    lineHeight: lineBox(40, 44),
    letterSpacing: -0.4,
  },

  row: { flexDirection: "row", gap: 24 },
  field: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: TEXT_ALT,
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 24,
    paddingHorizontal: 12,
    justifyContent: "center",
  },
  rowField: { flex: 1 },
  passwordField: { flexDirection: "row", alignItems: "center", paddingRight: 8 },
  input: {
    fontFamily: fonts.catalogue,
    color: WHITE,
    fontSize: 16,
    letterSpacing: -0.16,
    paddingVertical: 12,
  },
  eyeBtn: { padding: 4 },
  helperText: {
    fontFamily: fonts.catalogue,
    color: TEXT_ALT,
    fontSize: 12,
    letterSpacing: -0.12,
    textAlign: "center",
    marginTop: 6,
  },
  errorText: {
    fontFamily: fonts.catalogue,
    color: "#FF6B6B",
    fontSize: 14,
    textAlign: "center",
  },

  bottomRow: {
    // Inside `content` now, so it inherits the 24 side padding. The frame puts
    // 40 between the password helper and the button; `content`'s gap supplies
    // 24, this adds the remaining 16.
    marginTop: 16,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 16,
  },
  // Optical nudge so the circle sits on the label's first line.
  checkboxHit: { marginTop: 1 },
  checkLabel: {
    flex: 1,
    fontFamily: fonts.catalogue,
    color: TEXT_ALT,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: -0.13,
  },
  checkLink: {
    color: WHITE,
    textDecorationLine: "underline",
  },
});
