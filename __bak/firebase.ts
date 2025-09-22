// app/firebase.ts
import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import { getDatabase } from "firebase/database";
import { firebaseConfig } from "./firebaseConfig";

function app() { return getApps().length ? getApp() : initializeApp(firebaseConfig); }
export const auth = getAuth(app());
export const db   = getDatabase(app());
export async function ensureSignedIn() {
  if (!auth.currentUser) await signInAnonymously(auth);
}
