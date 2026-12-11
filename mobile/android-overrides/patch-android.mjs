import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.resolve(__dirname, "..");
const androidDir = path.join(mobileDir, "android");

const mainActivitySrc = path.join(__dirname, "MainActivity.java");
const mainActivityDest = path.join(
  androidDir,
  "app",
  "src",
  "main",
  "java",
  "app",
  "langclip",
  "android",
  "MainActivity.java"
);
const manifestPath = path.join(androidDir, "app", "src", "main", "AndroidManifest.xml");

function ensureExists(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing ${label}: ${filePath}`);
  }
}

function main() {
  ensureExists(androidDir, "Capacitor android project directory");
  ensureExists(mainActivitySrc, "MainActivity.java override");
  ensureExists(manifestPath, "AndroidManifest.xml");

  // 1. Copy custom MainActivity.java
  fs.mkdirSync(path.dirname(mainActivityDest), { recursive: true });
  fs.copyFileSync(mainActivitySrc, mainActivityDest);
  console.log("Patched MainActivity.java ->", mainActivityDest);

  // 2. Patch AndroidManifest.xml with audio permissions
  let manifest = fs.readFileSync(manifestPath, "utf8");
  const entries = [
    '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
    '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
  ];

  const missing = entries.filter((line) => !manifest.includes(line));
  if (missing.length > 0) {
    const appTagIndex = manifest.indexOf("<application");
    if (appTagIndex === -1) {
      throw new Error("Could not find <application tag in AndroidManifest.xml");
    }
    const insertion = missing.map((line) => `    ${line}`).join("\n") + "\n\n    ";
    manifest = manifest.slice(0, appTagIndex) + insertion + manifest.slice(appTagIndex);
    fs.writeFileSync(manifestPath, manifest, "utf8");
    console.log("Added microphone permissions to AndroidManifest.xml:", missing.length);
  } else {
    console.log("AndroidManifest.xml already contains microphone permissions.");
  }
}

main();
