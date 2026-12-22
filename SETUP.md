# Expense app setup (about 20 minutes, once)

## A. Put the app online (GitHub Pages, free)
1. Unzip this file. Sign in at github.com and create a new PUBLIC repository named expenses.
2. "Add file" > "Upload files": upload all the unzipped files, then "Commit changes".
3. Settings > Pages > Source: "Deploy from a branch", Branch: main, folder: / (root) > Save.
4. After a few minutes your link is https://YOUR-USERNAME.github.io/expenses/

## B. Create the sync database (Firebase, free plan)
1. console.firebase.google.com > Create a project (Analytics not needed).
2. Firestore Database > Create database > location asia-southeast2 (Jakarta) > production mode.
3. Open the "Rules" tab, replace everything with the text in firestore-rules.txt > Publish.
4. Project settings > Your apps > Web (</>) > register > copy the firebaseConfig block.

## C. Phone 1
1. Open your link. Android (Chrome): menu > Add to Home screen. iPhone (Safari): Share > Add to Home Screen.
2. Open the app FROM THE NEW ICON (iPhone keeps the icon and Safari data separate).
3. Setting > paste the Firebase config, type a passphrase (16+ characters) > Turn on sync.
4. Setting > Names: type both names and tap "This phone" next to yours.
5. Tap "Copy setup code" and send it to phone 2.

## D. Phone 2
1. Same as C1 and C2.
2. Paste the setup code, type the SAME passphrase > Turn on sync.
3. Setting > Names: tap "This phone" next to your name.

## Keep in mind
- The passphrase is the only lock. Use 4 or more random words, and do not reuse the example.
- A forgotten passphrase cannot be recovered. Export a backup now and then.
- Entries on the phone itself and backup files are not encrypted, so keep a screen lock on.
