OUR STORY — ENHANCED PINK EDITION

FILES
-----
index.html            Relationship timeline, realistic chapter books, notes, stats, and music
gallery.html          Albums, monthly folders, videos, favorites, filters, and image viewer
login.html            Firebase sign-in and compact local-development preview
styles.css            Shared responsive design, animations, books, modals, and lightbox
firebase-config.js    Your Firebase project values, aliases, and anniversary date
firebase-shared.js    Authentication, realtime sync, local preview, and CRUD helpers

MEDIA FOLDERS
-------------
Keep these existing folders beside the website files:

AUDIO/
MUSIC/
TIMELINE/
US/
FOODS/
YOURS/
WFRIENDS/
VIDEOS/

The website still uses these paths:
- AUDIO/bg.mp3
- MUSIC/[선재 업고 튃어 (Lovely Runner) OST Part 8] 10CM - 봄눈 (Spring Snow) MV.mp3
- TIMELINE/<MONTH>/<NUMBER>.jpg
- US/<MONTH YEAR>/<NUMBER>.jpg
- FOODS/<NUMBER>.jpg
- YOURS/<NUMBER>.jpg
- WFRIENDS/<NUMBER>.jpg
- VIDEOS/<NUMBER>.mp4

WHAT WAS FIXED
--------------
- Chapter and note deletion now completes after the confirmation modal closes.
- Deletion supports older Firebase records whose database key differs from the stored item ID.
- Failed cloud deletions restore the item on screen instead of silently losing it.
- Every gallery and timeline image viewer uses one consistent modal frame.
- Portrait, landscape, and square images use object-fit: contain and remain fully visible.
- Timeline chapter cards now look like realistic hardcover books.
- Pink colors use brighter rose, berry, blush, and coral-pink shades.
- Subtle animated background shapes were added with reduced-motion support.
- The login panel remains inside desktop, tablet, mobile, and landscape viewports.

FIREBASE SETUP
--------------
1. Open firebase-config.js.
2. Replace every REPLACE_WITH_... value with the Web App configuration from Firebase Console.
3. In Firebase Authentication, enable Email/Password.
4. Create the approved user accounts.
5. Update usernameAliases in firebase-config.js, or sign in using a complete email address.
6. In Realtime Database > Rules, publish:

{
  "rules": {
    "libraries": {
      "our-story": {
        ".read": "auth != null",
        ".write": "auth != null"
      }
    },
    "members": {
      "$uid": {
        ".read": "auth != null && auth.uid === $uid",
        ".write": "auth != null && auth.uid === $uid"
      }
    },
    ".read": false,
    ".write": false
  }
}

LOCAL PREVIEW
-------------
When opened using file://, localhost, or 127.0.0.1 and Firebase is not configured,
login.html shows an Open local preview button.

Local preview stores chapters, notes, and favorites in the current browser.
It is automatically unavailable on a normally deployed website.

RUN LOCALLY
-----------
From this folder:

  python -m http.server 8000

Then open:

  http://localhost:8000/login.html

IMPORTANT
---------
Keep all media-folder names and capitalization exactly the same. On GitHub Pages
and most web hosting, TIMELINE and timeline are treated as different paths.
