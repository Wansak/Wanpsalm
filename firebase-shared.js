(function () {
  "use strict";

  const config = window.APP_FIREBASE_CONFIG || {};
  const settings = window.APP_SETTINGS || {};
  const PLACEHOLDER = /REPLACE_WITH_|yourdomain\.com/i;
  const LOCAL_PREVIEW_KEY = "our_story_local_preview";
  const subscriptions = new Map();

  const state = {
    initialized: false,
    app: null,
    auth: null,
    database: null,
    rootRef: null,
    status: { state: "idle", message: "Cloud sync is waiting" }
  };

  function isConfigured() {
    return ["apiKey", "authDomain", "databaseURL", "projectId", "appId"].every((key) => {
      const value = String(config[key] || "").trim();
      return value && !PLACEHOLDER.test(value);
    });
  }

  function isLocalEnvironment() {
    return location.protocol === "file:" ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
  }

  function isLocalPreviewEnabled() {
    return isLocalEnvironment() && sessionStorage.getItem(LOCAL_PREVIEW_KEY) === "1";
  }

  function enableLocalPreview() {
    if (!isLocalEnvironment()) {
      throw new Error("Local preview is only available from a local file or localhost.");
    }
    sessionStorage.setItem(LOCAL_PREVIEW_KEY, "1");
  }

  function disableLocalPreview() {
    sessionStorage.removeItem(LOCAL_PREVIEW_KEY);
  }

  function sanitizeKey(value) {
    return String(value || "item")
      .trim()
      .replace(/[.#$\[\]/]/g, "_")
      .slice(0, 180) || "item";
  }

  function sanitizeMediaSource(value) {
    const source = String(value || "").trim();
    if (!source || /^(?:javascript|vbscript|data:text\/html):/i.test(source)) return "";
    return source;
  }

  function clone(value) {
    if (value === undefined || value === null) return value;
    return JSON.parse(JSON.stringify(value));
  }

  function publicItem(item) {
    if (!item || typeof item !== "object") return item;
    const clean = { ...item };
    delete clean.firebaseKey;
    return clean;
  }

  function toFirebaseMap(items) {
    const output = {};
    (Array.isArray(items) ? items : []).forEach((item, index) => {
      const id = sanitizeKey(item?.id || `item-${index}`);
      output[id] = clone({ ...publicItem(item), id });
    });
    return output;
  }

  function fromFirebaseMap(value) {
    if (!value || typeof value !== "object") return [];
    return Object.entries(value).map(([key, item]) => ({
      ...(item && typeof item === "object" ? item : {}),
      id: item?.id || key,
      firebaseKey: key
    }));
  }

  function stableHash(value) {
    let h1 = 0xdeadbeef ^ value.length;
    let h2 = 0x41c6ce57 ^ value.length;
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      h1 = Math.imul(h1 ^ code, 2654435761);
      h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
      Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
      Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
  }

  function updateStatus(status, message) {
    state.status = { state: status, message };

    const statusElement = document.getElementById("firebase-status");
    if (statusElement) {
      const dot = statusElement.querySelector("[data-sync-dot]");
      const label = statusElement.querySelector("[data-sync-label]");
      if (dot) dot.dataset.state = status;
      if (label) label.textContent = message;
      statusElement.title = message;
    }

    document.dispatchEvent(new CustomEvent("library-sync-status", {
      detail: { state: status, message }
    }));
  }

  function ensureInitialized() {
    if (state.initialized) return state;
    if (!isConfigured()) {
      throw new Error("Firebase is not configured. Update firebase-config.js first.");
    }
    if (!window.firebase) {
      throw new Error("The Firebase SDK did not load.");
    }

    state.app = firebase.apps.length ? firebase.app() : firebase.initializeApp(config);
    state.auth = firebase.auth();
    state.database = firebase.database();
    state.rootRef = state.database.ref(`libraries/${sanitizeKey(settings.libraryId || "our-story")}`);
    state.initialized = true;

    state.auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch((error) => {
      console.warn("Unable to set Firebase authentication persistence:", error);
    });

    state.database.ref(".info/connected").on("value", (snapshot) => {
      updateStatus(
        snapshot.val() === true ? "online" : "offline",
        snapshot.val() === true ? "All changes are synced" : "Offline — cached data remains available"
      );
    });

    return state;
  }

  function resolveIdentifier(identifier) {
    const normalized = String(identifier || "").trim().toLowerCase();
    if (normalized.includes("@")) return normalized;

    const alias = String(settings.usernameAliases?.[normalized] || "").trim();
    if (!alias || PLACEHOLDER.test(alias)) {
      throw new Error("Use your Firebase email or configure this username alias.");
    }
    return alias;
  }

  function getCurrentUserLabel() {
    if (isLocalPreviewEnabled()) return "local-preview";

    const user = state.auth?.currentUser;
    if (!user) return "unknown";

    const aliases = settings.usernameAliases || {};
    const matchedAlias = Object.keys(aliases).find((alias) =>
      String(aliases[alias] || "").toLowerCase() === String(user.email || "").toLowerCase()
    );

    return matchedAlias || user.displayName || user.email || user.uid;
  }

  function humanizeAuthError(error) {
    const messages = {
      "auth/invalid-credential": "The email, username, or password is incorrect.",
      "auth/invalid-email": "Enter a valid email address or configured username.",
      "auth/missing-password": "Enter your password.",
      "auth/too-many-requests": "Too many attempts. Please try again later.",
      "auth/network-request-failed": "The network request failed. Check your internet connection.",
      "auth/user-disabled": "This account has been disabled.",
      "auth/operation-not-allowed": "Enable Email/Password sign-in in Firebase Authentication."
    };
    return messages[error?.code] || error?.message || "Unable to sign in.";
  }

  async function signIn(identifier, password) {
    ensureInitialized();
    updateStatus("syncing", "Signing in securely…");

    try {
      const email = resolveIdentifier(identifier);
      const credential = await state.auth.signInWithEmailAndPassword(email, password);

      state.database.ref(`members/${credential.user.uid}`).update({
        email: credential.user.email || email,
        displayName: getCurrentUserLabel(),
        lastSeenAt: firebase.database.ServerValue.TIMESTAMP
      }).catch((error) => {
        console.warn("Signed in, but the member profile was not updated:", error);
      });

      updateStatus("online", "Signed in securely");
      return credential;
    } catch (error) {
      updateStatus("error", "Sign-in failed");
      error.friendlyMessage = humanizeAuthError(error);
      throw error;
    }
  }

  async function signOut() {
    unsubscribeAll();
    if (isLocalPreviewEnabled()) {
      disableLocalPreview();
      return;
    }
    ensureInitialized();
    await state.auth.signOut();
  }

  function watchAuth(callback) {
    if (isLocalPreviewEnabled()) {
      queueMicrotask(() => callback({ uid: "local-preview", email: "local-preview" }));
      return () => {};
    }
    ensureInitialized();
    return state.auth.onAuthStateChanged(callback);
  }

  function requireAuth({ loginPath = "login.html", onReady } = {}) {
    if (isLocalPreviewEnabled()) {
      document.documentElement.classList.remove("auth-pending");
      queueMicrotask(() => onReady?.({ uid: "local-preview", email: "local-preview" }));
      return () => {};
    }

    if (!isConfigured()) {
      document.documentElement.classList.remove("auth-pending");
      const separator = loginPath.includes("?") ? "&" : "?";
      location.replace(`${loginPath}${separator}setup=1`);
      return () => {};
    }

    try {
      ensureInitialized();
    } catch (error) {
      console.error("Firebase initialization failed:", error);
      document.documentElement.classList.remove("auth-pending");
      location.replace(loginPath);
      return () => {};
    }

    let started = false;
    return state.auth.onAuthStateChanged((user) => {
      if (!user) {
        location.replace(loginPath);
        return;
      }
      document.documentElement.classList.remove("auth-pending");
      if (!started) {
        started = true;
        onReady?.(user);
      }
    }, (error) => {
      console.error("Authentication state check failed:", error);
      document.documentElement.classList.remove("auth-pending");
      location.replace(loginPath);
    });
  }

  function localStorageKey(collection) {
    return `our_story:${sanitizeKey(settings.libraryId || "our-story")}:${collection}`;
  }

  function readLocalCollection(collection, fallback, parser = (value) => value) {
    try {
      const raw = localStorage.getItem(localStorageKey(collection));
      if (raw !== null) return parser(JSON.parse(raw));

      const legacyKeys = {
        stories: "unified_stories",
        scribbles: "love_scribbles",
        favorites: "our_story_favorites"
      };
      const legacyRaw = legacyKeys[collection] && localStorage.getItem(legacyKeys[collection]);
      if (legacyRaw !== null && legacyRaw !== undefined) {
        const migrated = parser(JSON.parse(legacyRaw));
        writeLocalCollection(collection, migrated);
        return migrated;
      }
    } catch (error) {
      console.warn(`Unable to read local ${collection}:`, error);
    }

    const initial = clone(fallback || []);
    writeLocalCollection(collection, initial);
    return initial;
  }

  function writeLocalCollection(collection, value) {
    localStorage.setItem(localStorageKey(collection), JSON.stringify(value));
    window.dispatchEvent(new CustomEvent("our-story-local-change", {
      detail: { collection }
    }));
  }

  function favoriteParser(value) {
    if (Array.isArray(value)) {
      return value.map(sanitizeMediaSource).filter(Boolean);
    }
    if (!value || typeof value !== "object") return [];
    return Object.values(value)
      .filter((item) => item && sanitizeMediaSource(item.src))
      .sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0))
      .map((item) => sanitizeMediaSource(item.src));
  }

  function favoriteMapper(items) {
    const output = {};
    (Array.isArray(items) ? items : []).forEach((source) => {
      const clean = sanitizeMediaSource(source);
      if (clean) output[stableHash(clean)] = { src: clean, addedAt: 0, addedBy: "migration" };
    });
    return output;
  }

  function subscribeLocal(collection, fallback, callback, parser = (value) => value) {
    const emit = () => {
      const value = readLocalCollection(collection, fallback, parser);
      callback(clone(value));
      updateStatus("offline", "Local preview — changes are saved on this device");
    };

    const customHandler = (event) => {
      if (event.detail?.collection === collection) emit();
    };
    const storageHandler = (event) => {
      if (event.key === localStorageKey(collection)) emit();
    };

    emit();
    window.addEventListener("our-story-local-change", customHandler);
    window.addEventListener("storage", storageHandler);

    return () => {
      window.removeEventListener("our-story-local-change", customHandler);
      window.removeEventListener("storage", storageHandler);
    };
  }

  async function seedFirebaseCollection(collection, fallback, mapper) {
    const ref = state.rootRef.child(collection);
    const mapped = mapper(fallback);
    await ref.transaction((current) => {
      const hasData = current && typeof current === "object" && Object.keys(current).length > 0;
      return hasData ? undefined : mapped;
    }, undefined, false);
  }

  function subscribeFirebase(collection, fallback, callback, mapper, parser) {
    ensureInitialized();
    const ref = state.rootRef.child(collection);
    let cancelled = false;
    let handler = null;

    updateStatus("syncing", "Synchronizing library…");

    seedFirebaseCollection(collection, fallback, mapper).then(() => {
      if (cancelled) return;

      handler = (snapshot) => {
        try {
          callback(parser(snapshot.val()));
          updateStatus("online", "All changes are synced");
        } catch (error) {
          console.error(`Unable to display ${collection}:`, error);
          updateStatus("error", "Cloud data could not be displayed");
        }
      };

      ref.on("value", handler, (error) => {
        console.error(`Realtime listener failed for ${collection}:`, error);
        updateStatus("error", "Cloud sync needs attention");
      });
    }).catch((error) => {
      console.error(`Unable to initialize ${collection}:`, error);
      updateStatus("error", "Cloud sync needs attention");
    });

    return () => {
      cancelled = true;
      if (handler) ref.off("value", handler);
    };
  }

  function subscribeCollection(collection, fallback, callback, mapper = toFirebaseMap, parser = fromFirebaseMap) {
    subscriptions.get(collection)?.();
    const unsubscribe = isLocalPreviewEnabled()
      ? subscribeLocal(collection, fallback, callback, parser)
      : subscribeFirebase(collection, fallback, callback, mapper, parser);

    subscriptions.set(collection, unsubscribe);
    return () => {
      unsubscribe();
      if (subscriptions.get(collection) === unsubscribe) subscriptions.delete(collection);
    };
  }

  function localUpsert(collection, item) {
    const current = readLocalCollection(collection, []);
    const id = sanitizeKey(item.id || `item-${Date.now()}`);
    const nextItem = {
      ...clone(publicItem(item)),
      id,
      updatedAt: Date.now(),
      updatedBy: "local-preview"
    };
    const index = current.findIndex((entry) => String(entry.id) === String(id));
    if (index >= 0) current[index] = nextItem;
    else current.push(nextItem);
    writeLocalCollection(collection, current);
    return Promise.resolve(nextItem);
  }

  function firebaseUpsert(collection, item) {
    ensureInitialized();
    if (!state.auth.currentUser) return Promise.reject(new Error("Authentication required."));
    const id = sanitizeKey(item.id || `item-${Date.now()}`);
    const firebaseKey = sanitizeKey(item.firebaseKey || id);
    updateStatus("syncing", "Saving changes…");
    return state.rootRef.child(`${collection}/${firebaseKey}`).set({
      ...clone(publicItem(item)),
      id,
      updatedAt: firebase.database.ServerValue.TIMESTAMP,
      updatedBy: getCurrentUserLabel()
    }).then(() => {
      updateStatus("online", "All changes are synced");
      return { ...item, id };
    }).catch((error) => {
      updateStatus("error", "Cloud sync needs attention");
      throw error;
    });
  }

  function upsert(collection, item) {
    if (!item || typeof item !== "object") return Promise.reject(new Error("Invalid item data."));
    return isLocalPreviewEnabled() ? localUpsert(collection, item) : firebaseUpsert(collection, item);
  }

  function removeItem(collection, itemOrId) {
    const item = itemOrId && typeof itemOrId === "object" ? itemOrId : null;
    const id = item?.id ?? itemOrId;

    if (!String(id || "").trim()) {
      return Promise.reject(new Error("The item could not be identified for deletion."));
    }

    if (isLocalPreviewEnabled()) {
      const current = readLocalCollection(collection, []);
      const next = current.filter((entry) => String(entry.id) !== String(id));
      if (next.length === current.length) {
        return Promise.reject(new Error("The item was not found in local storage."));
      }
      writeLocalCollection(collection, next);
      return Promise.resolve();
    }

    ensureInitialized();
    if (!state.auth.currentUser) return Promise.reject(new Error("Authentication required."));
    const firebaseKey = sanitizeKey(item?.firebaseKey || id);
    updateStatus("syncing", "Removing item…");
    return state.rootRef.child(`${collection}/${firebaseKey}`).remove().then(() => {
      updateStatus("online", "All changes are synced");
    }).catch((error) => {
      updateStatus("error", "Cloud sync needs attention");
      throw error;
    });
  }

  function setFavorite(source, enabled) {
    const clean = sanitizeMediaSource(source);
    if (!clean) return Promise.reject(new Error("Invalid media source."));

    if (isLocalPreviewEnabled()) {
      const favorites = readLocalCollection("favorites", [], favoriteParser);
      const next = enabled
        ? Array.from(new Set([...favorites, clean]))
        : favorites.filter((item) => item !== clean);
      writeLocalCollection("favorites", next);
      return Promise.resolve();
    }

    ensureInitialized();
    if (!state.auth.currentUser) return Promise.reject(new Error("Authentication required."));

    const ref = state.rootRef.child(`favorites/${stableHash(clean)}`);
    updateStatus("syncing", enabled ? "Saving favorite…" : "Removing favorite…");
    const operation = enabled
      ? ref.set({
          src: clean,
          addedAt: firebase.database.ServerValue.TIMESTAMP,
          addedBy: getCurrentUserLabel()
        })
      : ref.remove();

    return operation.then(() => {
      updateStatus("online", "All changes are synced");
    }).catch((error) => {
      updateStatus("error", "Cloud sync needs attention");
      throw error;
    });
  }

  function unsubscribeAll() {
    subscriptions.forEach((unsubscribe) => unsubscribe());
    subscriptions.clear();
  }

  window.FirebaseSession = {
    isConfigured,
    isLocalEnvironment,
    isLocalPreviewEnabled,
    enableLocalPreview,
    disableLocalPreview,
    ensureInitialized,
    resolveIdentifier,
    getCurrentUserLabel,
    humanizeAuthError,
    signIn,
    signOut,
    watchAuth,
    requireAuth,
    get auth() { return state.auth; },
    get database() { return state.database; }
  };

  window.LibraryRealtime = {
    init() {
      if (!isLocalPreviewEnabled()) ensureInitialized();
      return this;
    },
    subscribeStories(fallback, callback) {
      return subscribeCollection("stories", fallback, callback);
    },
    subscribeScribbles(fallback, callback) {
      return subscribeCollection("scribbles", fallback, callback);
    },
    subscribeFavorites(fallback, callback) {
      return subscribeCollection("favorites", fallback, callback, favoriteMapper, favoriteParser);
    },
    upsertStory(item) { return upsert("stories", item); },
    deleteStory(id) { return removeItem("stories", id); },
    upsertScribble(item) { return upsert("scribbles", item); },
    deleteScribble(id) { return removeItem("scribbles", id); },
    setFavorite,
    unsubscribeAll,
    sanitizeMediaSource,
    get status() { return { ...state.status }; }
  };
})();
