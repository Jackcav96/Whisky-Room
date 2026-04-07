# Whisky Catalog

Cross-platform Expo app for cataloging a bar whisky collection with local storage, bottle photos, and OCR-assisted entry.

## Features

- Local SQLite catalog for bottle records and reusable bar areas
- Search and filter by name, region, stock, and bar area
- Manual bottle entry and edit flow
- Photo capture or library import for bottle images
- OCR-assisted prefilling for bottle name and region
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

## Notes

- OCR uses `expo-text-recognition`, which requires a native development build. The app still opens without OCR support, but text extraction will only work in a build that includes that native module.
- Verified locally with `npx tsc --noEmit` and `npx expo export --platform android --no-bytecode`.
