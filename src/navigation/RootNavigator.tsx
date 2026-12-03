import React, { useEffect } from "react";
import {
  NavigationContainer,
  DefaultTheme,
  LinkingOptions,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as Linking from "expo-linking";
import { AppState, AppStateStatus } from "react-native";
import { OnboardingNavigator } from "./OnboardingNavigator";
import { syncSessionReplay } from "../services/sessionReplay";
import { MainNavigator } from "./MainNavigator";
import { GateNavigator } from "./GateNavigator";
import { AuthNavigator } from "./AuthNavigator";
import { useApp } from "../context/AppContext";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { K } from "../constants/colors";
import {
  shouldShowAppOpenFlow,
  markAppOpenFlowShown,
} from "../utils/appOpenFlowGate";
import { rootNavigationRef } from "./rootNavigationRef";
import * as AdAttribution from "../services/adAttribution";

export type RootStackParamList = {
  Onboarding: undefined;
  Auth: undefined;
  Gate: undefined;
  Main: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const linking: LinkingOptions<RootStackParamList> = {
  prefixes: [Linking.createURL("/"), "resetapp://"],
  config: {
    screens: {
      Main: {
        screens: {
          Tabs: {
            screens: {
              Home: "home",
              Meals: "meals",
            },
          },
          WeeklyReview: "weekly-review",
        },
      },
    },
  },
};

/**
 * A deep-link destination. `screen` is set only for a target that lives inside
 * the tab navigator rather than directly on the Main stack.
 *
 * 🔴 A bare `navigate("Meals")` from the root ref is NOT reliable for a tab:
 * the tabs sit two navigators down (Main → Tabs → Meals), and `home` in the
 * linking config has only ever appeared to work because Home is where a launch
 * lands by default — it was never actually routed to. Tabs therefore get the
 * explicit nested form.
 */
type DeepLinkTarget = { route: string; screen?: string };

const DEEP_LINK_ROUTES: Record<string, DeepLinkTarget> = {
  "weekly-review": { route: "WeeklyReview" },
  meals: { route: "Tabs", screen: "Meals" },
};

/**
 * Route a deep-link path, from wherever it came — a `resetapp://` URL, a push
 * payload, or a OneLink destination resolved by AppsFlyer. Unknown paths are
 * ignored rather than throwing: a link built in the AppsFlyer dashboard is
 * outside this codebase's control, and a typo there must not crash the app on
 * launch.
 */
function navigateToPath(path: string): void {
  const target = DEEP_LINK_ROUTES[path];
  if (!target || !rootNavigationRef.current) return;
  const nav = rootNavigationRef.current as any;
  if (target.screen) {
    nav.navigate(target.route, { screen: target.screen });
  } else {
    nav.navigate(target.route);
  }
}

export function RootNavigator() {
  const { state } = useApp();
  // Shared module-level ref so the Paywall (and other screens that may be
  // about to unmount during a root-stack switch) can deep-navigate after
  // the new stack mounts.
  const navigationRef = rootNavigationRef;

  const appOpenFlowEnabled = state.settings.appOpenFlowEnabled;
  const userId = state.auth.authUser?.id;
  // Pro gates the whole app: free users get GateNavigator instead of Main.
  const isPro = state.user.subscriptionTier === "pro";

  /**
   * Bryan's onboarding workbook, States tab, row 1 — status **Decided**:
   *
   *   Returning unpaid user · "Opens the app or logs in after finishing
   *   onboarding without buying." → "Type ready, Type hidden, then Paywall.
   *   No rescan, no repeat questions, no new Type."
   *
   * The Flow tab says it three more times, and marks the `Returning unpaid`
   * column BLANK for every screen from Opening through Building the Type.
   *
   * 🔴 WE WERE DOING THE OPPOSITE. `hasCompletedOnboarding` was the only thing
   * this branch read, and its single `false` path is OnboardingNavigator, which
   * starts at PreScan. So anyone who closed the app between creating an account
   * and finishing the reveal — centrally THE PAYWALL, where people hesitate —
   * came back to Pre-scan and was marched through the scan and the whole survey
   * again, to reach a paywall they had already reached.
   *
   * 🔑 THE MISMATCH WAS ONE WORD. Bryan's "after finishing onboarding" means
   * reached **Type ready** (Flow row 13, BEFORE the paywall).
   * `hasCompletedOnboarding` flips at the end of the **Type reveal** (row 16,
   * AFTER purchase) — deliberately, because keying session restore on
   * `primaryBucket` used to let people skip the AI-consent screen (2026-10-03).
   * That flag change was right; nothing gave the state between row 13 and row
   * 16 a landing spot. This is that landing spot.
   *
   * 🔑 Measured before changing anything (Amplitude, 9 days to 2026-10-14):
   * of 84 members who reached the paywall, 15 were sent back to Pre-scan —
   * 12 on Android, 3 on iOS. Android falls in far faster because the consent
   * screen `reset`s the stack to Type ready alone, so hardware-back from Type
   * ready EXITS the app: back, back, reopen, Pre-scan, median ~28s. iOS has no
   * hardware back, so iOS only hit it by genuinely quitting — median 3 days.
   * Restoring them to the Gate fixes both, because reopening now returns to
   * Type ready rather than the start.
   *
   * 🔴 DELIBERATELY NARROW. This does not skip consent: it requires consent to
   * have been ANSWERED (`aiConsentNeedsPrompt === false`), and `undefined`
   * — a fresh install, or a failed consent fetch on restore — does NOT satisfy
   * it, so the unknown case still walks onboarding. The compliance hole the
   * 2026-10-03 fix closed stays closed; this only recognises people who are
   * demonstrably past it.
   *
   * ▶ The adjacent States rows — "Leaves during questions" (resume at the next
   * unanswered question) and "Closes during Building" — are status **Check**,
   * owner Cole, and are NOT implemented here. They still land on Pre-scan.
   */
  const reachedTypeReady =
    state.auth.isAuthenticated &&
    !!state.user.metabolicType &&
    state.user.aiConsentNeedsPrompt === false;
  // Only pro users reach Main, so only they should trigger the daily app-open
  // flow (which navigates into the Main stack).
  const authReady =
    state.auth.isAuthenticated &&
    state.user.hasCompletedOnboarding &&
    !!userId &&
    isPro;

  // Listen for deep links while app is already open (e.g. push tap while foregrounded)
  useEffect(() => {
    const sub = Linking.addEventListener("url", ({ url }) => {
      const path = url.replace(/^resetapp:\/\//, "").replace(/^.*:\/\//, "");
      navigateToPath(path);
    });
    return () => sub.remove();
  }, []);

  // OneLink destinations from the ad vendor, which do NOT arrive as a
  // `resetapp://` URL and so are invisible to the listener above. A deferred
  // deep link (installed from an ad, opening for the first time) is delivered
  // shortly after start-up, often before this effect runs — adAttribution
  // buffers one and replays it on subscribe, so the ad-install case cannot be
  // lost to a race. Routing goes through the same table as every other deep
  // link, so a new OneLink destination is a dashboard change plus one entry
  // here rather than a new mechanism.
  useEffect(() => AdAttribution.onDeepLink(navigateToPath), []);

  // App-open flow trigger: first time today the app becomes active
  useEffect(() => {
    if (!appOpenFlowEnabled || !authReady || !userId) return;

    const maybeShowFlow = async () => {
      const shouldShow = await shouldShowAppOpenFlow(userId);
      if (!shouldShow || !navigationRef.current) return;
      await markAppOpenFlowShown(userId);
      (navigationRef.current as any).navigate("Main", {
        screen: "AppOpenFlow",
      });
    };

    maybeShowFlow();

    const sub = AppState.addEventListener(
      "change",
      (status: AppStateStatus) => {
        if (status === "active") maybeShowFlow();
      },
    );
    return () => sub.remove();
  }, [appOpenFlowEnabled, authReady, userId]);

  // Show loading screen while checking auth state
  if (state.isLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={K.maroon} />
      </View>
    );
  }

  return (
    <NavigationContainer
      ref={navigationRef}
      linking={linking}
      /**
       * 🔴 The ONLY thing that turns session replay on, and it drives off the
       * current route against an allowlist in `sessionReplay.ts`. Anything not
       * on that list — including a screen added later — stops recording.
       * `onReady` matters as much as `onStateChange`: the question replay
       * exists to answer is the FIRST few seconds, so the first screen has to
       * be covered, not just subsequent navigations.
       */
      onReady={() =>
        syncSessionReplay(navigationRef.current?.getCurrentRoute()?.name)
      }
      onStateChange={() =>
        syncSessionReplay(navigationRef.current?.getCurrentRoute()?.name)
      }
      theme={{
        ...DefaultTheme,
        colors: { ...DefaultTheme.colors, background: "transparent" },
      }}
    >
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {!state.user.hasCompletedOnboarding && !reachedTypeReady ? (
          <Stack.Screen name="Onboarding" component={OnboardingNavigator} />
        ) : !state.auth.isAuthenticated ? (
          <Stack.Screen name="Auth" component={AuthNavigator} />
        ) : !isPro ? (
          // Subscription gate: free users can't reach Main. Subscribing flips
          // the tier to "pro" and this re-renders straight into Main.
          <Stack.Screen name="Gate" component={GateNavigator} />
        ) : (
          <Stack.Screen name="Main" component={MainNavigator} />
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: K.cream,
  },
});
