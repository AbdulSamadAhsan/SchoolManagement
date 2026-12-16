# Classwell mobile

This Expo SDK 54 project builds Android and iOS clients from the same React Native source. The school portal opens at https://classwell-school-manager.vercel.app in a WebView. The **Bus GPS** screen uses a native location task and a separate transporter session. The app needs a network connection.

## Run on a device

Use Node.js 24 and npm. Install Android Studio, the Android SDK and JDK 17 for Android. For iOS use a Mac with Xcode, CocoaPods, and a development signing team. A real device is needed to evaluate GPS delivery. Expo Go cannot load this custom HTTPS module or run this background tracking workflow.

From this directory, run the following checks.

```sh
npm ci
npm run check
npm test
```

From the full source checkout, install the server dependencies in the parent directory and run `npm run test:integration` here. The integration test uses an in-memory school. It exercises transporter sign-in, starting a pickup, updating a location, stopping and signing out without contacting the production service.

Use the command for your target device. Expo generates the Android Studio or Xcode project on first run and compiles the local native module. The generated project directories are ignored. To refresh native configuration after changing permissions, run `npm run prebuild` before rebuilding.

```sh
npm run android -- --device
npm run ios -- --device
```

For local JavaScript bundle verification on both platforms, run `npx expo export --platform all`. A JavaScript export alone does not produce an installable or signed application. Before distribution, set the final application identifiers and icons in `app.json`, configure distribution signing, and complete the stores’ privacy and background location disclosures. No signing credentials are included.

## Card payments

Choose **Continue to Stripe** in the school portal and confirm **Open browser**. Complete payment and any bank verification in your device browser. Return to Classwell and open **Online payments**. If a payment is still pending, choose **Check status** before trying again. If you canceled before opening the browser, choose **Resume** to continue the existing checkout.

Only a top-level Stripe Checkout session at `https://checkout.stripe.com/c/pay/` can prompt for browser access from the portal. The app passes only the checkout URL to the browser. It keeps school cookies and the native transporter session separate. All other external destinations and new windows remain blocked.

## Use and verify

1. Open the portal and select **Switch school** for a network school. Enter only its code, or leave blank for the main school. Sign out before switching on a shared device. Open the portal in a normal browser for maps or other features that depend on browser-specific permissions.
2. While safely parked, choose **Bus GPS** on an authorized bus device. Sign in with a transporter account, including a verification code if enabled. Assign the account to a route with a vehicle in Classwell before testing. The native sign-in does not reuse or revoke the WebView session.
3. Select the assigned route and pickup or drop-off, then **Review and start trip**. Read the disclosure and confirm **Start sharing**. Cancel and deny permission in separate tests to verify that a new trip is never created in either case.
4. Allow location while in use, then background location. On Android choose **Allow all the time** and allow notifications. On iOS use **Always** and enable precise location. If you previously chose iOS **Allow Once**, change permission in Settings before retrying.
5. Lock the device and check from an authorized parent account on a separate device. Verify that the school shows a fresh position, another route cannot see it, and the system location indicator or Android foreground service notification is visible. Timing depends on GPS, battery settings, network and OS scheduling. A force-quit, permission revocation or lost signal can interrupt updates. The app does not silently restart a trip.
6. Choose **Stop sharing** in the app. Verify that the position disappears, that the background indicator clears and that a fresh native sign-in is required. Test again with connectivity interrupted and check that the position expires within 75 seconds of its last reading. Check the two-hour limit and a mid-trip assignment revocation before field use.

## Data handling

- The portal and native driver sign-in are isolated. The two native HTTP clients use an explicit school header and a fixed HTTPS host. They reject redirects, use no shared cookie jar and accept only login, logout and route tracking paths. To point a build at another school server, change the fixed origin in `protocol.ts` and in both platform implementations under `modules/classwell-transport`. Use HTTPS with Secure and HttpOnly session cookies.
- Route selection keeps the native session in memory for up to five minutes while running. After trip confirmation and a successful start, the worker stores the session cookie, route, lease, timing and direction in Expo SecureStore. The client does not persist passwords, verification codes or GPS history. Neither the portal URL nor a WebView message receives the native session or lease.
- The Android foreground service and iOS location indicator support sharing while locked. The task selects the newest valid location from each batch, aims for updates at least 15 seconds apart and sends no backlog. The school can share a live reading with administrators, the assigned transporter and linked families on the selected route. Existing server-side arrival alerts apply.
- A stop removes the local trip and requests both release and logout. On failure, the worker stops sending. The server expires the displayed location after 75 seconds without a fresh reading and limits trips to two hours. If the OS terminates the app before cleanup, the next task or launch checks the expiry and clears orphaned trip data. Offline logout cannot invalidate a server session immediately. The standard server session lifetime still applies.
