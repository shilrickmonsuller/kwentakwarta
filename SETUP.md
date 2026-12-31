# Setting up KwentaKwarta

## 1. Turn on the website
1. In the `kwentakwarta` repo, open **Settings**, then **Pages**.
2. Under **Branch**, choose **main** and **/ (root)**, then press **Save**.
3. Wait 2 minutes and open https://shilrickmonsuller.github.io/kwentakwarta/. The demo works right away.

## 2. Make the Firebase project
1. Open https://console.firebase.google.com and create a new project named **KwentaKwarta**. Use a separate project so money records never mix with your other apps.
2. Open **Authentication**, press **Get started**, choose **Google**, turn it on and save.
3. Still in Authentication, open **Settings**, then **Authorized domains**, and add `shilrickmonsuller.github.io`.
4. Open **Firestore Database** and press **Create database**. Choose a location near your clients, because it can't be changed later. Start in **production mode**.

## 3. Add the privacy rules
1. In Firestore, open the **Rules** tab and delete what is there.
2. Paste everything from `firestore.rules`.
3. On **line 8**, replace `your-gmail@gmail.com` with your real Gmail in lowercase. Keep the quote marks.
4. Press **Publish**. Do this in Firebase only. Never put your Gmail in GitHub.

## 4. Connect the app
1. In Firebase, open **Project settings**, then **General**. Under **Your apps**, press the **</>** (web) button and register an app named KwentaKwarta.
2. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `config.js`, between the quotes.
3. Save the file in GitHub, wait 2 minutes, then open the app and log in with Google.

## 5. Try it before real use
1. Create a company called **Test**, then record an invoice, a payment and an expense.
2. Open **Reports**, then **Balance sheet**. It should say both sides are equal.
3. Invite a second Google account as **Accountant** and check that it can look but not change anything.
4. Delete the Test company in **Settings**.

## Connecting n8n (optional)
1. In n8n, add a **Webhook** node, set the method to **POST**, and copy its **production URL**.
2. Activate the workflow.
3. In KwentaKwarta, open **Automations**, press **Connect n8n**, paste the URL, then press **Send a test**.
4. In the next nodes, use `{{ $json.body.event }}`, `{{ $json.body.customer }}`, `{{ $json.body.email }}` and `{{ $json.body.link }}`.
