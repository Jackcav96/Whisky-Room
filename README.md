# Whisky Catalog

Cross-platform Expo app for cataloging a bar whisky collection with local storage, bottle photos, and OCR-assisted entry.

## Features

- Local SQLite catalog for bottle records and reusable bar areas
- Search and filter by name, region, stock, and bar area
- Tight scan-friendly bottle rows showing name, region, stock, and bar area first
- Inline `View more` expansion for pricing, image, history, tasting notes, production, and facts
- Manual bottle entry and edit flow
- Photo capture or library import for bottle images
- OCR-assisted prefilling for bottle name and region
- Online bottle lookup using OpenAI vision plus web verification
- Saved narrative details for each matched bottle: distillery history, tasting notes, production notes, and interesting facts
- Dark mode, light mode, and system theme switching
- Till price and wholesale price tracking

## Run

```sh
cd /data/data/com.termux/files/home/whisky-catalog-app
npm start
```

## Build APK With EAS

```sh
cd /data/data/com.termux/files/home/whisky-catalog-app
npx eas login
npx eas build -p android --profile preview
```

- The `preview` profile is configured to produce an installable APK.
- After the cloud build finishes, download the APK from the EAS build page into your Downloads folder.
- This project is cleaned up for EAS cloud builds; local Android SDK path overrides are intentionally not committed.

## Build Stable Release

```sh
cd /data/data/com.termux/files/home/whisky-catalog-app
npx eas login
npm run build:release
```

- The `production` profile is configured to produce an Android App Bundle (`.aab`) for stable release distribution.
- App version is `1.0.1`, runtime version follows the app version, and EAS will auto-increment the production build number on each release build.
- Use this build for Play Store upload or long-term release distribution, not for quick device sideload testing.

## Notes

- OCR uses `expo-text-recognition`, which requires a native development build. The app still opens without OCR support, but text extraction will only work in a build that includes that native module.
- Online bottle lookup requires an OpenAI API key saved in the app's lookup settings. The key is stored locally on the device for personal use.
- Verified locally with `npx tsc --noEmit` and `npx expo export --platform android --no-bytecode`.
