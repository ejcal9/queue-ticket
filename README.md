# Queue Ticket (Vercel version)

A queue website for a clinic. Patients scan a QR code and take a number. The page alerts
them with a message, a sound and a vibration when they are 2 numbers away, and again when
it is their turn. Staff run the queue from the Counter tab. There is no SMS.

## Put it online

1. **Upload to GitHub.** Create a new repository and upload everything in this folder
   (the `api` and `public` folders, `package.json`, `.gitignore`).
2. **Import into Vercel.** In Vercel choose Add New > Project, pick the repository and
   press Deploy. Leave every build setting as it is (Framework Preset: Other).
3. **Add the database.** In the Vercel project open the Storage tab, choose Upstash
   (Redis) from the Marketplace, create a database and connect it to this project. This
   is where the queue numbers are kept. Vercel adds the database settings to the project
   by itself. They should be named `KV_REST_API_URL` and `KV_REST_API_TOKEN`
   (or `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`); the site reads either.
4. **Set the counter PIN.** In Settings > Environment Variables add:

   | Name | Required | What it is |
   | --- | --- | --- |
   | `ADMIN_PIN` | Yes | The PIN staff type to open the Counter tab. Use 6 digits or more. |
   | `CLINIC_NAME` | No | Shown at the top of the page. 30 characters at most. |
   | `JOIN_LIMIT` | No | Numbers one device or network may take in 10 minutes. Default 5. |

5. **Redeploy** (Deployments > the latest one > Redeploy) so the new settings apply.
6. Open the site, go to the Counter tab, enter the PIN and print the QR code shown there.

## Good to know

- The alert only works while the patient keeps the page open. If they close the browser
  or the phone goes to sleep, nothing can reach them. The page asks the phone to keep the
  screen on, which most phones allow but not all.
- Sound plays only after the patient has tapped the page at least once (tapping
  "Get my number" counts). iPhones on silent mode stay silent.
- A patient's number lives on their own phone. If they clear their browser data they
  lose it and need a new number.
- Patients see changes within about 5 seconds of a number being called.
- Use "Reset queue" on the Counter tab at the start of each day.
