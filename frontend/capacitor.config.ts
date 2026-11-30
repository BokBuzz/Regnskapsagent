import type { CapacitorConfig } from "@capacitor/cli";

// Bokbuzz som app i App Store og Google Play. Appen er den samme React-appen, pakket med Capacitor.
// Bygg:  npm run build:app  (leser .env.app med VITE_API_URL og Supabase-nøklene), deretter  npx cap sync
const config: CapacitorConfig = {
  appId: "no.bokbuzz.app",
  appName: "Bokbuzz",
  webDir: "dist",
  android: { allowMixedContent: false },
  ios: { contentInset: "always" },
  plugins: {
    SplashScreen: { launchShowDuration: 600, backgroundColor: "#f2f4f3", showSpinner: false },
  },
};

export default config;
