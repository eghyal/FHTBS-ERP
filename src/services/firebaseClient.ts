import firebaseConfig from "../../firebase-applet-config.json" with { type: "json" };

const FIREBASE_CDN_VERSION = "11.10.0";
export const FIREBASE_APP_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-app.js`;
export const FIREBASE_AUTH_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-auth.js`;
export const FIREBASE_STORAGE_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-storage.js`;

let appPromise: Promise<any> | null = null;
let authPromise: Promise<any> | null = null;
let storagePromise: Promise<any> | null = null;

export async function getFirebaseApp(): Promise<any> {
  if (!appPromise) {
    appPromise = (async () => {
      const { initializeApp, getApps, getApp } = await import(/* @vite-ignore */ FIREBASE_APP_CDN);
      return getApps().length > 0
        ? getApp()
        : initializeApp({
            apiKey: firebaseConfig.apiKey,
            authDomain: firebaseConfig.authDomain,
            projectId: firebaseConfig.projectId,
            storageBucket: firebaseConfig.storageBucket,
            messagingSenderId: firebaseConfig.messagingSenderId,
            appId: firebaseConfig.appId,
          });
    })();
  }
  return appPromise;
}

export async function getFirebaseAuth(): Promise<any> {
  if (!authPromise) {
    authPromise = (async () => {
      const [app, { getAuth }] = await Promise.all([
        getFirebaseApp(),
        import(/* @vite-ignore */ FIREBASE_AUTH_CDN),
      ]);
      return getAuth(app);
    })();
  }
  return authPromise;
}

export async function getFirebaseStorage(): Promise<any> {
  if (!storagePromise) {
    storagePromise = (async () => {
      const [app, { getStorage }] = await Promise.all([
        getFirebaseApp(),
        import(/* @vite-ignore */ FIREBASE_STORAGE_CDN),
      ]);
      return getStorage(app);
    })();
  }
  return storagePromise;
}

// Export OAuth Client ID for Google Identity Services (GIS) hybrid flow
export const googleOAuthClientId = firebaseConfig.oAuthClientId || "";
